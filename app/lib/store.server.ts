import { db } from "../db.server";

/**
 * Upsert a Store record from a Shopify session.
 * Called after OAuth completes and on subsequent authenticated requests.
 */
export async function upsertStore({
  shopDomain,
  accessToken,
  email,
  name,
}: {
  shopDomain: string;
  accessToken: string;
  email?: string;
  name?: string;
}) {
  return db.store.upsert({
    where: { shopDomain },
    create: {
      shopDomain,
      accessToken,
      email: email ?? null,
      name: name ?? null,
      plan: "FREE",
    },
    update: {
      accessToken,
      ...(email ? { email } : {}),
      ...(name ? { name } : {}),
    },
  });
}

/**
 * Verify that the store is within plan limits for 404 tracking.
 * Returns { allowed: boolean; reason?: string }
 */
export async function check404Limit(storeId: string) {
  const store = await db.store.findUnique({ where: { id: storeId } });
  if (!store) return { allowed: false, reason: "Store not found" };

  if (store.plan === "FREE" && store.tracked404sThisMonth >= 50) {
    return { allowed: false, reason: "Monthly 404 limit reached (Free plan: 50/month)" };
  }

  return { allowed: true };
}

/**
 * Reset monthly usage counters. Called on billing cycle reset.
 */
export async function resetMonthlyUsage(storeId: string) {
  return db.store.update({
    where: { id: storeId },
    data: {
      tracked404sThisMonth: 0,
      aiSuggestionsUsed: 0,
      usagePeriodStart: new Date(),
    },
  });
}

/**
 * Update store plan after a billing event.
 */
export async function updateStorePlan(
  shopDomain: string,
  plan: "FREE" | "PRO" | "BUSINESS"
) {
  return db.store.update({
    where: { shopDomain },
    data: {
      plan,
      planActivatedAt: plan !== "FREE" ? new Date() : null,
    },
  });
}

/**
 * Log an activity for the store.
 */
export async function logActivity(
  storeId: string,
  action: string,
  details?: Record<string, unknown>
) {
  return db.activityLog.create({
    data: {
      storeId,
      action,
      details: JSON.stringify(details ?? {}),
    },
  });
}
