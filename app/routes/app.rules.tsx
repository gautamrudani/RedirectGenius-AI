import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import {
  useLoaderData,
  useNavigate,
  useSubmit,
  useNavigation,
  useRouteError,
  isRouteErrorResponse,
} from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  IndexTable,
  Text,
  Badge,
  Button,
  BlockStack,
  EmptyState,
  Modal,
  InlineStack,
  useIndexResourceState,
  Banner,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";
import { useState } from "react";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);

  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });
  if (!store) return json({ rules: [], store: null });

  const rules = await db.redirectRule.findMany({
    where: { storeId: store.id },
    orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
  });

  return json({
    rules: rules.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
      lastMatchAt: r.lastMatchAt?.toISOString() ?? null,
    })),
    store: { plan: store.plan },
  });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = formData.get("intent") as string;

  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });
  if (!store) return json({ error: "Store not found" }, { status: 404 });

  if (intent === "delete") {
    const ids = formData.getAll("ids") as string[];
    await db.redirectRule.deleteMany({
      where: { id: { in: ids }, storeId: store.id },
    });
    return json({ success: true });
  }

  if (intent === "toggle_active") {
    const ids = formData.getAll("ids") as string[];
    const isActive = formData.get("isActive") === "true";
    await db.redirectRule.updateMany({
      where: { id: { in: ids }, storeId: store.id },
      data: { isActive },
    });
    return json({ success: true });
  }

  return json({ error: "Unknown intent" }, { status: 400 });
};

const MATCH_TYPE_LABELS: Record<string, string> = {
  WILDCARD: "Wildcard",
  PREFIX: "Prefix",
  REGEX: "Regex",
  EXACT: "Exact",
};

const MATCH_TYPE_TONES: Record<string, "info" | "success" | "attention" | "warning"> = {
  WILDCARD: "info",
  PREFIX: "success",
  REGEX: "warning",
  EXACT: "attention",
};

export default function Rules() {
  const loaderData = useLoaderData<typeof loader>();
  const rules = ((loaderData as any).rules ?? []) as any[];
  const store = (loaderData as any).store as { plan: string } | null;
  const navigate = useNavigate();
  const submit = useSubmit();
  const navigation = useNavigation();
  const isLoading = navigation.state === "loading";

  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  const resourceName = { singular: "rule", plural: "rules" };
  const { selectedResources, allResourcesSelected, handleSelectionChange, clearSelection } =
    useIndexResourceState(rules as { [key: string]: unknown }[]);

  const handleDelete = () => {
    const formData = new FormData();
    formData.append("intent", "delete");
    selectedResources.forEach((id) => formData.append("ids", id));
    submit(formData, { method: "POST" });
    clearSelection();
    setDeleteModalOpen(false);
  };

  const promotedBulkActions = [
    { content: "Delete selected", onAction: () => setDeleteModalOpen(true) },
    {
      content: "Disable selected",
      onAction: () => {
        const formData = new FormData();
        formData.append("intent", "toggle_active");
        formData.append("isActive", "false");
        selectedResources.forEach((id) => formData.append("ids", id));
        submit(formData, { method: "POST" });
        clearSelection();
      },
    },
    {
      content: "Enable selected",
      onAction: () => {
        const formData = new FormData();
        formData.append("intent", "toggle_active");
        formData.append("isActive", "true");
        selectedResources.forEach((id) => formData.append("ids", id));
        submit(formData, { method: "POST" });
        clearSelection();
      },
    },
  ];

  // Check rule limits for free plan
  const FREE_RULE_LIMIT = 3;
  const atLimit = store?.plan === "FREE" && rules.length >= FREE_RULE_LIMIT;

  const rowMarkup = (rules as any[]).map((rule, index) => (
    <IndexTable.Row
      id={rule.id}
      key={rule.id}
      selected={selectedResources.includes(rule.id)}
      position={index}
      onClick={() => navigate(`/app/rules/${rule.id}`)}
    >
      <IndexTable.Cell>
        <Text as="span" variant="bodyMd" fontWeight="semibold">{rule.name}</Text>
      </IndexTable.Cell>
      <IndexTable.Cell>
        <Text as="span" variant="bodySm" tone="subdued">{rule.sourcePattern}</Text>
      </IndexTable.Cell>
      <IndexTable.Cell>
        <Text as="span" variant="bodySm">{rule.targetPattern}</Text>
      </IndexTable.Cell>
      <IndexTable.Cell>
        <Badge tone={MATCH_TYPE_TONES[rule.matchType]}>
          {MATCH_TYPE_LABELS[rule.matchType]}
        </Badge>
      </IndexTable.Cell>
      <IndexTable.Cell>
        <Text as="span" variant="bodyMd" alignment="end">
          {rule.matchCount.toLocaleString()}
        </Text>
      </IndexTable.Cell>
      <IndexTable.Cell>
        <Text as="span" variant="bodyMd" alignment="end">
          {rule.priority}
        </Text>
      </IndexTable.Cell>
      <IndexTable.Cell>
        <Badge tone={rule.isActive ? "success" : undefined}>
          {rule.isActive ? "Active" : "Inactive"}
        </Badge>
      </IndexTable.Cell>
    </IndexTable.Row>
  ));

  return (
    <Page
      title="Redirect Rules"
      subtitle="Create pattern-based rules to automatically redirect matching URLs"
      primaryAction={{
        content: "Create rule",
        onAction: () => navigate("/app/rules/new"),
        disabled: atLimit,
      }}
      secondaryActions={[
        { content: "Migration wizard", onAction: () => navigate("/app/migration") },
      ]}
    >
      <BlockStack gap="400">
        {atLimit && (
          <Banner
            title="Rule limit reached"
            action={{ content: "Upgrade to Pro", onAction: () => navigate("/app/billing") }}
            tone="warning"
          >
            <p>Free plan allows up to {FREE_RULE_LIMIT} redirect rules. Upgrade to Pro for unlimited rules and wildcard patterns.</p>
          </Banner>
        )}

        <Card padding="0">
          {rules.length === 0 ? (
            <EmptyState
              heading="No redirect rules yet"
              action={{ content: "Create rule", onAction: () => navigate("/app/rules/new") }}
              secondaryAction={{ content: "Use migration wizard", onAction: () => navigate("/app/migration") }}
              image="https://cdn.shopify.com/s/files/1/0262/4071/2726/files/emptystate-files.png"
            >
              <p>Create pattern-based rules to automatically redirect entire URL structures at once.</p>
            </EmptyState>
          ) : (
            <IndexTable
              resourceName={resourceName}
              itemCount={rules.length}
              selectedItemsCount={allResourcesSelected ? "All" : selectedResources.length}
              onSelectionChange={handleSelectionChange}
              promotedBulkActions={promotedBulkActions}
              loading={isLoading}
              headings={[
                { title: "Name" },
                { title: "Source pattern" },
                { title: "Target pattern" },
                { title: "Match type" },
                { title: "Matches", alignment: "end" },
                { title: "Priority", alignment: "end" },
                { title: "Status" },
              ]}
            >
              {rowMarkup}
            </IndexTable>
          )}
        </Card>

        <Card>
          <BlockStack gap="300">
            <Text as="h2" variant="headingMd">How Rules Work</Text>
            <Text as="p" variant="bodyMd" tone="subdued">
              Rules are checked in priority order (highest first) when a new 404 is detected. If a rule matches, the redirect is created automatically in Shopify.
            </Text>
            <InlineStack gap="400" wrap>
              <BlockStack gap="100">
                <Badge tone="info">Wildcard</Badge>
                <Text as="p" variant="bodySm">/products/*.html → /products/:match</Text>
              </BlockStack>
              <BlockStack gap="100">
                <Badge tone="success">Prefix</Badge>
                <Text as="p" variant="bodySm">/old-blog/ → /blog/</Text>
              </BlockStack>
              <BlockStack gap="100">
                <Badge tone="warning">Regex (Business)</Badge>
                <Text as="p" variant="bodySm">/product/([0-9]+) → /products/$1</Text>
              </BlockStack>
            </InlineStack>
          </BlockStack>
        </Card>
      </BlockStack>

      <Modal
        open={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        title={`Delete ${selectedResources.length} rule${selectedResources.length > 1 ? "s" : ""}?`}
        primaryAction={{ content: "Delete", destructive: true, onAction: handleDelete }}
        secondaryActions={[{ content: "Cancel", onAction: () => setDeleteModalOpen(false) }]}
      >
        <Modal.Section>
          <Text as="p">This will permanently delete the selected rules. Existing redirects created by these rules will not be affected.</Text>
        </Modal.Section>
      </Modal>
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
            ? `${error.status} — ${error.statusText || "Error loading rules"}`
            : error instanceof Error
            ? error.message
            : "An unexpected error occurred."}
        </Text>
      </Banner>
    </Page>
  );
}
