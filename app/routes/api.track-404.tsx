import type { ActionFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { db } from "../db.server";
import { categorizeUrl, shouldIgnorePath } from "../lib/rules.server";

/**
 * App Proxy endpoint for tracking 404 errors from the storefront.
 * Called by the Theme App Extension script on 404 pages.
 *
 * URL: https://store.myshopify.com/apps/redirect-genius/api/track-404
 */

// ==================== IN-MEMORY RATE LIMITER ====================
// Sliding window: 30 requests per 60 seconds per (shopDomain + IP).
// Prevents bots/crawlers from flooding the endpoint and burning free-plan quota.

const rateLimitMap = new Map<string, number[]>();
const RATE_LIMIT_MAX = 30;
const RATE_LIMIT_WINDOW_MS = 60_000;
let lastPrune = Date.now();

function checkRateLimit(key: string): { allowed: boolean; remaining: number } {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const timestamps = (rateLimitMap.get(key) ?? []).filter((t) => t > cutoff);

  if (timestamps.length >= RATE_LIMIT_MAX) {
    rateLimitMap.set(key, timestamps);
    return { allowed: false, remaining: 0 };
  }

  timestamps.push(now);
  rateLimitMap.set(key, timestamps);
  return { allowed: true, remaining: RATE_LIMIT_MAX - timestamps.length };
}

/** Remove entries that have had no activity in 2x the window. */
function pruneRateLimitMap() {
  const cutoff = Date.now() - RATE_LIMIT_WINDOW_MS * 2;
  for (const [key, ts] of rateLimitMap) {
    if (ts.every((t) => t < cutoff)) rateLimitMap.delete(key);
  }
}

// ==================== ACTION ====================

export const action = async ({ request }: ActionFunctionArgs) => {
  const shop = request.headers.get("X-Shopify-Shop-Domain");
  const url = new URL(request.url);
  const shopDomain = shop ?? url.searchParams.get("shop");

  if (!shopDomain) {
    return json({ error: "Unauthorized" }, { status: 401 });
  }

  // Derive client IP (Cloudflare → X-Forwarded-For → fallback)
  const ip =
    request.headers.get("CF-Connecting-IP") ??
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ??
    "unknown";

  // Prune stale entries every 5 minutes
  if (Date.now() - lastPrune > 5 * 60_000) {
    pruneRateLimitMap();
    lastPrune = Date.now();
  }

  const { allowed, remaining } = checkRateLimit(`${shopDomain}:${ip}`);

  if (!allowed) {
    return json(
      { tracked: false, reason: "Rate limit exceeded" },
      {
        status: 429,
        headers: { "X-RateLimit-Remaining": "0", "Retry-After": "60" },
      }
    );
  }

  let body: {
    path?: string;
    referrer?: string;
    userAgent?: string;
  } = {};

  try {
    body = await request.json();
  } catch {
    const formData = await request.formData().catch(() => null);
    if (formData) {
      body = {
        path: formData.get("path") as string,
        referrer: formData.get("referrer") as string,
        userAgent: formData.get("userAgent") as string,
      };
    }
  }

  const { path, referrer, userAgent } = body;

  if (!path) {
    return json({ error: "path is required" }, { status: 400 });
  }

  const store = await db.store.findUnique({ where: { shopDomain } });
  if (!store) {
    return json({ error: "Store not found" }, { status: 404 });
  }

  // Free plan quota check (rate-limited requests never reach here, so quota is safe)
  if (store.plan === "FREE" && store.tracked404sThisMonth >= 50) {
    return json(
      { tracked: false, reason: "Plan limit reached" },
      { headers: { "X-RateLimit-Remaining": String(remaining) } }
    );
  }

  // Check ignore patterns
  const customPatterns = (() => {
    try { return JSON.parse(store.ignorePatterns ?? "[]") as string[]; }
    catch { return []; }
  })();

  if (shouldIgnorePath(path, customPatterns)) {
    return json(
      { tracked: false, reason: "Ignored path" },
      { headers: { "X-RateLimit-Remaining": String(remaining) } }
    );
  }

  const group = categorizeUrl(path);

  const error404 = await db.error404.upsert({
    where: { storeId_path: { storeId: store.id, path } },
    create: {
      storeId: store.id,
      path,
      hitCount: 1,
      referrers: referrer ? JSON.stringify([referrer]) : "[]",
      userAgents: userAgent ? JSON.stringify([userAgent]) : "[]",
      group,
    },
    update: {
      hitCount: { increment: 1 },
      lastSeenAt: new Date(),
    },
  });

  await db.store.update({
    where: { id: store.id },
    data: { tracked404sThisMonth: { increment: 1 } },
  });

  // Log activity only on first detection of this path
  if (error404.hitCount <= 1) {
    await db.activityLog.create({
      data: {
        storeId: store.id,
        action: "404_detected",
        details: JSON.stringify({ path, group }),
      },
    });
  }

  return json(
    { tracked: true },
    { headers: { "X-RateLimit-Remaining": String(remaining) } }
  );
};

export const loader = async () => {
  return json({ status: "ok" });
};
