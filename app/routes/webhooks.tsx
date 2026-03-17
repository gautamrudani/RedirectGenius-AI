import type { ActionFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";

function categorizeUrl(path: string): string {
  if (path.startsWith("/products/")) return "products";
  if (path.startsWith("/collections/")) return "collections";
  if (path.startsWith("/pages/")) return "pages";
  if (path.startsWith("/blogs/")) return "pages";
  return "other";
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const { topic, shop, session, payload } = await authenticate.webhook(request);

  console.log(`[Webhook] Received topic: ${topic} for shop: ${shop}`);

  const store = await db.store.findUnique({ where: { shopDomain: shop } });
  if (!store) {
    console.log(`[Webhook] Store not found for shop: ${shop}`);
    return json({ success: false }, { status: 200 }); // return 200 to avoid retries for unknown stores
  }

  try {
    switch (topic) {
      // ==================== APP UNINSTALLED ====================
      case "APP_UNINSTALLED": {
        // Clean up store data on uninstall
        await db.store.delete({ where: { shopDomain: shop } });
        console.log(`[Webhook] Store ${shop} data deleted on APP_UNINSTALLED`);
        break;
      }

      // ==================== PRODUCT DELETED ====================
      case "PRODUCTS_DELETE": {
        const product = payload as { id: number; handle: string; title: string };
        const productHandle = product.handle ?? String(product.id);
        const productPath = `/products/${productHandle}`;

        // Create a proactive 404 entry BEFORE customers hit it
        const existing = await db.error404.findUnique({
          where: { storeId_path: { storeId: store.id, path: productPath } },
        });

        if (!existing) {
          await db.error404.create({
            data: {
              storeId: store.id,
              path: productPath,
              status: "UNRESOLVED",
              group: "products",
              hitCount: 0,
            },
          });

          await db.activityLog.create({
            data: {
              storeId: store.id,
              action: "webhook_product_deleted",
              details: JSON.stringify({
                path: productPath,
                productTitle: product.title,
              }),
            },
          });

          console.log(
            `[Webhook] Proactive 404 created for deleted product: ${productPath}`
          );
        }
        break;
      }

      // ==================== COLLECTIONS DELETED ====================
      case "COLLECTIONS_DELETE": {
        const collection = payload as { id: number; handle: string; title: string };
        const collectionHandle = collection.handle ?? String(collection.id);
        const collectionPath = `/collections/${collectionHandle}`;

        const existing = await db.error404.findUnique({
          where: {
            storeId_path: { storeId: store.id, path: collectionPath },
          },
        });

        if (!existing) {
          await db.error404.create({
            data: {
              storeId: store.id,
              path: collectionPath,
              status: "UNRESOLVED",
              group: "collections",
              hitCount: 0,
            },
          });

          await db.activityLog.create({
            data: {
              storeId: store.id,
              action: "webhook_collection_deleted",
              details: JSON.stringify({
                path: collectionPath,
                collectionTitle: collection.title,
              }),
            },
          });

          console.log(
            `[Webhook] Proactive 404 created for deleted collection: ${collectionPath}`
          );
        }
        break;
      }

      // ==================== GDPR: CUSTOMER DATA REQUEST ====================
      case "CUSTOMERS_DATA_REQUEST": {
        // Required for Shopify App Store approval.
        // We don't store customer PII — log the request for compliance.
        console.log(
          `[Webhook] GDPR customers/data_request received for shop: ${shop}`
        );
        // If you store customer data, you would email it to the customer here.
        break;
      }

      // ==================== GDPR: CUSTOMER REDACT ====================
      case "CUSTOMERS_REDACT": {
        // Required for Shopify App Store approval.
        // We don't store customer PII — log for compliance.
        console.log(
          `[Webhook] GDPR customers/redact received for shop: ${shop}`
        );
        break;
      }

      // ==================== GDPR: SHOP REDACT ====================
      case "SHOP_REDACT": {
        // Called 48 hours after app uninstalled. Delete all store data.
        await db.store.deleteMany({ where: { shopDomain: shop } });
        console.log(
          `[Webhook] GDPR shop/redact: All data deleted for shop: ${shop}`
        );
        break;
      }

      default: {
        console.log(`[Webhook] Unhandled topic: ${topic}`);
      }
    }
  } catch (error) {
    console.error(`[Webhook] Error processing ${topic} for ${shop}:`, error);
    // Return 200 to prevent Shopify from retrying — we'll handle errors internally
  }

  return json({ success: true });
};
