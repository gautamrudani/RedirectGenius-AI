import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { useLoaderData, useNavigate, useSubmit, useNavigation, useActionData } from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  Text,
  BlockStack,
  TextField,
  Select,
  Checkbox,
  Button,
  Banner,
  FormLayout,
  RangeSlider,
  Tag,
  InlineStack,
  Divider,
  Box,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";
import { useState, useCallback } from "react";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shopDomain = session.shop;

  const store = await db.store.findUnique({ where: { shopDomain } });
  if (!store) {
    return json({ store: null });
  }

  return json({
    store: {
      email: store.email,
      notificationEmail: store.notificationEmail,
      emailNotifications: store.emailNotifications,
      notificationFrequency: store.notificationFrequency,
      autoRedirectEnabled: store.autoRedirectEnabled,
      aiAutoFixEnabled: store.aiAutoFixEnabled,
      aiConfidenceThreshold: store.aiConfidenceThreshold,
      customPageEnabled: store.customPageEnabled,
      ignorePatterns: store.ignorePatterns,
      plan: store.plan,
    },
  });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shopDomain = session.shop;

  const formData = await request.formData();
  const intent = formData.get("intent") as string;

  if (intent === "save_settings") {
    const notificationEmail = formData.get("notificationEmail") as string;
    const emailNotifications = formData.get("emailNotifications") === "true";
    const notificationFrequency = formData.get("notificationFrequency") as string;
    const autoRedirectEnabled = formData.get("autoRedirectEnabled") === "true";
    const aiAutoFixEnabled = formData.get("aiAutoFixEnabled") === "true";
    const aiConfidenceThreshold = parseFloat(
      formData.get("aiConfidenceThreshold") as string
    );
    const customPageEnabled = formData.get("customPageEnabled") === "true";
    const ignorePatterns = formData.get("ignorePatterns") as string;

    try {
      await db.store.update({
        where: { shopDomain },
        data: {
          notificationEmail,
          emailNotifications,
          notificationFrequency,
          autoRedirectEnabled,
          aiAutoFixEnabled,
          aiConfidenceThreshold,
          customPageEnabled,
          ignorePatterns,
        },
      });

      return json({ success: true, message: "Settings saved successfully." });
    } catch (error) {
      return json({ success: false, message: "Failed to save settings." }, { status: 500 });
    }
  }

  if (intent === "reset_analytics") {
    const store = await db.store.findUnique({ where: { shopDomain } });
    if (store) {
      await db.error404.deleteMany({ where: { storeId: store.id } });
      await db.activityLog.deleteMany({ where: { storeId: store.id } });
      await db.store.update({
        where: { shopDomain },
        data: { tracked404sThisMonth: 0 },
      });
    }
    return json({ success: true, message: "Analytics data has been reset." });
  }

  if (intent === "export_data") {
    // For now, return a success — full CSV export is in api.export route
    return json({ success: true, message: "Use /app/export to download your data." });
  }

  return json({ success: false, message: "Unknown action." }, { status: 400 });
};

export default function Settings() {
  const { store } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const submit = useSubmit();
  const navigation = useNavigation();
  const navigate = useNavigate();
  const isSubmitting = navigation.state === "submitting";

  const [notificationEmail, setNotificationEmail] = useState(
    store?.notificationEmail ?? ""
  );
  const [emailNotifications, setEmailNotifications] = useState(
    store?.emailNotifications ?? true
  );
  const [notificationFrequency, setNotificationFrequency] = useState(
    store?.notificationFrequency ?? "DAILY"
  );
  const [autoRedirectEnabled, setAutoRedirectEnabled] = useState(
    store?.autoRedirectEnabled ?? true
  );
  const [aiAutoFixEnabled, setAiAutoFixEnabled] = useState(
    store?.aiAutoFixEnabled ?? false
  );
  const [aiConfidenceThreshold, setAiConfidenceThreshold] = useState(
    (store?.aiConfidenceThreshold ?? 0.8) * 100
  );
  const [customPageEnabled, setCustomPageEnabled] = useState(
    store?.customPageEnabled ?? false
  );

  // Ignore patterns (stored as JSON array in DB)
  const [ignorePatterns, setIgnorePatterns] = useState<string[]>(() => {
    try {
      return JSON.parse(store?.ignorePatterns ?? "[]");
    } catch {
      return [];
    }
  });
  const [newPattern, setNewPattern] = useState("");

  const addPattern = useCallback(() => {
    if (newPattern && !ignorePatterns.includes(newPattern)) {
      setIgnorePatterns((prev) => [...prev, newPattern]);
      setNewPattern("");
    }
  }, [newPattern, ignorePatterns]);

  const removePattern = useCallback((pattern: string) => {
    setIgnorePatterns((prev) => prev.filter((p) => p !== pattern));
  }, []);

  const handleSave = () => {
    const formData = new FormData();
    formData.append("intent", "save_settings");
    formData.append("notificationEmail", notificationEmail);
    formData.append("emailNotifications", emailNotifications.toString());
    formData.append("notificationFrequency", notificationFrequency);
    formData.append("autoRedirectEnabled", autoRedirectEnabled.toString());
    formData.append("aiAutoFixEnabled", aiAutoFixEnabled.toString());
    formData.append(
      "aiConfidenceThreshold",
      (aiConfidenceThreshold / 100).toString()
    );
    formData.append("customPageEnabled", customPageEnabled.toString());
    formData.append("ignorePatterns", JSON.stringify(ignorePatterns));
    submit(formData, { method: "POST" });
  };

  const handleReset = () => {
    if (
      window.confirm(
        "This will delete all 404 error data and activity logs. Are you sure?"
      )
    ) {
      const formData = new FormData();
      formData.append("intent", "reset_analytics");
      submit(formData, { method: "POST" });
    }
  };

  const frequencyOptions = [
    { label: "Real-time", value: "REALTIME" },
    { label: "Daily digest", value: "DAILY" },
    { label: "Weekly report", value: "WEEKLY" },
    { label: "Never", value: "NEVER" },
  ];

  return (
    <Page
      title="Settings"
      primaryAction={{
        content: "Save Settings",
        onAction: handleSave,
        loading: isSubmitting,
      }}
    >
      <BlockStack gap="600">
        {actionData?.success && (
          <Banner tone="success">{actionData.message}</Banner>
        )}
        {actionData?.success === false && (
          <Banner tone="critical">{actionData.message}</Banner>
        )}

        <Layout>
          <Layout.Section>
            {/* Notification Settings */}
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">
                  Email Notifications
                </Text>
                <FormLayout>
                  <Checkbox
                    label="Enable email notifications"
                    checked={emailNotifications}
                    onChange={setEmailNotifications}
                  />
                  <TextField
                    label="Notification email address"
                    type="email"
                    value={notificationEmail}
                    onChange={setNotificationEmail}
                    placeholder="you@example.com"
                    disabled={!emailNotifications}
                    autoComplete="email"
                  />
                  <Select
                    label="Notification frequency"
                    options={frequencyOptions}
                    value={notificationFrequency}
                    onChange={setNotificationFrequency}
                    disabled={!emailNotifications}
                  />
                </FormLayout>
              </BlockStack>
            </Card>

            <Box paddingBlockStart="400" />

            {/* Automation Settings */}
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">
                  Automation
                </Text>
                <FormLayout>
                  <Checkbox
                    label="Auto-create redirects from rules"
                    helpText="When a 404 matches a redirect rule, automatically create the redirect in Shopify."
                    checked={autoRedirectEnabled}
                    onChange={setAutoRedirectEnabled}
                  />
                  <Checkbox
                    label="AI Auto-Fix (Pro+ only)"
                    helpText="Automatically apply AI suggestions when confidence is above the threshold."
                    checked={aiAutoFixEnabled}
                    onChange={setAiAutoFixEnabled}
                    disabled={store?.plan === "FREE"}
                  />
                  {aiAutoFixEnabled && (
                    <RangeSlider
                      label={`AI confidence threshold: ${aiConfidenceThreshold}%`}
                      value={aiConfidenceThreshold}
                      min={50}
                      max={100}
                      step={5}
                      onChange={(val) => setAiConfidenceThreshold(val as number)}
                      output
                    />
                  )}
                </FormLayout>
              </BlockStack>
            </Card>

            <Box paddingBlockStart="400" />

            {/* Custom 404 Page */}
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">
                  Custom 404 Page
                </Text>
                <Checkbox
                  label="Enable branded 404 page (Business plan only)"
                  helpText="Show a custom 404 page with search and popular products instead of the default Shopify 404 page."
                  checked={customPageEnabled}
                  onChange={setCustomPageEnabled}
                  disabled={store?.plan !== "BUSINESS"}
                />
                {store?.plan !== "BUSINESS" && (
                  <Banner tone="info">
                    Upgrade to Business plan to enable the custom 404 page.
                  </Banner>
                )}
              </BlockStack>
            </Card>

            <Box paddingBlockStart="400" />

            {/* Ignore Patterns */}
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">
                  404 Ignore Patterns
                </Text>
                <Text as="p" variant="bodyMd" tone="subdued">
                  URLs matching these patterns will never be tracked as 404 errors. Use * as a wildcard.
                </Text>
                <InlineStack gap="200" align="start" blockAlign="end">
                  <div style={{ flex: 1 }}>
                    <TextField
                      label="Add pattern"
                      value={newPattern}
                      onChange={setNewPattern}
                      placeholder="/wp-admin/*"
                      autoComplete="off"
                    />
                  </div>
                  <Button onClick={addPattern}>Add</Button>
                </InlineStack>
                {ignorePatterns.length > 0 && (
                  <InlineStack gap="200" wrap>
                    {ignorePatterns.map((pattern) => (
                      <Tag key={pattern} onRemove={() => removePattern(pattern)}>
                        {pattern}
                      </Tag>
                    ))}
                  </InlineStack>
                )}
                <Text as="p" variant="bodySm" tone="subdued">
                  Default ignored: /wp-admin/*, /favicon.ico, /.env, /xmlrpc.php, /*.map
                </Text>
              </BlockStack>
            </Card>
          </Layout.Section>

          {/* Data Management */}
          <Layout.Section variant="oneThird">
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">
                  Data Management
                </Text>
                <Text as="p" variant="bodyMd" tone="subdued">
                  Export your data or reset analytics.
                </Text>
                <BlockStack gap="300">
                  <Button
                    url="/api/export"
                    target="_blank"
                    fullWidth
                  >
                    Export All Redirects (CSV)
                  </Button>
                  <Divider />
                  <Button
                    tone="critical"
                    onClick={handleReset}
                    fullWidth
                  >
                    Reset 404 Analytics
                  </Button>
                  <Text as="p" variant="bodySm" tone="critical">
                    This will delete all 404 error data and activity logs. Redirects will not be affected.
                  </Text>
                </BlockStack>
              </BlockStack>
            </Card>

            <Box paddingBlockStart="400" />

            <Card>
              <BlockStack gap="200">
                <Text as="h2" variant="headingMd">
                  Current Plan
                </Text>
                <Text as="p" variant="bodyLg">
                  {store?.plan === "FREE"
                    ? "Free"
                    : store?.plan === "PRO"
                      ? "Pro ($7.99/mo)"
                      : "Business ($29.99/mo)"}
                </Text>
                <Button onClick={() => navigate("/app/billing")} variant="plain">
                  View plans & upgrade
                </Button>
              </BlockStack>
            </Card>
          </Layout.Section>
        </Layout>
      </BlockStack>
    </Page>
  );
}
