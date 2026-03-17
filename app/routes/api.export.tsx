import type { LoaderFunctionArgs } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";

/**
 * GET /api/export                — stream all redirects as CSV
 * GET /api/export?template=true — download empty CSV template
 *
 * Uses cursor-based Prisma pagination (500 rows/batch) with a ReadableStream
 * to avoid loading the full redirects table into memory for large stores.
 */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const isTemplate = url.searchParams.get("template") === "true";

  if (isTemplate) {
    const csv =
      "source_path,target_path,redirect_type\n" +
      "/old-page,/new-page,301\n" +
      "/blog/old-post,/blog/new-post,301\n";
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": 'attachment; filename="redirect-template.csv"',
      },
    });
  }

  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });
  if (!store) {
    return new Response("Store not found", { status: 404 });
  }

  const storeId = store.id;
  const date = new Date().toISOString().split("T")[0];
  const BATCH_SIZE = 500;

  const csvHeader =
    "source_path,target_path,redirect_type,created_by,hit_count,is_active,created_at\n";

  // Stream rows using ReadableStream + cursor-based Prisma pagination.
  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(encoder.encode(csvHeader));

      let cursor: string | undefined;

      while (true) {
        const batch = await db.redirect.findMany({
          where: { storeId },
          orderBy: { createdAt: "desc" },
          take: BATCH_SIZE,
          ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
          select: {
            id: true,
            sourcePath: true,
            targetPath: true,
            redirectType: true,
            createdBy: true,
            hitCount: true,
            isActive: true,
            createdAt: true,
          },
        });

        if (batch.length === 0) break;

        const rows = batch
          .map((r) =>
            [
              `"${r.sourcePath.replace(/"/g, '""')}"`,
              `"${r.targetPath.replace(/"/g, '""')}"`,
              r.redirectType === "PERMANENT" ? "301" : "302",
              r.createdBy,
              r.hitCount,
              r.isActive ? "true" : "false",
              r.createdAt.toISOString(),
            ].join(",")
          )
          .join("\n");

        controller.enqueue(encoder.encode(rows + "\n"));

        if (batch.length < BATCH_SIZE) break;
        cursor = batch[batch.length - 1].id;
      }

      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="redirects-${date}.csv"`,
      "Cache-Control": "no-store",
    },
  });
};
