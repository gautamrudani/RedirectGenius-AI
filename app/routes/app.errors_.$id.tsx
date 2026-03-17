import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import { useLoaderData, useSubmit, useNavigation, useActionData } from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  Text,
  BlockStack,
  Badge,
  Button,
  Banner,
  DescriptionList,
  TextField,
  Autocomplete,
  Icon,
  InlineStack,
  Spinner,
} from "@shopify/polaris";
import { SearchIcon } from "@shopify/polaris-icons";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";
import { shopifyCreateRedirect, getAllStorePaths } from "../lib/shopify-api.server";
import { getAiSuggestion } from "../lib/ai.server";
import { logActivity } from "../lib/store.server";
import { useState, useCallback } from "react";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const { id } = params;

  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });
  if (!store) throw new Response("Store not found", { status: 404 });

  const error404 = await db.error404.findFirst({
    where: { id, storeId: store.id },
    include: {
      redirects: {
        select: { id: true, targetPath: true, createdBy: true, createdAt: true },
      },
    },
  });
  if (!error404) throw new Response("404 error not found", { status: 404 });

  let availablePaths: string[] = [];
  try {
    availablePaths = await getAllStorePaths(admin);
  } catch (e) {
    console.error("Failed to fetch store paths:", e);
  }

  return json({
    error404: {
      ...error404,
      firstSeenAt: error404.firstSeenAt.toISOString(),
      lastSeenAt: error404.lastSeenAt.toISOString(),
      resolvedAt: error404.resolvedAt?.toISOString() ?? null,
      redirects: error404.redirects.map((r) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
      })),
    },
    availablePaths,
    store: {
      id: store.id,
      plan: store.plan,
      aiSuggestionsUsed: store.aiSuggestionsUsed,
    },
  });
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const { id } = params;
  const formData = await request.formData();
  const intent = formData.get("intent") as string;

  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });
  if (!store) return json({ error: "Store not found" }, { status: 404 });

  const error404 = await db.error404.findFirst({ where: { id, storeId: store.id } });
  if (!error404) return json({ error: "Not found" }, { status: 404 });

  if (intent === "fix") {
    const targetPath = (formData.get("targetPath") as string)?.trim();
    if (!targetPath) return json({ errors: { targetPath: "Target path is required" } });

    let shopifyRedirectId: string | null = null;
    try {
      const sr = await shopifyCreateRedirect(admin, error404.path, targetPath);
      shopifyRedirectId = sr.id;
    } catch (e) {
      console.error("Shopify error:", e);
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
        error404Id: id,
      },
      update: { targetPath, shopifyRedirectId },
    });

    await db.error404.update({
      where: { id },
      data: { status: "RESOLVED", resolvedAt: new Date(), resolvedBy: "MANUAL" },
    });

    await logActivity(store.id, "404_resolved", { path: error404.path, targetPath });
    return json({ success: true, message: "Redirect created successfully." });
  }

  if (intent === "ignore") {
    await db.error404.update({
      where: { id },
      data: { status: "IGNORED" },
    });
    await logActivity(store.id, "404_ignored", { path: error404.path });
    return redirect("/app/errors");
  }

  if (intent === "get_ai_suggestion") {
    let availablePaths: string[] = [];
    try {
      availablePaths = await getAllStorePaths(admin);
    } catch (e) {
      console.error("Failed to fetch paths:", e);
    }

    const suggestion = await getAiSuggestion(
      { id: store.id, plan: store.plan, aiSuggestionsUsed: store.aiSuggestionsUsed },
      error404.path,
      availablePaths
    );

    if (suggestion) {
      await db.error404.update({
        where: { id },
        data: {
          aiSuggestedTarget: suggestion.targetPath,
          aiConfidence: suggestion.confidence,
        },
      });
      return json({
        success: true,
        suggestion: {
          targetPath: suggestion.targetPath,
          confidence: suggestion.confidence,
          reasoning: suggestion.reasoning,
        },
      });
    }
    return json({ error: "Could not generate suggestion. Check your plan limits." });
  }

  if (intent === "delete") {
    await db.error404.delete({ where: { id } });
    return redirect("/app/errors");
  }

  return json({ error: "Unknown intent" }, { status: 400 });
};

const STATUS_TONES: Record<string, "critical" | "success" | undefined | "info"> = {
  UNRESOLVED: "critical",
  RESOLVED: "success",
  IGNORED: undefined,
  AUTO_RESOLVED: "info",
};

export default function Error404Detail() {
  const { error404, availablePaths, store } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const submit = useSubmit();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === "submitting";

  const [targetPath, setTargetPath] = useState(
    (actionData as any)?.suggestion?.targetPath ?? error404.aiSuggestedTarget ?? ""
  );
  const [targetInput, setTargetInput] = useState(
    (actionData as any)?.suggestion?.targetPath ?? error404.aiSuggestedTarget ?? ""
  );
  const [targetOptions, setTargetOptions] = useState(
    availablePaths.slice(0, 20).map((p) => ({ value: p, label: p }))
  );

  const updateOptions = useCallback(
    (value: string) => {
      setTargetInput(value);
      setTargetPath(value);
      const filtered = availablePaths
        .filter((p) => p.toLowerCase().includes(value.toLowerCase()))
        .slice(0, 20)
        .map((p) => ({ value: p, label: p }));
      setTargetOptions(filtered);
    },
    [availablePaths]
  );

  const suggestion = (actionData as any)?.suggestion ?? {
    targetPath: error404.aiSuggestedTarget,
    confidence: error404.aiConfidence,
  };

  const handleFix = () => {
    const formData = new FormData();
    formData.append("intent", "fix");
    formData.append("targetPath", targetPath);
    submit(formData, { method: "POST" });
  };

  const handleGetAi = () => {
    const formData = new FormData();
    formData.append("intent", "get_ai_suggestion");
    submit(formData, { method: "POST" });
  };

  const handleIgnore = () => {
    const formData = new FormData();
    formData.append("intent", "ignore");
    submit(formData, { method: "POST" });
  };

  const textField = (
    <Autocomplete.TextField
      onChange={updateOptions}
      label="Redirect target path"
      value={targetInput}
      prefix={<Icon source={SearchIcon} tone="base" />}
      placeholder="/products/replacement-product"
      autoComplete="off"
      error={(actionData as any)?.errors?.targetPath}
    />
  );

  return (
    <Page
      title={error404.path}
      backAction={{ content: "404 Errors", url: "/app/errors" }}
      titleMetadata={
        <Badge tone={STATUS_TONES[error404.status]}>
          {error404.status.replace("_", " ")}
        </Badge>
      }
      primaryAction={
        error404.status === "UNRESOLVED" || error404.status === "AUTO_RESOLVED"
          ? { content: "Create redirect", onAction: handleFix, loading: isSubmitting && navigation.formData?.get("intent") === "fix" }
          : undefined
      }
      secondaryActions={
        error404.status === "UNRESOLVED"
          ? [{ content: "Ignore this error", onAction: handleIgnore }]
          : []
      }
    >
      <Layout>
        <Layout.Section>
          <BlockStack gap="400">
            {(actionData as any)?.success && (actionData as any)?.message && (
              <Banner tone="success">{(actionData as any).message}</Banner>
            )}
            {(actionData as any)?.error && (
              <Banner tone="critical">{(actionData as any).error}</Banner>
            )}

            {/* AI Suggestion */}
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">AI Smart Suggestion</Text>
                {suggestion?.targetPath ? (
                  <Banner tone="info">
                    <BlockStack gap="200">
                      <Text as="p">
                        <strong>Suggested target:</strong> {suggestion.targetPath}
                      </Text>
                      <Text as="p">
                        <strong>Confidence:</strong> {Math.round((suggestion.confidence ?? 0) * 100)}%
                      </Text>
                      {suggestion.reasoning && (
                        <Text as="p" tone="subdued">{suggestion.reasoning}</Text>
                      )}
                    </BlockStack>
                  </Banner>
                ) : (
                  <InlineStack gap="300" blockAlign="center">
                    <Text as="p" tone="subdued">No AI suggestion yet.</Text>
                    <Button
                      onClick={handleGetAi}
                      loading={isSubmitting && navigation.formData?.get("intent") === "get_ai_suggestion"}
                      disabled={store.plan === "FREE" && store.aiSuggestionsUsed >= 10}
                    >
                      Get AI Suggestion
                    </Button>
                  </InlineStack>
                )}
              </BlockStack>
            </Card>

            {/* Fix form */}
            {(error404.status === "UNRESOLVED" || error404.status === "IGNORED") && (
              <Card>
                <BlockStack gap="400">
                  <Text as="h2" variant="headingMd">Create Redirect</Text>
                  <Autocomplete
                    options={targetOptions}
                    selected={targetPath ? [targetPath] : []}
                    onSelect={(selected) => {
                      setTargetPath(selected[0]);
                      setTargetInput(selected[0]);
                    }}
                    textField={textField}
                  />
                  <InlineStack gap="300">
                    <Button
                      variant="primary"
                      onClick={handleFix}
                      loading={isSubmitting && navigation.formData?.get("intent") === "fix"}
                      disabled={!targetPath}
                    >
                      Create 301 Redirect
                    </Button>
                    {suggestion?.targetPath && (
                      <Button
                        onClick={() => {
                          setTargetPath(suggestion.targetPath);
                          setTargetInput(suggestion.targetPath);
                        }}
                        variant="plain"
                      >
                        Use AI suggestion
                      </Button>
                    )}
                  </InlineStack>
                </BlockStack>
              </Card>
            )}

            {/* Existing redirects */}
            {error404.redirects.length > 0 && (
              <Card>
                <BlockStack gap="300">
                  <Text as="h2" variant="headingMd">Created Redirects</Text>
                  {error404.redirects.map((r) => (
                    <InlineStack key={r.id} align="space-between">
                      <Text as="span">{r.targetPath}</Text>
                      <Text as="span" tone="subdued">{r.createdBy} · {new Date(r.createdAt).toLocaleDateString()}</Text>
                    </InlineStack>
                  ))}
                </BlockStack>
              </Card>
            )}
          </BlockStack>
        </Layout.Section>

        <Layout.Section variant="oneThird">
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">Details</Text>
              <DescriptionList
                items={[
                  { term: "Path", description: error404.path },
                  { term: "Group", description: error404.group ?? "other" },
                  { term: "Hit count", description: error404.hitCount.toLocaleString() },
                  { term: "First seen", description: new Date(error404.firstSeenAt).toLocaleString() },
                  { term: "Last seen", description: new Date(error404.lastSeenAt).toLocaleString() },
                  ...(error404.resolvedAt ? [{ term: "Resolved at", description: new Date(error404.resolvedAt).toLocaleString() }] : []),
                  ...(error404.resolvedBy ? [{ term: "Resolved by", description: error404.resolvedBy }] : []),
                ]}
              />
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
