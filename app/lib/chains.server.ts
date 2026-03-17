/**
 * Redirect chain and cycle detection.
 *
 * A "chain" is A→B→C: the target of one redirect is the source of another.
 *   SEO impact: browsers follow each hop, PageRank passes through fewer hops.
 *   Fix: update A to point directly to C.
 *
 * A "cycle" is A→B→A: an infinite redirect loop.
 *   SEO impact: crawlers abort. Browsers show ERR_TOO_MANY_REDIRECTS.
 *   Fix: delete or repoint one leg of the cycle.
 */

import { db } from "../db.server";

export interface ChainResult {
  chain: string[]; // ["/a", "/b", "/c"] — ordered path from start to end
  type: "chain" | "cycle";
}

/**
 * Detect all redirect chains (length ≥ 3) and cycles in the store's redirects.
 *
 * Algorithm: build a directed graph (source→target), then walk each path
 * until we hit a dead end (chain) or revisit a node (cycle).
 */
export function detectChains(
  redirects: Array<{ sourcePath: string; targetPath: string }>
): ChainResult[] {
  // Forward graph: source → target
  const graph = new Map<string, string>();
  for (const r of redirects) {
    graph.set(r.sourcePath, r.targetPath);
  }

  const results: ChainResult[] = [];
  const fullyVisited = new Set<string>();

  for (const [start] of graph) {
    if (fullyVisited.has(start)) continue;

    const chain: string[] = [start];
    const inChain = new Set<string>([start]);

    let current = graph.get(start);

    while (current !== undefined) {
      if (inChain.has(current)) {
        // Cycle: current node was already seen in this walk
        const cycleStart = chain.indexOf(current);
        results.push({
          chain: [...chain.slice(cycleStart), current],
          type: "cycle",
        });
        break;
      }

      chain.push(current);
      inChain.add(current);

      if (!graph.has(current)) break; // End of chain (target is not a source)
      current = graph.get(current)!;
    }

    // Only report chains of 3+ nodes (otherwise it's just a single redirect)
    if (chain.length >= 3 && !results.some((r) => r.chain[0] === start)) {
      results.push({ chain, type: "chain" });
    }

    for (const node of chain) fullyVisited.add(node);
  }

  return results;
}

/**
 * Returns the set of all source paths that are part of any chain or cycle.
 * Used to add warning badges on the redirects list page.
 */
export function getChainedSourcePaths(chains: ChainResult[]): Set<string> {
  const paths = new Set<string>();
  for (const { chain } of chains) {
    // Only flag source paths (all nodes except the final destination)
    for (let i = 0; i < chain.length - 1; i++) {
      paths.add(chain[i]);
    }
  }
  return paths;
}

/**
 * Flatten a chain by updating the first redirect to point directly to the
 * last destination, bypassing all intermediate hops.
 *
 * Example: A→B→C becomes A→C (B→C is left untouched).
 */
export async function flattenChain(
  storeId: string,
  chain: string[]
): Promise<{ updated: number }> {
  if (chain.length < 3) return { updated: 0 };

  const source = chain[0];
  const finalTarget = chain[chain.length - 1];

  const result = await db.redirect.updateMany({
    where: { storeId, sourcePath: source },
    data: { targetPath: finalTarget },
  });

  return { updated: result.count };
}
