import { db } from "../db.server";
import { shopifyCreateRedirect } from "./shopify-api.server";
import { logActivity } from "./store.server";

export interface MatchResult {
  matched: boolean;
  targetPath: string | null;
}

/**
 * Match a URL path against a single redirect rule.
 */
export function matchRule(path: string, rule: {
  matchType: string;
  sourcePattern: string;
  targetPattern: string;
}): MatchResult {
  const { matchType, sourcePattern, targetPattern } = rule;

  if (matchType === "EXACT") {
    if (path === sourcePattern) {
      return { matched: true, targetPath: targetPattern };
    }
  }

  if (matchType === "PREFIX") {
    if (path.startsWith(sourcePattern)) {
      const remainder = path.slice(sourcePattern.length);
      return { matched: true, targetPath: targetPattern + remainder };
    }
  }

  if (matchType === "WILDCARD") {
    // Convert wildcard to regex: /products/*.html → /products/(.+)\.html
    const regexStr = sourcePattern
      .replace(/[.+^${}()|[\]\\]/g, "\\$&") // escape special chars (except *)
      .replace(/\\\*/g, "(.+)"); // un-escape * and convert to capture group
    try {
      const regex = new RegExp(`^${regexStr}$`);
      const match = path.match(regex);
      if (match) {
        let target = targetPattern;
        match.slice(1).forEach((captured, i) => {
          target = target.replace(":match", captured);
          target = target.replace(`:${i + 1}`, captured);
        });
        return { matched: true, targetPath: target };
      }
    } catch {
      // Invalid pattern, skip
    }
  }

  if (matchType === "REGEX") {
    try {
      const regex = new RegExp(sourcePattern);
      const match = path.match(regex);
      if (match) {
        let target = targetPattern;
        match.slice(1).forEach((captured, i) => {
          target = target.replace(`$${i + 1}`, captured);
        });
        return { matched: true, targetPath: target };
      }
    } catch {
      // Invalid regex, skip
    }
  }

  return { matched: false, targetPath: null };
}

/**
 * Try to auto-resolve a 404 error using active redirect rules.
 * Returns true if a rule matched and redirect was created.
 */
export async function tryAutoResolve(
  store: { id: string; shopDomain: string; autoRedirectEnabled: boolean },
  error404: { id: string; path: string },
  admin: any
): Promise<boolean> {
  if (!store.autoRedirectEnabled) return false;

  // Get active rules ordered by priority (highest first)
  const rules = await db.redirectRule.findMany({
    where: { storeId: store.id, isActive: true },
    orderBy: { priority: "desc" },
  });

  for (const rule of rules) {
    const result = matchRule(error404.path, rule);
    if (result.matched && result.targetPath) {
      try {
        // Check if redirect already exists
        const existing = await db.redirect.findUnique({
          where: { storeId_sourcePath: { storeId: store.id, sourcePath: error404.path } },
        });
        if (existing) continue;

        // Create in Shopify
        let shopifyRedirectId: string | null = null;
        try {
          const shopifyRedirect = await shopifyCreateRedirect(
            admin,
            error404.path,
            result.targetPath
          );
          shopifyRedirectId = shopifyRedirect.id;
        } catch (e) {
          console.error("[Rules] Failed to create Shopify redirect:", e);
        }

        // Save to DB
        await db.redirect.create({
          data: {
            storeId: store.id,
            sourcePath: error404.path,
            targetPath: result.targetPath,
            redirectType: "PERMANENT",
            createdBy: "RULE",
            shopifyRedirectId,
            error404Id: error404.id,
            ruleId: rule.id,
          },
        });

        // Mark 404 as auto-resolved
        await db.error404.update({
          where: { id: error404.id },
          data: {
            status: "AUTO_RESOLVED",
            resolvedAt: new Date(),
            resolvedBy: "RULE",
          },
        });

        // Update rule stats
        await db.redirectRule.update({
          where: { id: rule.id },
          data: {
            matchCount: { increment: 1 },
            lastMatchAt: new Date(),
          },
        });

        await logActivity(store.id, "rule_matched", {
          ruleName: rule.name,
          path: error404.path,
          target: result.targetPath,
        });

        return true;
      } catch (e) {
        console.error("[Rules] Auto-resolve error:", e);
      }
    }
  }

  return false;
}

/**
 * Categorize a URL path into a group.
 */
export function categorizeUrl(path: string): string {
  if (path.startsWith("/products/")) return "products";
  if (path.startsWith("/collections/")) return "collections";
  if (path.startsWith("/pages/")) return "pages";
  if (path.startsWith("/blogs/")) return "pages";
  return "other";
}

/**
 * Default ignore patterns — always skip these paths.
 */
export const DEFAULT_IGNORE_PATTERNS = [
  "/wp-admin",
  "/wp-login",
  "/favicon.ico",
  "/.env",
  "/xmlrpc.php",
  "/.git",
  "/robots.txt",
  "/sitemap.xml",
];

export function shouldIgnorePath(path: string, customPatterns: string[] = []): boolean {
  const allPatterns = [...DEFAULT_IGNORE_PATTERNS, ...customPatterns];
  return allPatterns.some((pattern) => {
    if (pattern.endsWith("*")) {
      return path.startsWith(pattern.slice(0, -1));
    }
    // Check file extension patterns like *.map
    if (pattern.startsWith("*.")) {
      return path.endsWith(pattern.slice(1));
    }
    return path.startsWith(pattern);
  });
}
