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
  Modal,
  TextField,
  Autocomplete,
  Icon,
  Banner,
  useIndexResourceState,
} from "@shopify/polaris";
import { SearchIcon } from "@shopify/polaris-icons";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";
import {
  shopifyCreateRedirect,
  getAllStorePaths,
} from "../lib/shopify-api.server";
import { logActivity } from "../lib/store.server";
import { getAiSuggestion } from "../lib/ai.server";
import { useState, useCallback } from "react";

const PAGE_SIZE = 50;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const url = new URL(request.url);

  const page = parseInt(url.searchParams.get("page") ?? "1", 10);
  const search = url.searchParams.get("search") ?? "";
  const statusFilter = url.searchParams.get("status") ?? "";
  const groupFilter = url.searchParams.get("group") ?? "";
  const minHits = parseInt(url.searchParams.get("minHits") ?? "0", 10);

  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });
  if (!store) return json({ errors404: [], total: 0, page: 1, availablePaths: [], store: null });

  const where: any = { storeId: store.id };
  if (search) where.path = { contains: search };
  if (statusFilter) where.status = statusFilter;
  if (groupFilter) where.group = groupFilter;
  if (minHits > 0) where.hitCount = { gte: minHits };

  const [errors404, total] = await Promise.all([
    db.error404.findMany({
      where,
      orderBy: { hitCount: "desc" },
      take: PAGE_SIZE,
      skip: (page - 1) * PAGE_SIZE,
    }),
    db.error404.count({ where }),
  ]);

  let availablePaths: string[] = [];
  try {
    availablePaths = await getAllStorePaths(admin);
  } catch (e) {
    console.error("Failed to fetch store paths:", e);
  }

  return json({
    errors404: errors404.map((e) => ({
      ...e,
      firstSeenAt: e.firstSeenAt.toISOString(),
      lastSeenAt: e.lastSeenAt.toISOString(),
      resolvedAt: e.resolvedAt?.toISOString() ?? null,
    })),
    total,
    page,
    availablePaths,
    store: {
      id: store.id,
      plan: store.plan,
      aiSuggestionsUsed: store.aiSuggestionsUsed,
      aiAutoFixEnabled: store.aiAutoFixEnabled,
    },
  });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = formData.get("intent") as string;

  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });
  if (!store) return json({ error: "Store not found" }, { status: 404 });

  if (intent === "fix") {
    const error404Id = formData.get("error404Id") as string;
    const targetPath = (formData.get("targetPath") as string)?.trim();

    if (!targetPath) return json({ error: "Target path is required" });

    const error404 = await db.error404.findFirst({
      where: { id: error404Id, storeId: store.id },
    });
    if (!error404) return json({ error: "404 not found" }, { status: 404 });

    // Create redirect
    let shopifyRedirectId: string | null = null;
    try {
      const shopifyRedirect = await shopifyCreateRedirect(
        admin,
        error404.path,
        targetPath
      );
      shopifyRedirectId = shopifyRedirect.id;
    } catch (e) {
      console.error("Shopify create error:", e);
    }

    await db.redirect.upsert({
      where: { storeId_sourcePath: { storeId: store.id, sourcePath: error404.path } },
      create: {
        storeId: store.id,
        sourcePath: error404.path,
        targetPath,
        redirectType: "PERMANENT",
        createdBy: "MANUAL",
        shopifyRedirectId,
        error404Id,
      },
      update: { targetPath, shopifyRedirectId },
    });

    await db.error404.update({
      where: { id: error404Id },
      data: { status: "RESOLVED", resolvedAt: new Date(), resolvedBy: "MANUAL" },
    });

    await logActivity(store.id, "404_resolved", { path: error404.path, targetPath });
    return json({ success: true });
  }

  if (intent === "ignore") {
    const ids = formData.getAll("ids") as string[];
    await db.error404.updateMany({
      where: { id: { in: ids }, storeId: store.id },
      data: { status: "IGNORED" },
    });
    await logActivity(store.id, "404_ignored", { count: ids.length });
    return json({ success: true });
  }

  if (intent === "ai_fix_bulk") {
    const ids = formData.getAll("ids") as string[];
    let availablePaths: string[] = [];
    try {
      availablePaths = await getAllStorePaths(admin);
    } catch (e) {
      console.error("Failed to fetch paths:", e);
    }

    const errors = await db.error404.findMany({
      where: { id: { in: ids }, storeId: store.id },
    });

    let fixed = 0;
    for (const err of errors) {
      try {
        const suggestion = await getAiSuggestion(
          { id: store.id, plan: store.plan, aiSuggestionsUsed: store.aiSuggestionsUsed },
          err.path,
          availablePaths
        );
        if (suggestion && suggestion.confidence >= 0.5) {
          let shopifyRedirectId: string | null = null;
          try {
            const sr = await shopifyCreateRedirect(admin, err.path, suggestion.targetPath);
            shopifyRedirectId = sr.id;
          } catch (e) {
            console.error("Shopify error:", e);
          }
          await db.redirect.upsert({
            where: { storeId_sourcePath: { storeId: store.id, sourcePath: err.path } },
            create: {
              storeId: store.id,
              sourcePath: err.path,
              targetPath: suggestion.targetPath,
              redirectType: "PERMANENT",
              createdBy: "AI",
              shopifyRedirectId,
              error404Id: err.id,
            },
            update: { targetPath: suggestion.targetPath, shopifyRedirectId },
          });
          await db.error404.update({
            where: { id: err.id },
            data: { status: "AUTO_RESOLVED", resolvedAt: new Date(), resolvedBy: "AI" },
          });
          fixed++;
        }
      } catch (e) {
        console.error("AI fix error:", e);
      }
    }
    return json({ success: true, fixed });
  }

  if (intent === "delete") {
    const ids = formData.getAll("ids") as string[];
    await db.error404.deleteMany({ where: { id: { in: ids }, storeId: store.id } });
    return json({ success: true });
  }

  return json({ error: "Unknown intent" }, { status: 400 });
};

const STATUS_TONES: Record<string, "critical" | "success" | undefined | "info"> = {
  UNRESOLVED: "critical",
  RESOLVED: "success",
  IGNORED: undefined,
  AUTO_RESOLVED: "info",
};

export default function Errors404() {
  const loaderData = useLoaderData<typeof loader>();
  const errors404 = ((loaderData as any).errors404 ?? []) as any[];
  const total = loaderData.total;
  const page = loaderData.page;
  const availablePaths = ((loaderData as any).availablePaths ?? []) as string[];
  const store = (loaderData as any).store as { id: string; plan: string; aiSuggestionsUsed: number; aiAutoFixEnabled: boolean } | null;
  const navigate = useNavigate();
  const submit = useSubmit();
  const navigation = useNavigation();
  const [searchParams, setSearchParams] = useSearchParams();
  const isLoading = navigation.state === "loading";

  const [fixModalOpen, setFixModalOpen] = useState(false);
  const [fixingError, setFixingError] = useState<any | null>(null);
  const [fixTarget, setFixTarget] = useState("");
  const [fixTargetInput, setFixTargetInput] = useState("");
  const [fixTargetOptions, setFixTargetOptions] = useState(
    availablePaths.slice(0, 20).map((p) => ({ value: p, label: p }))
  );

  const resourceName = { singular: "404 error", plural: "404 errors" };
  const { selectedResources, allResourcesSelected, handleSelectionChange, clearSelection } =
    useIndexResourceState(errors404 as { [key: string]: unknown }[]);

  const openFixModal = (error: (typeof errors404)[0]) => {
    setFixingError(error);
    const suggested = error.aiSuggestedTarget ?? "";
    setFixTarget(suggested);
    setFixTargetInput(suggested);
    setFixModalOpen(true);
  };

  const updateFixOptions = useCallback(
    (value: string) => {
      setFixTargetInput(value);
      setFixTarget(value);
      const filtered = availablePaths
        .filter((p) => p.toLowerCase().includes(value.toLowerCase()))
        .slice(0, 20)
        .map((p) => ({ value: p, label: p }));
      setFixTargetOptions(filtered);
    },
    [availablePaths]
  );

  const handleFix = () => {
    if (!fixingError || !fixTarget) return;
    const formData = new FormData();
    formData.append("intent", "fix");
    formData.append("error404Id", fixingError.id);
    formData.append("targetPath", fixTarget);
    submit(formData, { method: "POST" });
    setFixModalOpen(false);
    clearSelection();
  };

  const handleIgnore = (ids: string[]) => {
    const formData = new FormData();
    formData.append("intent", "ignore");
    ids.forEach((id) => formData.append("ids", id));
    submit(formData, { method: "POST" });
    clearSelection();
  };

  const handleBulkAiFix = () => {
    const formData = new FormData();
    formData.append("intent", "ai_fix_bulk");
    selectedResources.forEach((id) => formData.append("ids", id));
    submit(formData, { method: "POST" });
    clearSelection();
  };

  const handleSearch = (value: string) => {
    const p = new URLSearchParams(searchParams);
    if (value) p.set("search", value);
    else p.delete("search");
    p.set("page", "1");
    setSearchParams(p);
  };

  const handleFilterChange = (key: string, value: string[]) => {
    const p = new URLSearchParams(searchParams);
    if (value.length > 0) p.set(key, value[0]);
    else p.delete(key);
    p.set("page", "1");
    setSearchParams(p);
  };

  const promotedBulkActions = [
    { content: "Fix with AI", onAction: handleBulkAiFix },
    { content: "Ignore selected", onAction: () => handleIgnore(selectedResources) },
    {
      content: "Delete selected",
      onAction: () => {
        const formData = new FormData();
        formData.append("intent", "delete");
        selectedResources.forEach((id) => formData.append("ids", id));
        submit(formData, { method: "POST" });
        clearSelection();
      },
    },
  ];

  const filters = [
    {
      key: "status",
      label: "Status",
      filter: (
        <ChoiceList
          title="Status"
          titleHidden
          choices={[
            { label: "Unresolved", value: "UNRESOLVED" },
            { label: "Resolved", value: "RESOLVED" },
            { label: "Auto-resolved", value: "AUTO_RESOLVED" },
            { label: "Ignored", value: "IGNORED" },
          ]}
          selected={searchParams.get("status") ? [searchParams.get("status")!] : []}
          onChange={(v) => handleFilterChange("status", v)}
        />
      ),
      shortcut: true,
    },
    {
      key: "group",
      label: "Type",
      filter: (
        <ChoiceList
          title="Type"
          titleHidden
          choices={[
            { label: "Products", value: "products" },
            { label: "Collections", value: "collections" },
            { label: "Pages", value: "pages" },
            { label: "Other", value: "other" },
          ]}
          selected={searchParams.get("group") ? [searchParams.get("group")!] : []}
          onChange={(v) => handleFilterChange("group", v)}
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

  const rowMarkup = errors404.map((err, index) => (
    <IndexTable.Row
      id={err.id}
      key={err.id}
      selected={selectedResources.includes(err.id)}
      position={index}
    >
      <IndexTable.Cell>
        <Tooltip content={err.path}>
          <Text as="span" variant="bodyMd" fontWeight="semibold">
            {err.path.length > 45 ? err.path.slice(0, 45) + "…" : err.path}
          </Text>
        </Tooltip>
      </IndexTable.Cell>
      <IndexTable.Cell>
        <Text as="span" variant="bodyMd" alignment="end">{err.hitCount}</Text>
      </IndexTable.Cell>
      <IndexTable.Cell>
        <Text as="span" variant="bodySm" tone="subdued">
          {new Date(err.firstSeenAt).toLocaleDateString()}
        </Text>
      </IndexTable.Cell>
      <IndexTable.Cell>
        <Text as="span" variant="bodySm" tone="subdued">
          {new Date(err.lastSeenAt).toLocaleDateString()}
        </Text>
      </IndexTable.Cell>
      <IndexTable.Cell>
        <Badge tone={STATUS_TONES[err.status]}>
          {err.status.replace("_", " ")}
        </Badge>
      </IndexTable.Cell>
      <IndexTable.Cell>
        {err.aiSuggestedTarget ? (
          <Tooltip content={`Confidence: ${Math.round((err.aiConfidence ?? 0) * 100)}%`}>
            <Badge tone="info">
              {err.aiSuggestedTarget.length > 30
                ? err.aiSuggestedTarget.slice(0, 30) + "…"
                : err.aiSuggestedTarget}
            </Badge>
          </Tooltip>
        ) : (
          <Text as="span" variant="bodySm" tone="subdued">—</Text>
        )}
      </IndexTable.Cell>
      <IndexTable.Cell>
        {err.status === "UNRESOLVED" && (
          <Button size="slim" onClick={() => openFixModal(err)}>Fix</Button>
        )}
      </IndexTable.Cell>
    </IndexTable.Row>
  ));

  const fixTextField = (
    <Autocomplete.TextField
      onChange={updateFixOptions}
      label="Redirect target"
      value={fixTargetInput}
      prefix={<Icon source={SearchIcon} tone="base" />}
      placeholder="/products/replacement-product"
      autoComplete="off"
    />
  );

  return (
    <Page
      title={`404 Errors (${total.toLocaleString()})`}
      subtitle="Detect and fix broken URLs to protect your SEO"
    >
      <BlockStack gap="400">
        <Card padding="0">
          <Filters
            queryValue={searchParams.get("search") ?? ""}
            queryPlaceholder="Search by path"
            filters={filters}
            appliedFilters={appliedFilters}
            onQueryChange={handleSearch}
            onQueryClear={() => handleSearch("")}
            onClearAll={() => setSearchParams(new URLSearchParams())}
          />
          {errors404.length === 0 ? (
            <EmptyState
              heading="No 404 errors found"
              image="https://cdn.shopify.com/s/files/1/0262/4071/2726/files/emptystate-files.png"
            >
              <p>404 errors will appear here when customers visit broken links on your store.</p>
            </EmptyState>
          ) : (
            <IndexTable
              resourceName={resourceName}
              itemCount={errors404.length}
              selectedItemsCount={allResourcesSelected ? "All" : selectedResources.length}
              onSelectionChange={handleSelectionChange}
              promotedBulkActions={promotedBulkActions}
              loading={isLoading}
              headings={[
                { title: "Path" },
                { title: "Hits", alignment: "end" },
                { title: "First seen" },
                { title: "Last seen" },
                { title: "Status" },
                { title: "AI suggestion" },
                { title: "Action" },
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
        open={fixModalOpen}
        onClose={() => setFixModalOpen(false)}
        title={`Fix: ${fixingError?.path ?? ""}`}
        primaryAction={{
          content: "Create redirect",
          onAction: handleFix,
          disabled: !fixTarget,
        }}
        secondaryActions={[
          {
            content: "Ignore this error",
            onAction: () => {
              if (fixingError) handleIgnore([fixingError.id]);
              setFixModalOpen(false);
            },
          },
          { content: "Cancel", onAction: () => setFixModalOpen(false) },
        ]}
      >
        <Modal.Section>
          <BlockStack gap="400">
            {fixingError?.aiSuggestedTarget && (
              <Banner tone="info">
                <p>
                  AI suggests: <strong>{fixingError.aiSuggestedTarget}</strong>{" "}
                  (confidence: {Math.round((fixingError.aiConfidence ?? 0) * 100)}%)
                </p>
              </Banner>
            )}
            <Autocomplete
              options={fixTargetOptions}
              selected={fixTarget ? [fixTarget] : []}
              onSelect={(selected) => {
                setFixTarget(selected[0]);
                setFixTargetInput(selected[0]);
              }}
              textField={fixTextField}
            />
          </BlockStack>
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
            ? `${error.status} — ${error.statusText || "Error loading 404 errors"}`
            : error instanceof Error
            ? error.message
            : "An unexpected error occurred."}
        </Text>
      </Banner>
    </Page>
  );
}
