import OpenAI from "openai";
import { db } from "../db.server";

let openai: OpenAI | null = null;

function getOpenAI(): OpenAI {
  if (!openai) {
    if (!process.env.OPENAI_API_KEY) {
      throw new Error("OPENAI_API_KEY is not set");
    }
    openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  return openai;
}

const AI_LIMITS: Record<string, number> = {
  FREE: 10,
  PRO: 100,
  BUSINESS: Infinity,
};

// ==================== STORE PATHS CACHE ====================
// In-memory TTL cache keyed by shopDomain. Avoids 3 Shopify GraphQL
// calls per AI suggestion when processing batches.

interface PathsCache {
  paths: string[];
  fetchedAt: number;
}

const storePathsCache = new Map<string, PathsCache>();
const PATHS_CACHE_TTL_MS = 5 * 60_000; // 5 minutes

export async function getCachedStorePaths(
  admin: any,
  shopDomain: string,
  forceRefresh = false
): Promise<string[]> {
  const now = Date.now();
  const cached = storePathsCache.get(shopDomain);

  if (!forceRefresh && cached && now - cached.fetchedAt < PATHS_CACHE_TTL_MS) {
    return cached.paths;
  }

  const { getAllStorePaths } = await import("./shopify-api.server");
  const paths = await getAllStorePaths(admin);
  storePathsCache.set(shopDomain, { paths, fetchedAt: now });
  return paths;
}

/** Invalidate the paths cache for a shop (e.g. after products are created). */
export function invalidatePathsCache(shopDomain: string): void {
  storePathsCache.delete(shopDomain);
}

// ==================== AI SUGGESTION ====================

export async function getAiSuggestion(
  store: { id: string; plan: string; aiSuggestionsUsed: number },
  brokenPath: string,
  availablePaths: string[]
): Promise<{ targetPath: string; confidence: number; reasoning: string } | null> {
  const limit = AI_LIMITS[store.plan] ?? 10;
  if (store.aiSuggestionsUsed >= limit) {
    return null;
  }

  try {
    const client = getOpenAI();
    const pathSample = availablePaths.slice(0, 200);

    const response = await client.chat.completions.create({
      model: "gpt-4o-mini",
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `You are a Shopify SEO expert. Given a broken URL path and available store pages, suggest the BEST redirect target. Consider:
- URL slug keywords and their semantic meaning
- Product/collection name similarity
- Preserve search intent
- Prefer specific matches over generic ones
- Only suggest "/" (homepage) as absolute last resort

Respond with JSON only: { "target_path": "/path", "confidence": 0.0-1.0, "reasoning": "brief explanation" }`,
        },
        {
          role: "user",
          content: `Broken URL: ${brokenPath}\n\nAvailable pages:\n${pathSample.join("\n")}`,
        },
      ],
      max_tokens: 200,
      temperature: 0.1,
    });

    const text = response.choices[0]?.message?.content ?? "{}";
    const result = JSON.parse(text);

    await db.store.update({
      where: { id: store.id },
      data: { aiSuggestionsUsed: { increment: 1 } },
    });

    return {
      targetPath: result.target_path ?? "/",
      confidence: Math.min(1, Math.max(0, result.confidence ?? 0)),
      reasoning: result.reasoning ?? "",
    };
  } catch (error) {
    console.error("[AI] Suggestion error:", error);
    return null;
  }
}

// ==================== BATCH AI SUGGESTIONS ====================

/**
 * Run AI suggestions on all UNRESOLVED 404s that don't have one yet.
 * Fetches store paths ONCE and reuses them for all suggestions in the batch.
 */
export async function runBatchAiSuggestions(
  storeId: string,
  admin: any,
  shopDomain: string,
  forceRefreshPaths = false
): Promise<{ processed: number; errors: number }> {
  const store = await db.store.findUnique({ where: { id: storeId } });
  if (!store) return { processed: 0, errors: 0 };

  // Fetch paths once for the entire batch (uses cache if available)
  let availablePaths: string[];
  try {
    availablePaths = await getCachedStorePaths(admin, shopDomain, forceRefreshPaths);
  } catch (e) {
    console.error("[AI] Failed to fetch store paths:", e);
    return { processed: 0, errors: 1 };
  }

  const unresolved = await db.error404.findMany({
    where: {
      storeId,
      status: "UNRESOLVED",
      aiSuggestedTarget: null,
    },
    take: 50,
  });

  let processed = 0;
  let errors = 0;

  for (const error of unresolved) {
    try {
      // Re-fetch store for up-to-date aiSuggestionsUsed count each iteration
      const freshStore = await db.store.findUnique({ where: { id: storeId } });
      if (!freshStore) break;

      const suggestion = await getAiSuggestion(
        {
          id: freshStore.id,
          plan: freshStore.plan,
          aiSuggestionsUsed: freshStore.aiSuggestionsUsed,
        },
        error.path,
        availablePaths
      );

      if (!suggestion) {
        // Quota exhausted
        break;
      }

      await db.error404.update({
        where: { id: error.id },
        data: {
          aiSuggestedTarget: suggestion.targetPath,
          aiConfidence: suggestion.confidence,
        },
      });

      // Auto-fix if confidence is high enough and feature is enabled
      if (
        freshStore.aiAutoFixEnabled &&
        suggestion.confidence >= freshStore.aiConfidenceThreshold
      ) {
        const { shopifyCreateRedirect } = await import("./shopify-api.server");
        try {
          const shopifyRedirect = await shopifyCreateRedirect(
            admin,
            error.path,
            suggestion.targetPath
          );
          await db.redirect.create({
            data: {
              storeId,
              sourcePath: error.path,
              targetPath: suggestion.targetPath,
              redirectType: "PERMANENT",
              createdBy: "AI",
              shopifyRedirectId: shopifyRedirect.id,
              error404Id: error.id,
            },
          });
          await db.error404.update({
            where: { id: error.id },
            data: {
              status: "AUTO_RESOLVED",
              resolvedAt: new Date(),
              resolvedBy: "AI",
            },
          });
        } catch (e) {
          console.error("[AI] Auto-fix failed:", e);
        }
      }

      processed++;
    } catch (e) {
      console.error("[AI] Batch error for", error.path, e);
      errors++;
    }
  }

  return { processed, errors };
}
