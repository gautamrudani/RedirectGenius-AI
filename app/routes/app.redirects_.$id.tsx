import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import {
  useLoaderData,
  useNavigation,
  useActionData,
  useSubmit,
} from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  Text,
  BlockStack,
  FormLayout,
  TextField,
  Select,
  Button,
  Banner,
  Badge,
  InlineStack,
  Autocomplete,
  Icon,
  Modal,
  DescriptionList,
} from "@shopify/polaris";
import { SearchIcon } from "@shopify/polaris-icons";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";
import {
  shopifyDeleteRedirect,
  getAllStorePaths,
} from "../lib/shopify-api.server";
import { logActivity } from "../lib/store.server";
import { useState, useCallback } from "react";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const { id } = params;

  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });
  if (!store) throw new Response("Store not found", { status: 404 });

  const redirectRecord = await db.redirect.findFirst({
    where: { id, storeId: store.id },
    include: { error404: { select: { path: true, status: true } } },
  });
  if (!redirectRecord) throw new Response("Redirect not found", { status: 404 });

  let availablePaths: string[] = [];
  try {
    availablePaths = await getAllStorePaths(admin);
  } catch (e) {
    console.error("Failed to fetch store paths:", e);
  }

  return json({
    redirect: {
      ...redirectRecord,
      createdAt: redirectRecord.createdAt.toISOString(),
      updatedAt: redirectRecord.updatedAt.toISOString(),
      lastHitAt: redirectRecord.lastHitAt?.toISOString() ?? null,
    },
    availablePaths,
  });
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const { id } = params;
  const formData = await request.formData();
  const intent = formData.get("intent") as string;

  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });
  if (!store) return json({ error: "Store not found" }, { status: 404 });

  const existing = await db.redirect.findFirst({ where: { id, storeId: store.id } });
  if (!existing) return json({ error: "Not found" }, { status: 404 });

  if (intent === "update") {
    const targetPath = (formData.get("targetPath") as string)?.trim();
    const redirectType = formData.get("redirectType") as string;
    const isActive = formData.get("isActive") === "true";

    if (!targetPath) return json({ errors: { targetPath: "Target path is required" }, warnings: [] });

    // Update Shopify redirect (delete old + create new if path changed)
    let shopifyRedirectId = existing.shopifyRedirectId;
    try {
      if (existing.shopifyRedirectId) {
        await shopifyDeleteRedirect(admin, existing.shopifyRedirectId);
      }
      const { shopifyCreateRedirect } = await import("../lib/shopify-api.server");
      const newShopifyRedirect = await shopifyCreateRedirect(
        admin,
        existing.sourcePath,
        targetPath
      );
      shopifyRedirectId = newShopifyRedirect.id;
    } catch (e) {
      console.error("Shopify update error:", e);
    }

    await db.redirect.update({
      where: { id },
      data: { targetPath, redirectType, isActive, shopifyRedirectId },
    });

    await logActivity(store.id, "redirect_updated", {
      sourcePath: existing.sourcePath,
      targetPath,
    });

    // Non-blocking conflict checks
    const warnings: string[] = [];

    const wouldCreateChain = await db.redirect.findFirst({
      where: {
        storeId: store.id,
        targetPath: existing.sourcePath,
        isActive: true,
        NOT: { id },
      },
    });
    if (wouldCreateChain) {
      warnings.push(
        `"${existing.sourcePath}" is the target of "${wouldCreateChain.sourcePath}". This creates a redirect chain. Consider updating "${wouldCreateChain.sourcePath}" to point directly to "${targetPath}".`
      );
    }

    const targetIs404 = await db.error404.findFirst({
      where: { storeId: store.id, path: targetPath, status: "UNRESOLVED" },
    });
    if (targetIs404) {
      warnings.push(
        `The target "${targetPath}" is currently an unresolved 404 error. You may be redirecting visitors to a broken page.`
      );
    }

    return json({ success: true, warnings });
  }

  if (intent === "delete") {
    if (existing.shopifyRedirectId) {
      try {
        await shopifyDeleteRedirect(admin, existing.shopifyRedirectId);
      } catch (e) {
        console.error("Shopify delete error:", e);
      }
    }
    await db.redirect.delete({ where: { id } });
    await logActivity(store.id, "redirect_deleted", { sourcePath: existing.sourcePath });
    return redirect("/app/redirects");
  }

  return json({ error: "Unknown intent" }, { status: 400 });
};

export default function EditRedirect() {
  const { redirect: rec, availablePaths } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const submit = useSubmit();
  const isSubmitting = navigation.state === "submitting";

  const [targetPath, setTargetPath] = useState(rec.targetPath);
  const [targetInputValue, setTargetInputValue] = useState(rec.targetPath);
  const [targetOptions, setTargetOptions] = useState(
    availablePaths.slice(0, 20).map((p) => ({ value: p, label: p }))
  );
  const [redirectType, setRedirectType] = useState(rec.redirectType);
  const [isActive, setIsActive] = useState(rec.isActive);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  const updateTargetOptions = useCallback(
    (value: string) => {
      setTargetInputValue(value);
      setTargetPath(value);
      const filtered = availablePaths
        .filter((p) => p.toLowerCase().includes(value.toLowerCase()))
        .slice(0, 20)
        .map((p) => ({ value: p, label: p }));
      setTargetOptions(filtered);
    },
    [availablePaths]
  );

  const handleTargetSelect = useCallback((selected: string[]) => {
    setTargetPath(selected[0]);
    setTargetInputValue(selected[0]);
  }, []);

  const handleSave = () => {
    const formData = new FormData();
    formData.append("intent", "update");
    formData.append("targetPath", targetPath);
    formData.append("redirectType", redirectType);
    formData.append("isActive", isActive.toString());
    submit(formData, { method: "POST" });
  };

  const handleDelete = () => {
    const formData = new FormData();
    formData.append("intent", "delete");
    submit(formData, { method: "POST" });
  };

  const textField = (
    <Autocomplete.TextField
      onChange={updateTargetOptions}
      label="Target path"
      value={targetInputValue}
      prefix={<Icon source={SearchIcon} tone="base" />}
      autoComplete="off"
      error={(actionData as any)?.errors?.targetPath}
    />
  );

  const typeOptions = [
    { label: "301 Permanent", value: "PERMANENT" },
    { label: "302 Temporary", value: "TEMPORARY" },
  ];

  const CREATED_BY_LABELS: Record<string, string> = {
    MANUAL: "Manual",
    AI: "AI",
    RULE: "Rule",
    BULK_IMPORT: "Bulk Import",
    PROACTIVE: "Proactive",
    WEBHOOK: "Webhook",
  };

  return (
    <Page
      title="Edit Redirect"
      backAction={{ content: "Redirects", url: "/app/redirects" }}
      primaryAction={{
        content: "Save changes",
        onAction: handleSave,
        loading: isSubmitting,
      }}
      secondaryActions={[
        {
          content: isActive ? "Deactivate" : "Activate",
          onAction: () => {
            setIsActive(!isActive);
            setTimeout(handleSave, 0);
          },
        },
        {
          content: "Delete redirect",
          destructive: true,
          onAction: () => setDeleteModalOpen(true),
        },
      ]}
    >
      <Layout>
        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              {(actionData as any)?.success && (
                <Banner tone="success">Redirect updated successfully.</Banner>
              )}
              {((actionData as any)?.warnings as string[] | undefined)?.map((w, i) => (
                <Banner key={i} tone="warning">{w}</Banner>
              ))}

              <FormLayout>
                <TextField
                  label="Source path"
                  value={rec.sourcePath}
                  disabled
                  autoComplete="off"
                  helpText="Source path cannot be changed. Delete and recreate if needed."
                />

                <Autocomplete
                  options={targetOptions}
                  selected={targetPath ? [targetPath] : []}
                  onSelect={handleTargetSelect}
                  textField={textField}
                />

                <Select
                  label="Redirect type"
                  options={typeOptions}
                  value={redirectType}
                  onChange={setRedirectType}
                />
              </FormLayout>
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section variant="oneThird">
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">Details</Text>
              <DescriptionList
                items={[
                  { term: "Status", description: <Badge tone={rec.isActive ? "success" : undefined}>{rec.isActive ? "Active" : "Inactive"}</Badge> },
                  { term: "Created by", description: CREATED_BY_LABELS[rec.createdBy] ?? rec.createdBy },
                  { term: "Hit count", description: rec.hitCount.toLocaleString() },
                  { term: "Last hit", description: rec.lastHitAt ? new Date(rec.lastHitAt).toLocaleString() : "Never" },
                  { term: "Created", description: new Date(rec.createdAt).toLocaleString() },
                  ...(rec.shopifyRedirectId ? [{ term: "Shopify ID", description: rec.shopifyRedirectId }] : []),
                ]}
              />
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>

      <Modal
        open={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        title="Delete this redirect?"
        primaryAction={{ content: "Delete", destructive: true, onAction: handleDelete }}
        secondaryActions={[{ content: "Cancel", onAction: () => setDeleteModalOpen(false) }]}
      >
        <Modal.Section>
          <Text as="p">
            This will permanently delete <strong>{rec.sourcePath}</strong> from both this app and Shopify.
          </Text>
        </Modal.Section>
      </Modal>
    </Page>
  );
}
