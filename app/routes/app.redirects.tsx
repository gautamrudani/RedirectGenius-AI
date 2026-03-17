import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import {
  useLoaderData,
  useNavigate,
  useSubmit,
  useNavigation,
  useSearchParams,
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
  Filters,
  ChoiceList,
  Pagination,
  InlineStack,
  Tooltip,
  EmptyState,
  BlockStack,
  useIndexResourceState,
  Modal,
  Banner,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";
import { shopifyDeleteRedirect } from "../lib/shopify-api.server";
import { detectChains, getChainedSourcePaths } from "../lib/chains.server";
import { useState, useCallback } from "react";

const PAGE_SIZE = 50;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);

  const page = parseInt(url.searchParams.get("page") ?? "1", 10);
  const search = url.searchParams.get("search") ?? "";
  const typeFilter = url.searchParams.get("type") ?? "";
  const createdByFilter = url.searchParams.get("createdBy") ?? "";
  const statusFilter = url.searchParams.get("status") ?? "";

  const store = await db.store.findUnique({
    where: { shopDomain: session.shop },
  });
  if (!store) return json({ redirects: [], total: 0, page: 1, store: null });

  const where: any = { storeId: store.id };
  if (search) {
    where.OR = [
      { sourcePath: { contains: search } },
      { targetPath: { contains: search } },
    ];
  }
  if (typeFilter) where.redirectType = typeFilter;
  if (createdByFilter) where.createdBy = createdByFilter;
  if (statusFilter === "active") where.isActive = true;
  if (statusFilter === "inactive") where.isActive = false;

  const [redirects, total] = await Promise.all([
    db.redirect.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: PAGE_SIZE,
      skip: (page - 1) * PAGE_SIZE,
      select: {
        id: true,
        sourcePath: true,
        targetPath: true,
        redirectType: true,
        createdBy: true,
        isActive: true,
        hitCount: true,
        lastHitAt: true,
        createdAt: true,
        shopifyRedirectId: true,
      },
    }),
    db.redirect.count({ where }),
  ]);

  // Detect chains across ALL active redirects (not just current page)
  const allForChain = await db.redirect.findMany({
    where: { storeId: store.id, isActive: true },
    select: { sourcePath: true, targetPath: true },
  });
  const chains = detectChains(allForChain);
  const chainedPaths = Array.from(getChainedSourcePaths(chains));

  return json({
    redirects: redirects.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
      lastHitAt: r.lastHitAt?.toISOString() ?? null,
    })),
    total,
    page,
    storeId: store.id,
    storePlan: store.plan,
    chainCount: chains.length,
    chainedPaths,
  });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = formData.get("intent") as string;

  const store = await db.store.findUnique({
    where: { shopDomain: session.shop },
  });
  if (!store) return json({ error: "Store not found" }, { status: 404 });

  if (intent === "delete") {
    const ids = formData.getAll("ids") as string[];
    for (const id of ids) {
      const redirect = await db.redirect.findFirst({
        where: { id, storeId: store.id },
      });
      if (!redirect) continue;
      if (redirect.shopifyRedirectId) {
        try {
          await shopifyDeleteRedirect(admin, redirect.shopifyRedirectId);
        } catch (e) {
          console.error("Failed to delete from Shopify:", e);
        }
      }
      await db.redirect.delete({ where: { id } });
    }
    return json({ success: true });
  }

  if (intent === "toggle_active") {
    const ids = formData.getAll("ids") as string[];
    const isActive = formData.get("isActive") === "true";
    await db.redirect.updateMany({
      where: { id: { in: ids }, storeId: store.id },
      data: { isActive },
    });
    return json({ success: true });
  }

  return json({ error: "Unknown intent" }, { status: 400 });
};

const CREATED_BY_LABELS: Record<string, string> = {
  MANUAL: "Manual",
  AI: "AI",
  RULE: "Rule",
  BULK_IMPORT: "Import",
  PROACTIVE: "Proactive",
  WEBHOOK: "Webhook",
};

const CREATED_BY_TONES: Record<string, "info" | "success" | "attention" | "new"> = {
  MANUAL: "info",
  AI: "attention",
  RULE: "success",
  BULK_IMPORT: "new",
  PROACTIVE: "attention",
  WEBHOOK: "success",
};

export default function Redirects() {
  const loaderData = useLoaderData<typeof loader>();
  const redirects = (loaderData.redirects ?? []) as NonNullable<typeof loaderData.redirects>;
  const total = loaderData.total;
  const page = loaderData.page;
  const storePlan = (loaderData as any).storePlan as string | undefined;
  const chainCount = (loaderData as any).chainCount as number ?? 0;
  const chainedPathsSet = new Set<string>((loaderData as any).chainedPaths as string[] ?? []);
  const navigate = useNavigate();
  const submit = useSubmit();
  const navigation = useNavigation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  const resourceName = { singular: "redirect", plural: "redirects" };
  const { selectedResources, allResourcesSelected, handleSelectionChange, clearSelection } =
    useIndexResourceState(redirects as { [key: string]: unknown }[]);

  const isLoading = navigation.state === "loading";

  const handleSearch = useCallback(
    (value: string) => {
      const p = new URLSearchParams(searchParams);
      if (value) p.set("search", value);
      else p.delete("search");
      p.set("page", "1");
      setSearchParams(p);
    },
    [searchParams, setSearchParams]
  );

  const handleFilterChange = useCallback(
    (key: string, value: string[]) => {
      const p = new URLSearchParams(searchParams);
      if (value.length > 0) p.set(key, value[0]);
      else p.delete(key);
      p.set("page", "1");
      setSearchParams(p);
    },
    [searchParams, setSearchParams]
  );

  const handleClearAll = () => {
    setSearchParams(new URLSearchParams());
  };

  const handleDelete = () => {
    const formData = new FormData();
    formData.append("intent", "delete");
    selectedResources.forEach((id) => formData.append("ids", id));
    submit(formData, { method: "POST" });
    clearSelection();
    setDeleteModalOpen(false);
  };

  const promotedBulkActions = [
    {
      content: "Delete selected",
      onAction: () => setDeleteModalOpen(true),
    },
    {
      content: "Deactivate selected",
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
      content: "Activate selected",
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

  const filters = [
    {
      key: "type",
      label: "Redirect type",
      filter: (
        <ChoiceList
          title="Type"
          titleHidden
          choices={[
            { label: "301 Permanent", value: "PERMANENT" },
            { label: "302 Temporary", value: "TEMPORARY" },
          ]}
          selected={searchParams.get("type") ? [searchParams.get("type")!] : []}
          onChange={(v) => handleFilterChange("type", v)}
        />
      ),
      shortcut: true,
    },
    {
      key: "createdBy",
      label: "Created by",
      filter: (
        <ChoiceList
          title="Created by"
          titleHidden
          choices={[
            { label: "Manual", value: "MANUAL" },
            { label: "AI", value: "AI" },
            { label: "Rule", value: "RULE" },
            { label: "Bulk Import", value: "BULK_IMPORT" },
          ]}
          selected={searchParams.get("createdBy") ? [searchParams.get("createdBy")!] : []}
          onChange={(v) => handleFilterChange("createdBy", v)}
        />
      ),
    },
    {
      key: "status",
      label: "Status",
      filter: (
        <ChoiceList
          title="Status"
          titleHidden
          choices={[
            { label: "Active", value: "active" },
            { label: "Inactive", value: "inactive" },
          ]}
          selected={searchParams.get("status") ? [searchParams.get("status")!] : []}
          onChange={(v) => handleFilterChange("status", v)}
        />
      ),
      shortcut: true,
    },
  ];

  const appliedFilters = filters
    .filter((f) => searchParams.get(f.key))
    .map((f) => ({
      key: f.key,
      label: `${f.label}: ${searchParams.get(f.key)}`,
      onRemove: () => handleFilterChange(f.key, []),
    }));

  const totalPages = Math.ceil(total / PAGE_SIZE);

  const rowMarkup = (redirects as any[]).map((redirect, index) => (
    <IndexTable.Row
      id={redirect.id}
      key={redirect.id}
      selected={selectedResources.includes(redirect.id)}
      position={index}
      onClick={() => navigate(`/app/redirects/${redirect.id}`)}
    >
      <IndexTable.Cell>
        <Tooltip content={redirect.sourcePath}>
          <Text as="span" variant="bodyMd" fontWeight="semibold">
            {redirect.sourcePath.length > 40
              ? redirect.sourcePath.slice(0, 40) + "…"
              : redirect.sourcePath}
          </Text>
        </Tooltip>
      </IndexTable.Cell>
      <IndexTable.Cell>
        <Tooltip content={redirect.targetPath}>
          <Text as="span" variant="bodyMd">
            {redirect.targetPath.length > 40
              ? redirect.targetPath.slice(0, 40) + "…"
              : redirect.targetPath}
          </Text>
        </Tooltip>
      </IndexTable.Cell>
      <IndexTable.Cell>
        <Badge tone={redirect.redirectType === "PERMANENT" ? "success" : "attention"}>
          {redirect.redirectType === "PERMANENT" ? "301" : "302"}
        </Badge>
      </IndexTable.Cell>
      <IndexTable.Cell>
        <Badge tone={CREATED_BY_TONES[redirect.createdBy] ?? "info"}>
          {CREATED_BY_LABELS[redirect.createdBy] ?? redirect.createdBy}
        </Badge>
      </IndexTable.Cell>
      <IndexTable.Cell>
        <Text as="span" variant="bodyMd" alignment="end">
          {redirect.hitCount.toLocaleString()}
        </Text>
      </IndexTable.Cell>
      <IndexTable.Cell>
        <InlineStack gap="200" blockAlign="center">
          <Badge tone={redirect.isActive ? "success" : undefined}>
            {redirect.isActive ? "Active" : "Inactive"}
          </Badge>
          {chainedPathsSet.has(redirect.sourcePath) && (
            <Badge tone="warning">Chain</Badge>
          )}
        </InlineStack>
      </IndexTable.Cell>
      <IndexTable.Cell>
        <Text as="span" variant="bodySm" tone="subdued">
          {new Date(redirect.createdAt).toLocaleDateString()}
        </Text>
      </IndexTable.Cell>
    </IndexTable.Row>
  ));

  return (
    <Page
      title={`Redirects (${total.toLocaleString()})`}
      primaryAction={{
        content: "Create redirect",
        onAction: () => navigate("/app/redirects/new"),
      }}
      secondaryActions={[
        { content: "Import CSV", onAction: () => navigate("/app/import") },
        { content: "Export", url: "/api/export", target: "_blank" },
      ]}
    >
      <BlockStack gap="400">
        {chainCount > 0 && (
          <Banner
            title={`${chainCount} redirect chain${chainCount !== 1 ? "s" : ""} detected`}
            tone="warning"
          >
            Rows marked <Badge tone="warning">Chain</Badge> are part of a
            redirect chain (A→B→C). Edit them to point directly to the final
            destination to improve SEO and page load speed.
          </Banner>
        )}

        <Card padding="0">
          <Filters
            queryValue={searchParams.get("search") ?? ""}
            queryPlaceholder="Search by source or target path"
            filters={filters}
            appliedFilters={appliedFilters}
            onQueryChange={handleSearch}
            onQueryClear={() => handleSearch("")}
            onClearAll={handleClearAll}
          />
          {redirects.length === 0 ? (
            <EmptyState
              heading="No redirects yet"
              action={{ content: "Create redirect", onAction: () => navigate("/app/redirects/new") }}
              secondaryAction={{ content: "Import CSV", onAction: () => navigate("/app/import") }}
              image="https://cdn.shopify.com/s/files/1/0262/4071/2726/files/emptystate-files.png"
            >
              <p>Create your first redirect to start protecting your SEO.</p>
            </EmptyState>
          ) : (
            <IndexTable
              resourceName={resourceName}
              itemCount={redirects.length}
              selectedItemsCount={
                allResourcesSelected ? "All" : selectedResources.length
              }
              onSelectionChange={handleSelectionChange}
              promotedBulkActions={promotedBulkActions}
              loading={isLoading}
              headings={[
                { title: "Source path" },
                { title: "Target path" },
                { title: "Type" },
                { title: "Created by" },
                { title: "Hits", alignment: "end" },
                { title: "Status" },
                { title: "Created" },
              ]}
            >
              {rowMarkup}
            </IndexTable>
          )}
        </Card>

        {totalPages > 1 && (
          <InlineStack align="center">
            <Pagination
              hasPrevious={page > 1}
              onPrevious={() => {
                const p = new URLSearchParams(searchParams);
                p.set("page", String(page - 1));
                setSearchParams(p);
              }}
              hasNext={page < totalPages}
              onNext={() => {
                const p = new URLSearchParams(searchParams);
                p.set("page", String(page + 1));
                setSearchParams(p);
              }}
              label={`Page ${page} of ${totalPages}`}
            />
          </InlineStack>
        )}
      </BlockStack>

      <Modal
        open={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        title={`Delete ${selectedResources.length} redirect${selectedResources.length > 1 ? "s" : ""}?`}
        primaryAction={{ content: "Delete", destructive: true, onAction: handleDelete }}
        secondaryActions={[{ content: "Cancel", onAction: () => setDeleteModalOpen(false) }]}
      >
        <Modal.Section>
          <Text as="p">
            This will permanently delete the selected redirect{selectedResources.length > 1 ? "s" : ""} from both this app and Shopify. This cannot be undone.
          </Text>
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
            ? `${error.status} — ${error.statusText || "Error loading redirects"}`
            : error instanceof Error
            ? error.message
            : "An unexpected error occurred."}
        </Text>
      </Banner>
    </Page>
  );
}
