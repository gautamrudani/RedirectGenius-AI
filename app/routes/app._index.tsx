import type { LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { useLoaderData, useNavigate, useRouteError, isRouteErrorResponse } from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  Text,
  BlockStack,
  InlineStack,
  Button,
  Badge,
  DataTable,
  Banner,
  Divider,
  Box,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";
import { detectChains } from "../lib/chains.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shopDomain = session.shop;

  // Ensure store record exists
  let store = await db.store.findUnique({ where: { shopDomain } });
  if (!store) {
    store = await db.store.create({
      data: {
        shopDomain,
        accessToken: session.accessToken ?? "",
        plan: "FREE",
      },
    });
  }

  // Fetch dashboard stats
  const [
    totalRedirects,
    unresolved404s,
    recentErrors,
    recentActivity,
    redirectsThisMonth,
  ] = await Promise.all([
    db.redirect.count({ where: { storeId: store.id, isActive: true } }),
    db.error404.count({
      where: { storeId: store.id, status: "UNRESOLVED" },
    }),
    db.error404.findMany({
      where: { storeId: store.id, status: "UNRESOLVED" },
      orderBy: { hitCount: "desc" },
      take: 10,
      select: {
        id: true,
        path: true,
        hitCount: true,
        firstSeenAt: true,
        aiSuggestedTarget: true,
        aiConfidence: true,
      },
    }),
    db.activityLog.findMany({
      where: { storeId: store.id },
      orderBy: { createdAt: "desc" },
      take: 8,
      select: { id: true, action: true, details: true, createdAt: true },
    }),
    db.redirect.count({
      where: {
        storeId: store.id,
        createdAt: {
          gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
        },
      },
    }),
  ]);

  const totalErrors = await db.error404.count({ where: { storeId: store.id } });
  const resolvedErrors = await db.error404.count({
    where: {
      storeId: store.id,
      status: { in: ["RESOLVED", "AUTO_RESOLVED"] },
    },
  });
  const seoHealthScore =
    totalErrors > 0
      ? Math.round((resolvedErrors / totalErrors) * 100)
      : 100;

  // Detect redirect chains for dashboard warning
  const allRedirects = await db.redirect.findMany({
    where: { storeId: store.id, isActive: true },
    select: { sourcePath: true, targetPath: true },
  });
  const chains = detectChains(allRedirects);
  const chainCount = chains.length;

  return json({
    store: {
      plan: store.plan,
      tracked404sThisMonth: store.tracked404sThisMonth,
    },
    stats: {
      totalRedirects,
      unresolved404s,
      redirectsThisMonth,
      seoHealthScore,
    },
    chainCount,
    recentErrors: recentErrors.map((e) => ({
      ...e,
      firstSeenAt: e.firstSeenAt.toISOString(),
    })),
    recentActivity: recentActivity.map((a) => ({
      ...a,
      createdAt: a.createdAt.toISOString(),
    })),
  });
};

function formatActionLabel(action: string): string {
  const labels: Record<string, string> = {
    redirect_created: "Redirect Created",
    redirect_deleted: "Redirect Deleted",
    "404_detected": "404 Detected",
    "404_resolved": "404 Resolved",
    "404_ignored": "404 Ignored",
    rule_matched: "Rule Matched",
    rule_created: "Rule Created",
    import_completed: "Import Completed",
    webhook_product_deleted: "Product Deleted (Webhook)",
    webhook_collection_deleted: "Collection Deleted (Webhook)",
  };
  return labels[action] ?? action;
}

function timeAgo(isoString: string): string {
  const date = new Date(isoString);
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function Dashboard() {
  const { stats, recentErrors, recentActivity, store, chainCount } =
    useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const seoColor =
    stats.seoHealthScore >= 80
      ? "success"
      : stats.seoHealthScore >= 50
        ? "warning"
        : "critical";

  const errorRows = recentErrors.map((e) => [
    <Text as="span" variant="bodyMd" key={e.id}>
      {e.path}
    </Text>,
    e.hitCount.toString(),
    new Date(e.firstSeenAt).toLocaleDateString(),
    e.aiSuggestedTarget ? (
      <Badge tone="info" key={`ai-${e.id}`}>
        {e.aiSuggestedTarget}
      </Badge>
    ) : (
      "—"
    ),
    <Button
      key={`fix-${e.id}`}
      size="slim"
      onClick={() => navigate(`/app/errors/${e.id}`)}
    >
      Fix
    </Button>,
  ]);

  return (
    <Page
      title="Dashboard"
      subtitle="Overview of your redirect health and SEO protection"
      primaryAction={{
        content: "Create Redirect",
        onAction: () => navigate("/app/redirects/new"),
      }}
      secondaryActions={[
        { content: "Import CSV", onAction: () => navigate("/app/import") },
        { content: "Migration Wizard", onAction: () => navigate("/app/migration") },
      ]}
    >
      <BlockStack gap="600">
        {store.plan === "FREE" && (
          <Banner
            title="You're on the Free plan"
            action={{ content: "Upgrade to Pro", onAction: () => navigate("/app/billing") }}
            tone="info"
          >
            <p>
              You have tracked {store.tracked404sThisMonth}/50 free 404s this
              month. Upgrade to Pro for unlimited tracking + AI suggestions.
            </p>
          </Banner>
        )}

        {/* Chain warning */}
        {chainCount > 0 && (
          <Banner
            title={`${chainCount} redirect chain${chainCount !== 1 ? "s" : ""} detected`}
            action={{ content: "View redirects", onAction: () => navigate("/app/redirects") }}
            tone="warning"
          >
            <p>
              Redirect chains reduce SEO value and slow down visitors. A chain
              occurs when redirect A points to B, and B itself redirects to C.
              Review your redirects to flatten them into direct A→C links.
            </p>
          </Banner>
        )}

        {/* Stats Cards */}
        <InlineStack gap="400" wrap={false} align="start">
          <div style={{ flex: 1 }}>
            <Card>
              <BlockStack gap="200">
                <Text as="h3" variant="headingMd" tone="subdued">Active Redirects</Text>
                <Text as="p" variant="heading2xl">{stats.totalRedirects.toLocaleString()}</Text>
                <Text as="span" variant="bodySm" tone="subdued">total in store</Text>
              </BlockStack>
            </Card>
          </div>
          <div style={{ flex: 1 }}>
            <Card>
              <BlockStack gap="200">
                <Text as="h3" variant="headingMd" tone="subdued">Unresolved 404s</Text>
                <Text as="p" variant="heading2xl" tone={stats.unresolved404s > 0 ? "critical" : "success"}>
                  {stats.unresolved404s.toLocaleString()}
                </Text>
                <Text as="span" variant="bodySm" tone="subdued">need attention</Text>
              </BlockStack>
            </Card>
          </div>
          <div style={{ flex: 1 }}>
            <Card>
              <BlockStack gap="200">
                <Text as="h3" variant="headingMd" tone="subdued">Redirects This Month</Text>
                <Text as="p" variant="heading2xl">{stats.redirectsThisMonth.toLocaleString()}</Text>
                <Text as="span" variant="bodySm" tone="subdued">created this month</Text>
              </BlockStack>
            </Card>
          </div>
          <div style={{ flex: 1 }}>
            <Card>
              <BlockStack gap="200">
                <Text as="h3" variant="headingMd" tone="subdued">SEO Health Score</Text>
                <InlineStack gap="200" align="start" blockAlign="center">
                  <Text as="p" variant="heading2xl">{stats.seoHealthScore}%</Text>
                  <Badge tone={seoColor}>
                    {stats.seoHealthScore >= 80 ? "Good" : stats.seoHealthScore >= 50 ? "Fair" : "Poor"}
                  </Badge>
                </InlineStack>
                <Text as="span" variant="bodySm" tone="subdued">resolved / total 404s</Text>
              </BlockStack>
            </Card>
          </div>
        </InlineStack>

        {/* Recent 404 Errors */}
        <Layout>
          <Layout.Section>
            <Card>
              <BlockStack gap="400">
                <InlineStack align="space-between" blockAlign="center">
                  <Text as="h2" variant="headingMd">
                    Recent Unresolved 404 Errors
                  </Text>
                  <Button
                    variant="plain"
                    onClick={() => navigate("/app/errors")}
                  >
                    View all
                  </Button>
                </InlineStack>
                {recentErrors.length === 0 ? (
                  <Box padding="400">
                    <BlockStack gap="200" align="center">
                      <Text as="p" variant="bodyMd" tone="subdued" alignment="center">
                        No unresolved 404 errors. Great job!
                      </Text>
                    </BlockStack>
                  </Box>
                ) : (
                  <DataTable
                    columnContentTypes={[
                      "text",
                      "numeric",
                      "text",
                      "text",
                      "text",
                    ]}
                    headings={[
                      "Path",
                      "Hits",
                      "First Seen",
                      "AI Suggestion",
                      "Action",
                    ]}
                    rows={errorRows}
                    truncate
                  />
                )}
              </BlockStack>
            </Card>
          </Layout.Section>

          {/* Recent Activity */}
          <Layout.Section variant="oneThird">
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">
                  Recent Activity
                </Text>
                {recentActivity.length === 0 ? (
                  <Text as="p" variant="bodyMd" tone="subdued">
                    No recent activity.
                  </Text>
                ) : (
                  <BlockStack gap="300">
                    {recentActivity.map((log, i) => (
                      <BlockStack key={log.id} gap="100">
                        <InlineStack align="space-between">
                          <Text as="span" variant="bodySm">
                            {formatActionLabel(log.action)}
                          </Text>
                          <Text as="span" variant="bodySm" tone="subdued">
                            {timeAgo(log.createdAt)}
                          </Text>
                        </InlineStack>
                        {i < recentActivity.length - 1 && <Divider />}
                      </BlockStack>
                    ))}
                  </BlockStack>
                )}
              </BlockStack>
            </Card>
          </Layout.Section>
        </Layout>

        {/* Quick Actions */}
        <Card>
          <BlockStack gap="400">
            <Text as="h2" variant="headingMd">
              Quick Actions
            </Text>
            <InlineStack gap="300" wrap>
              <Button onClick={() => navigate("/app/redirects/new")}>
                + Create Redirect
              </Button>
              <Button onClick={() => navigate("/app/import")}>
                Upload CSV
              </Button>
              <Button onClick={() => navigate("/app/migration")}>
                Migration Wizard
              </Button>
              <Button onClick={() => navigate("/app/errors")}>
                View 404 Errors
              </Button>
              <Button onClick={() => navigate("/app/rules")}>
                Manage Rules
              </Button>
            </InlineStack>
          </BlockStack>
        </Card>
      </BlockStack>
    </Page>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  return (
    <Page title="Something went wrong">
      <Banner
        tone="critical"
        action={{ content: "Try again", onAction: () => window.location.reload() }}
      >
        <Text as="p" variant="bodyMd">
          {isRouteErrorResponse(error)
            ? `${error.status} — ${error.statusText || "Error loading dashboard"}`
            : error instanceof Error
            ? error.message
            : "An unexpected error occurred."}
        </Text>
      </Banner>
    </Page>
  );
}
