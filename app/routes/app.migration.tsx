import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import { useLoaderData, useNavigate, useSubmit, useNavigation, useActionData } from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  Text,
  BlockStack,
  Button,
  Banner,
  Badge,
  InlineStack,
  Divider,
  Box,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";
import { logActivity } from "../lib/store.server";

const MIGRATION_TEMPLATES = [
  {
    id: "woocommerce",
    platform: "WooCommerce",
    description: "Migrate from WooCommerce to Shopify",
    rules: [
      { name: "WC Products", sourcePattern: "/product/*", targetPattern: "/products/:match", matchType: "WILDCARD", priority: 10, description: "WooCommerce /product/ → Shopify /products/" },
      { name: "WC Categories", sourcePattern: "/product-category/*", targetPattern: "/collections/:match", matchType: "WILDCARD", priority: 10, description: "WooCommerce categories → Shopify collections" },
      { name: "WC Shop", sourcePattern: "/shop/", targetPattern: "/collections/all", matchType: "PREFIX", priority: 5, description: "WooCommerce shop page → all collections" },
    ],
  },
  {
    id: "magento",
    platform: "Magento",
    description: "Migrate from Magento to Shopify",
    rules: [
      { name: "Magento Products", sourcePattern: "/catalog/product/view/id/*", targetPattern: "/products/:match", matchType: "WILDCARD", priority: 10, description: "Magento product view URLs" },
      { name: "Magento .html removal", sourcePattern: "*.html", targetPattern: ":match", matchType: "WILDCARD", priority: 5, description: "Remove .html suffix from all URLs" },
      { name: "Magento Category", sourcePattern: "/catalog/category/view/*", targetPattern: "/collections/:match", matchType: "WILDCARD", priority: 10, description: "Magento category URLs" },
    ],
  },
  {
    id: "bigcommerce",
    platform: "BigCommerce",
    description: "Migrate from BigCommerce to Shopify",
    rules: [
      { name: "BC Products", sourcePattern: "/shop/*", targetPattern: "/products/:match", matchType: "WILDCARD", priority: 10, description: "BigCommerce /shop/ → Shopify /products/" },
      { name: "BC Categories", sourcePattern: "/categories/*", targetPattern: "/collections/:match", matchType: "WILDCARD", priority: 10, description: "BigCommerce categories → Shopify collections" },
    ],
  },
  {
    id: "shopware",
    platform: "Shopware",
    description: "Migrate from Shopware to Shopify",
    rules: [
      { name: "Shopware Products", sourcePattern: "/en/detail/*", targetPattern: "/products/:match", matchType: "WILDCARD", priority: 10, description: "Shopware product detail URLs" },
      { name: "Shopware Categories", sourcePattern: "/en/cat/*", targetPattern: "/collections/:match", matchType: "WILDCARD", priority: 10, description: "Shopware category URLs" },
      { name: "Shopware .html", sourcePattern: "*.html", targetPattern: ":match", matchType: "WILDCARD", priority: 5, description: "Remove .html suffix" },
    ],
  },
  {
    id: "custom",
    platform: "Custom",
    description: "Create your own migration rules",
    rules: [],
  },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });

  const existingRules = await db.redirectRule.findMany({
    where: { storeId: store?.id },
    select: { name: true },
  });

  return json({
    plan: store?.plan ?? "FREE",
    existingRuleNames: existingRules.map((r) => r.name),
  });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  const templateId = formData.get("templateId") as string;

  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });
  if (!store) return json({ error: "Store not found" }, { status: 404 });

  if (store.plan === "FREE") {
    const count = await db.redirectRule.count({ where: { storeId: store.id } });
    if (count >= 3) {
      return json({ error: "Free plan limit: upgrade to Pro for unlimited rules." });
    }
  }

  const template = MIGRATION_TEMPLATES.find((t) => t.id === templateId);
  if (!template || template.rules.length === 0) {
    if (templateId === "custom") {
      return redirect("/app/rules/new");
    }
    return json({ error: "Template not found" });
  }

  let created = 0;
  let skipped = 0;

  for (const rule of template.rules) {
    const existing = await db.redirectRule.findFirst({
      where: { storeId: store.id, name: rule.name },
    });
    if (existing) {
      skipped++;
      continue;
    }
    await db.redirectRule.create({
      data: {
        storeId: store.id,
        name: rule.name,
        description: rule.description,
        sourcePattern: rule.sourcePattern,
        targetPattern: rule.targetPattern,
        matchType: rule.matchType,
        priority: rule.priority,
        isActive: true,
      },
    });
    created++;
  }

  await logActivity(store.id, "migration_wizard_used", {
    platform: template.platform,
    created,
    skipped,
  });

  return json({
    success: true,
    message: `Created ${created} rule${created !== 1 ? "s" : ""} for ${template.platform} migration.${skipped > 0 ? ` ${skipped} already existed.` : ""}`,
  });
};

export default function Migration() {
  const { plan, existingRuleNames } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const actionData = useActionData<typeof action>();
  const submit = useSubmit();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === "submitting";
  const submittingTemplate = navigation.formData?.get("templateId") as string | null;

  const handleApply = (templateId: string) => {
    const formData = new FormData();
    formData.append("templateId", templateId);
    submit(formData, { method: "POST" });
  };

  return (
    <Page
      title="Migration Wizard"
      subtitle="One-click URL pattern templates for platform migrations"
      backAction={{ content: "Rules", url: "/app/rules" }}
    >
      <BlockStack gap="500">
        {plan === "FREE" && (
          <Banner tone="info" action={{ content: "Upgrade to Pro", onAction: () => navigate("/app/billing") }}>
            Migration wizard is available on Pro and Business plans. Upgrade to use it with more than 3 rules.
          </Banner>
        )}

        {(actionData as any)?.success && (
          <Banner tone="success">{(actionData as any).message}</Banner>
        )}
        {(actionData as any)?.error && (
          <Banner tone="critical">{(actionData as any).error}</Banner>
        )}

        <Layout>
          {MIGRATION_TEMPLATES.map((template) => (
            <Layout.Section key={template.id} variant="oneHalf">
              <Card>
                <BlockStack gap="400">
                  <InlineStack align="space-between" blockAlign="start">
                    <BlockStack gap="100">
                      <Text as="h2" variant="headingMd">{template.platform}</Text>
                      <Text as="p" variant="bodySm" tone="subdued">{template.description}</Text>
                    </BlockStack>
                    {template.id !== "custom" && (
                      <Badge tone="info">{`${template.rules.length} rules`}</Badge>
                    )}
                  </InlineStack>

                  {template.rules.length > 0 ? (
                    <>
                      <Divider />
                      <BlockStack gap="200">
                        {template.rules.map((rule) => (
                          <BlockStack key={rule.name} gap="100">
                            <InlineStack align="space-between">
                              <Text as="span" variant="bodySm" fontWeight="semibold">{rule.name}</Text>
                              {existingRuleNames.includes(rule.name) && (
                                <Badge tone="success">Installed</Badge>
                              )}
                            </InlineStack>
                            <Text as="p" variant="bodySm" tone="subdued">
                              {rule.sourcePattern} → {rule.targetPattern}
                            </Text>
                          </BlockStack>
                        ))}
                      </BlockStack>
                    </>
                  ) : (
                    <Text as="p" variant="bodyMd" tone="subdued">
                      Build custom redirect rules tailored to your previous platform.
                    </Text>
                  )}

                  <Box paddingBlockStart="200">
                    <Button
                      variant="primary"
                      onClick={() => handleApply(template.id)}
                      loading={isSubmitting && submittingTemplate === template.id}
                      disabled={(plan === "FREE" && template.id !== "custom") || (isSubmitting && submittingTemplate !== template.id)}
                      fullWidth
                    >
                      {template.id === "custom" ? "Create Custom Rule" : `Apply ${template.platform} Rules`}
                    </Button>
                  </Box>
                </BlockStack>
              </Card>
            </Layout.Section>
          ))}
        </Layout>

        <Card>
          <BlockStack gap="300">
            <Text as="h2" variant="headingMd">How Migration Rules Work</Text>
            <Text as="p" variant="bodyMd" tone="subdued">
              Migration rules are pattern-based redirect rules that automatically redirect matching URLs when a 404 is detected.
              They run before AI suggestions and work in real-time as customers visit broken links.
            </Text>
            <InlineStack gap="400">
              <Button onClick={() => navigate("/app/rules")}>View all rules</Button>
              <Button onClick={() => navigate("/app/import")} variant="plain">Import CSV instead</Button>
            </InlineStack>
          </BlockStack>
        </Card>
      </BlockStack>
    </Page>
  );
}
