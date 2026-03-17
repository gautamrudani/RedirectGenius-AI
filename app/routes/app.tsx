import type { HeadersFunction, LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { Link, Outlet, useLoaderData, useRouteError } from "@remix-run/react";
import { boundary } from "@shopify/shopify-app-remix/server";
import { AppProvider } from "@shopify/shopify-app-remix/react";
import { NavMenu } from "@shopify/app-bridge-react";
// @ts-ignore
import polarisStyles from "@shopify/polaris/build/esm/styles.css?url";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";

export const links = () => [{ rel: "stylesheet", href: polarisStyles }];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  console.log("[app.tsx loader] incoming:", url.pathname);

  try {
    const { session } = await authenticate.admin(request);
    console.log("[app.tsx loader] auth SUCCESS, shop:", session?.shop);

    // Ensure store record exists
    if (session?.shop) {
      let store = await db.store.findUnique({ where: { shopDomain: session.shop } });
      if (!store) {
        store = await db.store.create({
          data: {
            shopDomain: session.shop,
            accessToken: session.accessToken ?? "",
            plan: "FREE",
          },
        });
      }

      // Lazy monthly reset — runs on first request of each new calendar month.
      // No cron job needed: resets tracked404sThisMonth and aiSuggestionsUsed to 0.
      const now = new Date();
      const lastReset = store.lastResetAt;
      const needsReset =
        !lastReset ||
        lastReset.getFullYear() < now.getFullYear() ||
        (lastReset.getFullYear() === now.getFullYear() &&
          lastReset.getMonth() < now.getMonth());

      if (needsReset) {
        await db.store.update({
          where: { id: store.id },
          data: {
            tracked404sThisMonth: 0,
            aiSuggestionsUsed: 0,
            lastResetAt: now,
          },
        });
      }
    }

    return json({
      apiKey: process.env.SHOPIFY_API_KEY || "",
    });
  } catch (thrown) {
    console.log("[app.tsx loader] auth threw:", thrown instanceof Response ? `Response ${thrown.status}` : thrown);
    throw thrown;
  }
};

export default function App() {
  const { apiKey } = useLoaderData<typeof loader>();

  return (
    <AppProvider isEmbeddedApp apiKey={apiKey}>
      <NavMenu>
        <Link to="/app" rel="home">
          Dashboard
        </Link>
        <Link to="/app/redirects">Redirects</Link>
        <Link to="/app/errors">404 Errors</Link>
        <Link to="/app/rules">Redirect Rules</Link>
        <Link to="/app/import">Bulk Import</Link>
        <Link to="/app/migration">Migration Wizard</Link>
        <Link to="/app/analytics">Analytics</Link>
        <Link to="/app/settings">Settings</Link>
        <Link to="/app/billing">Billing</Link>
      </NavMenu>
      <Outlet />
    </AppProvider>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
