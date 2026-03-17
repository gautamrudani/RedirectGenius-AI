import type { LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { useLoaderData } from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  Text,
  BlockStack,
  InlineStack,
  DataTable,
  Badge,
  ProgressBar,
  Banner,
  Divider,
  Box,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);

  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });
  if (!store) return json({ stats: null });

  const storeId = store.id;
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const [
    totalRedirects,
    activeRedirects,
    total404s,
    unresolved404s,
    resolved404s,
    autoResolved404s,
    ignored404s,
    redirectsThisMonth,
    top404s,
    topRedirects,
    groupCounts,
    recentActivity,
  ] = await Promise.all([
    db.redirect.count({ where: { storeId } }),
    db.redirect.count({ where: { storeId, isActive: true } }),
    db.error404.count({ where: { storeId } }),
    db.error404.count({ where: { storeId, status: "UNRESOLVED" } }),
    db.error404.count({ where: { storeId, status: "RESOLVED" } }),
    db.error404.count({ where: { storeId, status: "AUTO_RESOLVED" } }),
    db.error404.count({ where: { storeId, status: "IGNORED" } }),
    db.redirect.count({ where: { storeId, createdAt: { gte: thirtyDaysAgo } } }),
    db.error404.findMany({
      where: { storeId },
      orderBy: { hitCount: "desc" },
      take: 10,
      select: { path: true, hitCount: true, status: true, group: true },
    }),
    db.redirect.findMany({
      where: { storeId, hitCount: { gt: 0 } },
      orderBy: { hitCount: "desc" },
      take: 10,
      select: { sourcePath: true, targetPath: true, hitCount: true, createdBy: true },
    }),
    db.error404.groupBy({
      by: ["group"],
      where: { storeId },
      _count: { id: true },
    }),
    db.activityLog.findMany({
      where: { storeId, createdAt: { gte: sevenDaysAgo } },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { action: true, createdAt: true, details: true },
    }),
  ]);

  const totalResolved = resolved404s + autoResolved404s;
  const seoHealthScore = total404s > 0 ? Math.round((totalResolved / total404s) * 100) : 100;

  // Redirects by source type
  const [manualCount, aiCount, ruleCount, importCount] = await Promise.all([
    db.redirect.count({ where: { storeId, createdBy: "MANUAL" } }),
    db.redirect.count({ where: { storeId, createdBy: "AI" } }),
    db.redirect.count({ where: { storeId, createdBy: "RULE" } }),
    db.redirect.count({ where: { storeId, createdBy: "BULK_IMPORT" } }),
  ]);

  return json({
    stats: {
      totalRedirects,
      activeRedirects,
      total404s,
      unresolved404s,
      resolved404s,
      autoResolved404s,
      ignored404s,
      redirectsThisMonth,
      seoHealthScore,
      createdByBreakdown: { manualCount, aiCount, ruleCount, importCount },
      plan: store.plan,
      tracked404sThisMonth: store.tracked404sThisMonth,
      aiSuggestionsUsed: store.aiSuggestionsUsed,
    },
    top404s,
    topRedirects,
    groupCounts: groupCounts.map((g) => ({ group: g.group ?? "other", count: g._count.id })),
    recentActivity: recentActivity.map((a) => ({
      ...a,
      createdAt: a.createdAt.toISOString(),
    })),
  });
};

const STATUS_TONES: Record<string, "critical" | "success" | undefined | "info"> = {
  UNRESOLVED: "critical",
  RESOLVED: "success",
  IGNORED: undefined,
  AUTO_RESOLVED: "info",
};

const ACTION_LABELS: Record<string, string> = {
  redirect_created: "Redirect created",
  redirect_deleted: "Redirect deleted",
  "404_detected": "404 detected",
  "404_resolved": "404 resolved",
  "404_ignored": "404 ignored",
  rule_matched: "Rule matched",
  rule_created: "Rule created",
  import_completed: "Import completed",
  webhook_product_deleted: "Product deleted",
  webhook_collection_deleted: "Collection deleted",
  migration_wizard_used: "Migration wizard used",
};

export default function Analytics() {
  const loaderData = useLoaderData<typeof loader>();
  const stats = loaderData.stats;
  const top404s = (loaderData as any).top404s ?? [];
  const topRedirects = (loaderData as any).topRedirects ?? [];
  const groupCounts = (loaderData as any).groupCounts ?? [];
  const recentActivity = (loaderData as any).recentActivity ?? [];

  if (!stats) {
    return (
      <Page title="Analytics">
        <Banner tone="critical">Failed to load analytics data.</Banner>
      </Page>
    );
  }

  const seoColor = stats.seoHealthScore >= 80 ? "success" : stats.seoHealthScore >= 50 ? "warning" : "critical";

  const top404Rows = (top404s as any[]).map((e: any) => [
    e.path.length > 50 ? e.path.slice(0, 50) + "…" : e.path,
    e.hitCount.toLocaleString(),
    e.group ?? "other",
    <Badge key={e.path} tone={STATUS_TONES[e.status]}>{e.status.replace("_", " ")}</Badge>,
  ]);

  const topRedirectRows = (topRedirects as any[]).map((r: any) => [
    r.sourcePath.length > 35 ? r.sourcePath.slice(0, 35) + "…" : r.sourcePath,
    r.targetPath.length > 35 ? r.targetPath.slice(0, 35) + "…" : r.targetPath,
    r.hitCount.toLocaleString(),
    r.createdBy,
  ]);

  const totalResolved = stats.resolved404s + stats.autoResolved404s;

  return (
    <Page title="Analytics" subtitle="Redirect performance and SEO health metrics">
      <BlockStack gap="600">
        {/* SEO Health Score */}
        <Card>
          <BlockStack gap="400">
            <InlineStack align="space-between" blockAlign="center">
              <Text as="h2" variant="headingMd">SEO Health Score</Text>
              <Badge tone={seoColor}>
                {stats.seoHealthScore >= 80 ? "Good" : stats.seoHealthScore >= 50 ? "Fair" : "Poor"}
              </Badge>
            </InlineStack>
            <InlineStack gap="400" blockAlign="center">
              <Text as="span" variant="heading2xl">{stats.seoHealthScore}%</Text>
              <Text as="span" tone="subdued" variant="bodyMd">
                {totalResolved.toLocaleString()} of {stats.total404s.toLocaleString()} 404 errors resolved
              </Text>
            </InlineStack>
            <ProgressBar progress={stats.seoHealthScore} tone={seoColor === "critical" ? "critical" : seoColor === "warning" ? "highlight" : "success"} />
          </BlockStack>
        </Card>

        {/* Key Metrics */}
        <InlineStack gap="400" wrap={false} align="start">
          {[
            { label: "Total Redirects", value: stats.totalRedirects, sub: `${stats.activeRedirects} active` },
            { label: "Total 404s Detected", value: stats.total404s, sub: `${stats.unresolved404s} unresolved` },
            { label: "Redirects This Month", value: stats.redirectsThisMonth, sub: "last 30 days" },
            { label: "AI Suggestions Used", value: stats.aiSuggestionsUsed, sub: "this billing period" },
          ].map((m) => (
            <div key={m.label} style={{ flex: 1 }}>
              <Card>
                <BlockStack gap="200">
                  <Text as="h3" variant="headingMd" tone="subdued">{m.label}</Text>
                  <Text as="p" variant="heading2xl">{m.value.toLocaleString()}</Text>
                  <Text as="span" variant="bodySm" tone="subdued">{m.sub}</Text>
                </BlockStack>
              </Card>
            </div>
          ))}
        </InlineStack>

        <Layout>
          {/* 404 Status Breakdown */}
          <Layout.Section variant="oneHalf">
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">404 Error Status Breakdown</Text>
                {[
                  { label: "Unresolved", count: stats.unresolved404s, tone: "critical" as const, color: "#d82c0d" },
                  { label: "Resolved (manual)", count: stats.resolved404s, tone: "success" as const, color: "#008060" },
                  { label: "Auto-resolved", count: stats.autoResolved404s, tone: "info" as const, color: "#2c6ecb" },
                  { label: "Ignored", count: stats.ignored404s, tone: undefined, color: "#6d7175" },
                ].map((item) => (
                  <BlockStack key={item.label} gap="100">
                    <InlineStack align="space-between">
                      <InlineStack gap="200" blockAlign="center">
                        <Badge tone={item.tone}>{item.label}</Badge>
                      </InlineStack>
                      <Text as="span" variant="bodyMd">{item.count.toLocaleString()}</Text>
                    </InlineStack>
                    <ProgressBar
                      progress={stats.total404s > 0 ? Math.round((item.count / stats.total404s) * 100) : 0}
                      tone={item.tone === "critical" ? "critical" : item.tone === "success" ? "success" : "highlight"}
                    />
                  </BlockStack>
                ))}
              </BlockStack>
            </Card>
          </Layout.Section>

          {/* 404 by URL Group */}
          <Layout.Section variant="oneHalf">
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">404s by URL Type</Text>
                {groupCounts.length === 0 ? (
                  <Text as="p" tone="subdued">No data yet.</Text>
                ) : (
                  (groupCounts as any[]).map((g: any) => (
                    <BlockStack key={g.group} gap="100">
                      <InlineStack align="space-between">
                        <Text as="span" variant="bodyMd" fontWeight="semibold">/{g.group}</Text>
                        <Text as="span" variant="bodyMd">{g.count.toLocaleString()}</Text>
                      </InlineStack>
                      <ProgressBar
                        progress={stats.total404s > 0 ? Math.round((g.count / stats.total404s) * 100) : 0}
                        tone="highlight"
                      />
                    </BlockStack>
                  ))
                )}
              </BlockStack>
            </Card>
          </Layout.Section>
        </Layout>

        <Layout>
          {/* Redirect Source Breakdown */}
          <Layout.Section variant="oneHalf">
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">Redirects Created By</Text>
                {[
                  { label: "Manual", count: stats.createdByBreakdown.manualCount },
                  { label: "AI", count: stats.createdByBreakdown.aiCount },
                  { label: "Rule", count: stats.createdByBreakdown.ruleCount },
                  { label: "Bulk Import", count: stats.createdByBreakdown.importCount },
                ].map((item) => (
                  <InlineStack key={item.label} align="space-between">
                    <Text as="span" variant="bodyMd">{item.label}</Text>
                    <Text as="span" variant="bodyMd" fontWeight="semibold">{item.count.toLocaleString()}</Text>
                  </InlineStack>
                ))}
              </BlockStack>
            </Card>
          </Layout.Section>

          {/* Plan Usage */}
          <Layout.Section variant="oneHalf">
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">Plan Usage</Text>
                <BlockStack gap="200">
                  <InlineStack align="space-between">
                    <Text as="span" variant="bodyMd">Plan</Text>
                    <Badge tone={stats.plan === "BUSINESS" ? "success" : stats.plan === "PRO" ? "attention" : undefined}>
                      {stats.plan}
                    </Badge>
                  </InlineStack>
                  <Divider />
                  {stats.plan === "FREE" && (
                    <>
                      <InlineStack align="space-between">
                        <Text as="span" variant="bodyMd">404s tracked this month</Text>
                        <Text as="span" variant="bodyMd">{stats.tracked404sThisMonth}/50</Text>
                      </InlineStack>
                      <ProgressBar progress={Math.min(100, (stats.tracked404sThisMonth / 50) * 100)} tone={stats.tracked404sThisMonth >= 45 ? "critical" : "highlight"} />
                      <InlineStack align="space-between">
                        <Text as="span" variant="bodyMd">AI suggestions used</Text>
                        <Text as="span" variant="bodyMd">{stats.aiSuggestionsUsed}/10</Text>
                      </InlineStack>
                      <ProgressBar progress={Math.min(100, (stats.aiSuggestionsUsed / 10) * 100)} tone={stats.aiSuggestionsUsed >= 9 ? "critical" : "highlight"} />
                    </>
                  )}
                  {stats.plan === "PRO" && (
                    <>
                      <InlineStack align="space-between">
                        <Text as="span" variant="bodyMd">AI suggestions used</Text>
                        <Text as="span" variant="bodyMd">{stats.aiSuggestionsUsed}/100</Text>
                      </InlineStack>
                      <ProgressBar progress={Math.min(100, (stats.aiSuggestionsUsed / 100) * 100)} tone="highlight" />
                    </>
                  )}
                  {stats.plan === "BUSINESS" && (
                    <Text as="p" tone="subdued">Unlimited on Business plan</Text>
                  )}
                </BlockStack>
              </BlockStack>
            </Card>
          </Layout.Section>
        </Layout>

        {/* Top 404 Errors */}
        <Card>
          <BlockStack gap="400">
            <Text as="h2" variant="headingMd">Top 404 Errors (by hits)</Text>
            {top404s.length === 0 ? (
              <Text as="p" tone="subdued">No 404 errors recorded yet.</Text>
            ) : (
              <DataTable
                columnContentTypes={["text", "numeric", "text", "text"]}
                headings={["Path", "Hits", "Type", "Status"]}
                rows={top404Rows}
                truncate
              />
            )}
          </BlockStack>
        </Card>

        {/* Top Redirects */}
        <Card>
          <BlockStack gap="400">
            <Text as="h2" variant="headingMd">Top Used Redirects (by hits)</Text>
            {topRedirects.length === 0 ? (
              <Text as="p" tone="subdued">No redirect hits recorded yet.</Text>
            ) : (
              <DataTable
                columnContentTypes={["text", "text", "numeric", "text"]}
                headings={["Source", "Target", "Hits", "Created by"]}
                rows={topRedirectRows}
                truncate
              />
            )}
          </BlockStack>
        </Card>

        {/* Recent Activity */}
        <Card>
          <BlockStack gap="400">
            <Text as="h2" variant="headingMd">Recent Activity (last 7 days)</Text>
            {recentActivity.length === 0 ? (
              <Text as="p" tone="subdued">No activity in the last 7 days.</Text>
            ) : (
              <BlockStack gap="200">
                {(recentActivity as any[]).map((log: any, i: number) => (
                  <BlockStack key={i} gap="100">
                    <InlineStack align="space-between">
                      <Text as="span" variant="bodyMd">{ACTION_LABELS[log.action] ?? log.action}</Text>
                      <Text as="span" variant="bodySm" tone="subdued">
                        {new Date(log.createdAt).toLocaleString()}
                      </Text>
                    </InlineStack>
                    {i < recentActivity.length - 1 && <Divider />}
                  </BlockStack>
                ))}
              </BlockStack>
            )}
          </BlockStack>
        </Card>
      </BlockStack>
    </Page>
  );
}
