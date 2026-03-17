import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import { useLoaderData, useNavigate, useSubmit, useNavigation, useActionData } from "@remix-run/react";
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
  RangeSlider,
  Checkbox,
  InlineStack,
  CalloutCard,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";
import { matchRule } from "../lib/rules.server";
import { logActivity } from "../lib/store.server";
import { useState } from "react";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });
  return json({ plan: store?.plan ?? "FREE" });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  console.log("[rules.new action] POST received");
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = formData.get("intent") as string;
  console.log("[rules.new action] intent:", intent);

  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });
  if (!store) {
    console.log("[rules.new action] store not found");
    return json({ error: "Store not found" }, { status: 404 });
  }

  if (intent === "test") {
    const sourcePattern = formData.get("sourcePattern") as string;
    const targetPattern = formData.get("targetPattern") as string;
    const matchType = formData.get("matchType") as string;
    const testPath = formData.get("testPath") as string;

    const result = matchRule(testPath, { matchType, sourcePattern, targetPattern });
    return json({ testResult: result });
  }

  if (intent === "create") {
    const name = (formData.get("name") as string)?.trim();
    const description = (formData.get("description") as string)?.trim();
    const sourcePattern = (formData.get("sourcePattern") as string)?.trim();
    const targetPattern = (formData.get("targetPattern") as string)?.trim();
    const matchType = formData.get("matchType") as string;
    const priority = parseInt(formData.get("priority") as string, 10) || 0;
    const isActive = formData.get("isActive") === "true";

    const errors: Record<string, string> = {};
    if (!name) errors.name = "Name is required";
    if (!sourcePattern) errors.sourcePattern = "Source pattern is required";
    if (!targetPattern) errors.targetPattern = "Target pattern is required";

    // Plan check for regex
    if (matchType === "REGEX" && store.plan !== "BUSINESS") {
      errors.matchType = "Regex patterns require the Business plan";
    }

    // Free plan rule limit
    if (store.plan === "FREE") {
      const count = await db.redirectRule.count({ where: { storeId: store.id } });
      if (count >= 3) {
        errors.plan = "Free plan allows up to 3 rules. Upgrade to Pro for unlimited rules.";
      }
    }

    if (Object.keys(errors).length > 0) {
      return json({ errors, testResult: null });
    }

    await db.redirectRule.create({
      data: {
        storeId: store.id,
        name,
        description: description || null,
        sourcePattern,
        targetPattern,
        matchType,
        priority,
        isActive,
      },
    });

    await logActivity(store.id, "rule_created", { name, matchType, sourcePattern });
    return redirect("/app/rules");
  }

  return json({ error: "Unknown intent" }, { status: 400 });
};

const MATCH_TYPE_EXAMPLES: Record<string, { source: string; target: string; description: string }> = {
  WILDCARD: {
    source: "/products/*.html",
    target: "/products/:match",
    description: "The * captures any text. Use :match to insert it in the target.",
  },
  PREFIX: {
    source: "/old-blog/",
    target: "/blog/",
    description: "Any URL starting with the source prefix gets rewritten to target + remainder.",
  },
  EXACT: {
    source: "/old-page",
    target: "/new-page",
    description: "Only matches the exact path specified.",
  },
  REGEX: {
    source: "/product/([0-9]+)",
    target: "/products/$1",
    description: "Use capture groups ($1, $2...) in the target. Business plan only.",
  },
};

export default function NewRule() {
  const { plan } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const actionData = useActionData<typeof action>();
  const submit = useSubmit();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === "submitting";

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [sourcePattern, setSourcePattern] = useState("");
  const [targetPattern, setTargetPattern] = useState("");
  const [matchType, setMatchType] = useState("WILDCARD");
  const [priority, setPriority] = useState(0);
  const [isActive, setIsActive] = useState(true);
  const [testPath, setTestPath] = useState("");

  const errors = (actionData as any)?.errors ?? {};
  const testResult = (actionData as any)?.testResult;

  const matchTypeOptions = [
    { label: "Wildcard (e.g. /products/*.html)", value: "WILDCARD" },
    { label: "Prefix (e.g. /old-blog/)", value: "PREFIX" },
    { label: "Exact match", value: "EXACT" },
    { label: "Regex (Business plan only)", value: "REGEX", disabled: plan !== "BUSINESS" },
  ];

  const example = MATCH_TYPE_EXAMPLES[matchType];

  const handleCreate = () => {
    const formData = new FormData();
    formData.append("intent", "create");
    formData.append("name", name);
    formData.append("description", description);
    formData.append("sourcePattern", sourcePattern);
    formData.append("targetPattern", targetPattern);
    formData.append("matchType", matchType);
    formData.append("priority", priority.toString());
    formData.append("isActive", isActive.toString());
    submit(formData, { method: "POST" });
  };

  const handleTest = () => {
    const formData = new FormData();
    formData.append("intent", "test");
    formData.append("sourcePattern", sourcePattern);
    formData.append("targetPattern", targetPattern);
    formData.append("matchType", matchType);
    formData.append("testPath", testPath);
    submit(formData, { method: "POST" });
  };

  return (
    <Page
      title="Create Redirect Rule"
      backAction={{ content: "Rules", url: "/app/rules" }}
      primaryAction={{
        content: "Create rule",
        onAction: handleCreate,
        loading: isSubmitting && navigation.formData?.get("intent") === "create",
      }}
    >
      <Layout>
        <Layout.Section>
          <BlockStack gap="400">
            {errors.plan && <Banner tone="warning" action={{ content: "Upgrade", onAction: () => navigate("/app/billing") }}>{errors.plan}</Banner>}

            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">Rule Details</Text>
                <FormLayout>
                  <TextField
                    label="Rule name"
                    value={name}
                    onChange={setName}
                    placeholder="WooCommerce Products Migration"
                    autoComplete="off"
                    error={errors.name}
                  />
                  <TextField
                    label="Description (optional)"
                    value={description}
                    onChange={setDescription}
                    placeholder="Redirects old WooCommerce product URLs to Shopify"
                    autoComplete="off"
                    multiline={2}
                  />
                </FormLayout>
              </BlockStack>
            </Card>

            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">Pattern Configuration</Text>
                <FormLayout>
                  <Select
                    label="Match type"
                    options={matchTypeOptions}
                    value={matchType}
                    onChange={setMatchType}
                    error={errors.matchType}
                  />

                  <Banner tone="info">
                    <Text as="p" variant="bodySm">
                      <strong>Example:</strong> {example.source} → {example.target}
                      <br />{example.description}
                    </Text>
                  </Banner>

                  <TextField
                    label="Source pattern"
                    value={sourcePattern}
                    onChange={setSourcePattern}
                    placeholder={example.source}
                    autoComplete="off"
                    error={errors.sourcePattern}
                    helpText="The URL pattern to match incoming 404 paths against"
                  />

                  <TextField
                    label="Target pattern"
                    value={targetPattern}
                    onChange={setTargetPattern}
                    placeholder={example.target}
                    autoComplete="off"
                    error={errors.targetPattern}
                    helpText="The destination URL pattern"
                  />

                  <RangeSlider
                    label={`Priority: ${priority}`}
                    value={priority}
                    min={0}
                    max={100}
                    step={5}
                    onChange={(v) => setPriority(v as number)}
                    output
                    helpText="Higher priority rules are checked first. Default is 0."
                  />

                  <Checkbox
                    label="Active (rule will be applied immediately)"
                    checked={isActive}
                    onChange={setIsActive}
                  />
                </FormLayout>
              </BlockStack>
            </Card>

            {/* Test Panel */}
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">Test This Rule</Text>
                <FormLayout>
                  <TextField
                    label="Test URL path"
                    value={testPath}
                    onChange={setTestPath}
                    placeholder="/products/old-product.html"
                    autoComplete="off"
                    connectedRight={
                      <Button
                        onClick={handleTest}
                        loading={isSubmitting && navigation.formData?.get("intent") === "test"}
                        disabled={!sourcePattern || !targetPattern || !testPath}
                      >
                        Test
                      </Button>
                    }
                  />
                </FormLayout>
                {testResult && (
                  <Banner tone={testResult.matched ? "success" : "critical"}>
                    {testResult.matched
                      ? `Match! → ${testResult.targetPath}`
                      : "No match — the test path does not match this rule."}
                  </Banner>
                )}
              </BlockStack>
            </Card>
          </BlockStack>
        </Layout.Section>

        <Layout.Section variant="oneThird">
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">Migration Templates</Text>
              <Text as="p" variant="bodySm" tone="subdued">
                Common patterns for platform migrations. Click to use.
              </Text>
              <BlockStack gap="200">
                {[
                  { label: "WooCommerce Products", source: "/product/*", target: "/products/:match" },
                  { label: "WooCommerce Categories", source: "/product-category/*", target: "/collections/:match" },
                  { label: "Magento .html removal", source: "*.html", target: ":match" },
                  { label: "Old /shop prefix", source: "/shop/*", target: "/products/:match" },
                ].map((t) => (
                  <Button
                    key={t.label}
                    variant="plain"
                    textAlign="left"
                    onClick={() => {
                      setSourcePattern(t.source);
                      setTargetPattern(t.target);
                      setMatchType("WILDCARD");
                      setName(t.label);
                    }}
                  >
                    {t.label}
                  </Button>
                ))}
              </BlockStack>
              <Text as="p" variant="bodySm" tone="subdued">
                Or use the <Button variant="plain" onClick={() => navigate("/app/migration")}>Migration Wizard</Button> for guided setup.
              </Text>
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
