import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import {
  useLoaderData,
  useSubmit,
  useNavigation,
  useActionData,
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
  InlineStack,
  Autocomplete,
  Icon,
} from "@shopify/polaris";
import { SearchIcon } from "@shopify/polaris-icons";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";
import {
  shopifyCreateRedirect,
  getAllStorePaths,
} from "../lib/shopify-api.server";
import { logActivity } from "../lib/store.server";
import { useState, useCallback } from "react";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);

  let availablePaths: string[] = [];
  try {
    availablePaths = await getAllStorePaths(admin);
  } catch (e) {
    console.error("Failed to fetch store paths:", e);
  }

  return json({ availablePaths });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  console.log("[redirects.new action] POST received");
  const { admin, session } = await authenticate.admin(request);
  const formData = await request.formData();

  const sourcePath = (formData.get("sourcePath") as string)?.trim();
  const targetPath = (formData.get("targetPath") as string)?.trim();
  const redirectType = (formData.get("redirectType") as string) || "PERMANENT";

  console.log("[redirects.new action] sourcePath:", sourcePath, "targetPath:", targetPath, "type:", redirectType);

  const errors: Record<string, string> = {};
  if (!sourcePath) errors.sourcePath = "Source path is required";
  else if (!sourcePath.startsWith("/"))
    errors.sourcePath = "Source path must start with /";
  if (!targetPath) errors.targetPath = "Target path is required";
  else if (!targetPath.startsWith("/") && !targetPath.startsWith("http"))
    errors.targetPath = "Target path must start with / or http";
  if (sourcePath && targetPath && sourcePath === targetPath)
    errors.targetPath = "Source and target paths cannot be the same (circular redirect)";

  if (Object.keys(errors).length > 0) {
    console.log("[redirects.new action] validation errors:", errors);
    return json({ errors, success: false, warnings: [] });
  }

  const store = await db.store.findUnique({
    where: { shopDomain: session.shop },
  });
  if (!store) {
    console.log("[redirects.new action] store not found for", session.shop);
    return json({ errors: {}, success: false, error: "Store not found", warnings: [] });
  }

  const existing = await db.redirect.findUnique({
    where: { storeId_sourcePath: { storeId: store.id, sourcePath } },
  });
  if (existing) {
    return json({
      errors: { sourcePath: "A redirect for this path already exists" },
      success: false,
      warnings: [],
    });
  }

  // Non-blocking conflict checks — warn but do not block creation
  const warnings: string[] = [];

  // Check if sourcePath is the targetPath of another redirect (would create a chain)
  const wouldCreateChain = await db.redirect.findFirst({
    where: { storeId: store.id, targetPath: sourcePath, isActive: true },
  });
  if (wouldCreateChain) {
    warnings.push(
      `"${sourcePath}" is already the target of "${wouldCreateChain.sourcePath}". This creates a redirect chain (A→B→C). Consider pointing "${wouldCreateChain.sourcePath}" directly to "${targetPath}" instead.`
    );
  }

  // Check if targetPath is an unresolved 404 (redirecting to another broken page)
  const targetIs404 = await db.error404.findFirst({
    where: { storeId: store.id, path: targetPath, status: "UNRESOLVED" },
  });
  if (targetIs404) {
    warnings.push(
      `The target "${targetPath}" is currently an unresolved 404 error. You may be redirecting visitors to a broken page.`
    );
  }

  let shopifyRedirectId: string | null = null;
  try {
    const shopifyRedirect = await shopifyCreateRedirect(
      admin,
      sourcePath,
      targetPath
    );
    shopifyRedirectId = shopifyRedirect.id;
    console.log("[redirects.new action] Shopify redirect created:", shopifyRedirectId);
  } catch (e: any) {
    if (e.message?.includes("taken")) {
      return json({
        errors: { sourcePath: "This path already has a redirect in Shopify" },
        success: false,
      });
    }
    console.error("[redirects.new action] Shopify create error:", e);
  }

  await db.redirect.create({
    data: {
      storeId: store.id,
      sourcePath,
      targetPath,
      redirectType,
      createdBy: "MANUAL",
      shopifyRedirectId,
      isActive: true,
    },
  });

  await logActivity(store.id, "redirect_created", {
    sourcePath,
    targetPath,
    redirectType,
  });

  console.log("[redirects.new action] redirect created");

  // If there are warnings, return them for display instead of redirecting immediately
  if (warnings.length > 0) {
    return json({ success: true, warnings, errors: {} });
  }

  return redirect(`/app/redirects`);
};

export default function NewRedirect() {
  const { availablePaths } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const submit = useSubmit();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === "submitting";

  const [sourcePath, setSourcePath] = useState("");
  const [targetPath, setTargetPath] = useState("");
  const [redirectType, setRedirectType] = useState("PERMANENT");

  const [targetInputValue, setTargetInputValue] = useState("");
  const [targetOptions, setTargetOptions] = useState(
    availablePaths.slice(0, 20).map((p) => ({ value: p, label: p }))
  );

  const updateTargetOptions = useCallback(
    (value: string) => {
      setTargetInputValue(value);
      setTargetPath(value);
      if (!value) {
        setTargetOptions(
          availablePaths.slice(0, 20).map((p) => ({ value: p, label: p }))
        );
        return;
      }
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
    setTargetOptions([]);
  }, []);

  const handleCreate = () => {
    console.log("[NewRedirect] handleCreate called", { sourcePath, targetPath, redirectType });
    const formData = new FormData();
    formData.append("sourcePath", sourcePath);
    formData.append("targetPath", targetPath);
    formData.append("redirectType", redirectType);
    submit(formData, { method: "POST" });
  };

  const typeOptions = [
    { label: "301 Permanent (recommended for SEO)", value: "PERMANENT" },
    { label: "302 Temporary", value: "TEMPORARY" },
  ];

  const textField = (
    <Autocomplete.TextField
      onChange={updateTargetOptions}
      label="Target path"
      value={targetInputValue}
      prefix={<Icon source={SearchIcon} tone="base" />}
      placeholder="/collections/all or /products/my-product"
      autoComplete="off"
      error={(actionData as any)?.errors?.targetPath}
    />
  );

  const actionErrors = (actionData as any)?.errors ?? {};

  return (
    <Page
      title="Create Redirect"
      backAction={{ content: "Redirects", url: "/app/redirects" }}
      primaryAction={{
        content: "Create redirect",
        onAction: handleCreate,
        loading: isSubmitting,
      }}
    >
      <Layout>
        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              {(actionData as any)?.success === true && (
                <Banner tone="success">
                  Redirect created. {" "}
                  <Button variant="plain" url="/app/redirects">View all redirects</Button>
                </Banner>
              )}
              {(actionData as any)?.success === false && !Object.keys(actionErrors).length && (
                <Banner tone="critical">Failed to create redirect. Please try again.</Banner>
              )}
              {(actionData as any)?.error && (
                <Banner tone="critical">{(actionData as any).error}</Banner>
              )}
              {((actionData as any)?.warnings as string[] | undefined)?.map((w, i) => (
                <Banner key={i} tone="warning">{w}</Banner>
              ))}
              <FormLayout>
                <TextField
                  label="Source path"
                  value={sourcePath}
                  onChange={setSourcePath}
                  placeholder="/old-product-url"
                  helpText="The broken URL path that should be redirected (must start with /)"
                  autoComplete="off"
                  error={actionErrors.sourcePath}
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
                  helpText="301 redirects pass SEO value to the new URL. Use 302 for temporary redirects only."
                />
              </FormLayout>
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section variant="oneThird">
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">Tips</Text>
              <BlockStack gap="200">
                <Text as="p" variant="bodySm">
                  <strong>301 Permanent:</strong> Tells search engines to permanently transfer SEO value to the new URL. Use for pages that have moved forever.
                </Text>
                <Text as="p" variant="bodySm">
                  <strong>302 Temporary:</strong> No SEO value transfer. Use for short-term promotions or A/B tests.
                </Text>
                <Text as="p" variant="bodySm">
                  <strong>Circular redirects:</strong> Avoid pointing a redirect back to itself or creating redirect chains longer than 3 hops.
                </Text>
              </BlockStack>
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
