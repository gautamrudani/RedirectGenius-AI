import type { ActionFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";
import { getAiSuggestion } from "../lib/ai.server";
import { getAllStorePaths } from "../lib/shopify-api.server";

/**
 * POST /api/ai-suggest
 * Body: { error404Id: string } or { path: string }
 * Returns AI redirect suggestion for a 404 path.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);

  const store = await db.store.findUnique({
    where: { shopDomain: session.shop },
  });
  if (!store) return json({ error: "Store not found" }, { status: 404 });

  const formData = await request.formData();
  const error404Id = formData.get("error404Id") as string | null;
  const rawPath = formData.get("path") as string | null;

  let brokenPath = rawPath;
  let error404Record = null;

  if (error404Id) {
    error404Record = await db.error404.findFirst({
      where: { id: error404Id, storeId: store.id },
    });
    if (!error404Record) {
      return json({ error: "404 error not found" }, { status: 404 });
    }
    brokenPath = error404Record.path;
  }

  if (!brokenPath) {
    return json({ error: "path or error404Id is required" }, { status: 400 });
  }

  // Check plan limits
  const AI_LIMITS: Record<string, number> = { FREE: 10, PRO: 100, BUSINESS: Infinity };
  const limit = AI_LIMITS[store.plan] ?? 10;
  if (store.aiSuggestionsUsed >= limit) {
    return json({
      error: `AI suggestion limit reached (${store.aiSuggestionsUsed}/${limit} this month). Upgrade your plan for more.`,
      limitReached: true,
    });
  }

  // Get available paths
  let availablePaths: string[] = [];
  try {
    availablePaths = await getAllStorePaths(admin);
  } catch (e) {
    console.error("Failed to fetch store paths:", e);
  }

  const suggestion = await getAiSuggestion(
    { id: store.id, plan: store.plan, aiSuggestionsUsed: store.aiSuggestionsUsed },
    brokenPath,
    availablePaths
  );

  if (!suggestion) {
    return json({ error: "Failed to generate suggestion" }, { status: 500 });
  }

  // Save to 404 record if provided
  if (error404Record) {
    await db.error404.update({
      where: { id: error404Record.id },
      data: {
        aiSuggestedTarget: suggestion.targetPath,
        aiConfidence: suggestion.confidence,
      },
    });
  }

  return json({ suggestion });
};
