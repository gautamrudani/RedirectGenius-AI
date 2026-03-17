import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import { useLoaderData, useSubmit, useNavigation, useActionData } from "@remix-run/react";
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
  Badge,
  DescriptionList,
  Modal,
  InlineStack,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";
import { matchRule } from "../lib/rules.server";
import { logActivity } from "../lib/store.server";
import { useState } from "react";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const { id } = params;

  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });
  if (!store) throw new Response("Store not found", { status: 404 });

  const rule = await db.redirectRule.findFirst({ where: { id, storeId: store.id } });
  if (!rule) throw new Response("Rule not found", { status: 404 });

  return json({
    rule: {
      ...rule,
      createdAt: rule.createdAt.toISOString(),
      updatedAt: rule.updatedAt.toISOString(),
      lastMatchAt: rule.lastMatchAt?.toISOString() ?? null,
    },
    plan: store.plan,
  });
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const { id } = params;
  const formData = await request.formData();
  const intent = formData.get("intent") as string;

  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });
  if (!store) return json({ error: "Store not found" }, { status: 404 });

  const rule = await db.redirectRule.findFirst({ where: { id, storeId: store.id } });
  if (!rule) return json({ error: "Not found" }, { status: 404 });

  if (intent === "test") {
    const sourcePattern = formData.get("sourcePattern") as string;
    const targetPattern = formData.get("targetPattern") as string;
    const matchType = formData.get("matchType") as string;
    const testPath = formData.get("testPath") as string;
    const result = matchRule(testPath, { matchType, sourcePattern, targetPattern });
    return json({ testResult: result });
  }

  if (intent === "update") {
    const name = (formData.get("name") as string)?.trim();
    const description = (formData.get("description") as string)?.trim();
    const sourcePattern = (formData.get("sourcePattern") as string)?.trim();
    const targetPattern = (formData.get("targetPattern") as string)?.trim();
    const matchType = formData.get("matchType") as string;
    const priority = parseInt(formData.get("priority") as string, 10) || 0;
    const isActive = formData.get("isActive") === "true";

    if (matchType === "REGEX" && store.plan !== "BUSINESS") {
      return json({ errors: { matchType: "Regex requires Business plan" } });
    }

    await db.redirectRule.update({
      where: { id },
      data: { name, description: description || null, sourcePattern, targetPattern, matchType, priority, isActive },
    });

    await logActivity(store.id, "rule_updated", { name });
    return json({ success: true });
  }

  if (intent === "delete") {
    await db.redirectRule.delete({ where: { id } });
    await logActivity(store.id, "rule_deleted", { name: rule.name });
    return redirect("/app/rules");
  }

  return json({ error: "Unknown intent" }, { status: 400 });
};

export default function EditRule() {
  const { rule, plan } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const submit = useSubmit();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === "submitting";

  const [name, setName] = useState(rule.name);
  const [description, setDescription] = useState(rule.description ?? "");
  const [sourcePattern, setSourcePattern] = useState(rule.sourcePattern);
  const [targetPattern, setTargetPattern] = useState(rule.targetPattern);
  const [matchType, setMatchType] = useState(rule.matchType);
  const [priority, setPriority] = useState(rule.priority);
  const [isActive, setIsActive] = useState(rule.isActive);
  const [testPath, setTestPath] = useState("");
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  const errors = (actionData as any)?.errors ?? {};
  const testResult = (actionData as any)?.testResult;

  const matchTypeOptions = [
    { label: "Wildcard", value: "WILDCARD" },
    { label: "Prefix", value: "PREFIX" },
    { label: "Exact", value: "EXACT" },
    { label: "Regex (Business only)", value: "REGEX", disabled: plan !== "BUSINESS" },
  ];

  const handleSave = () => {
    const formData = new FormData();
    formData.append("intent", "update");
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

  const handleDelete = () => {
    const formData = new FormData();
    formData.append("intent", "delete");
    submit(formData, { method: "POST" });
  };

  return (
    <Page
      title={rule.name}
      backAction={{ content: "Rules", url: "/app/rules" }}
      primaryAction={{ content: "Save changes", onAction: handleSave, loading: isSubmitting && navigation.formData?.get("intent") === "update" }}
      secondaryActions={[{ content: "Delete rule", destructive: true, onAction: () => setDeleteModalOpen(true) }]}
    >
      <Layout>
        <Layout.Section>
          <BlockStack gap="400">
            {(actionData as any)?.success && <Banner tone="success">Rule updated successfully.</Banner>}

            <Card>
              <BlockStack gap="400">
                <FormLayout>
                  <TextField label="Rule name" value={name} onChange={setName} autoComplete="off" error={errors.name} />
                  <TextField label="Description" value={description} onChange={setDescription} autoComplete="off" multiline={2} />
                  <Select label="Match type" options={matchTypeOptions} value={matchType} onChange={setMatchType} error={errors.matchType} />
                  <TextField label="Source pattern" value={sourcePattern} onChange={setSourcePattern} autoComplete="off" error={errors.sourcePattern} />
                  <TextField label="Target pattern" value={targetPattern} onChange={setTargetPattern} autoComplete="off" error={errors.targetPattern} />
                  <RangeSlider label={`Priority: ${priority}`} value={priority} min={0} max={100} step={5} onChange={(v) => setPriority(v as number)} output />
                  <Checkbox label="Active" checked={isActive} onChange={setIsActive} />
                </FormLayout>
              </BlockStack>
            </Card>

            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">Test Rule</Text>
                <FormLayout>
                  <TextField
                    label="Test path"
                    value={testPath}
                    onChange={setTestPath}
                    placeholder="/products/old-product.html"
                    autoComplete="off"
                    connectedRight={
                      <Button onClick={handleTest} loading={isSubmitting && navigation.formData?.get("intent") === "test"} disabled={!testPath}>
                        Test
                      </Button>
                    }
                  />
                </FormLayout>
                {testResult && (
                  <Banner tone={testResult.matched ? "success" : "critical"}>
                    {testResult.matched ? `Match! → ${testResult.targetPath}` : "No match."}
                  </Banner>
                )}
              </BlockStack>
            </Card>
          </BlockStack>
        </Layout.Section>

        <Layout.Section variant="oneThird">
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">Statistics</Text>
              <DescriptionList
                items={[
                  { term: "Total matches", description: rule.matchCount.toLocaleString() },
                  { term: "Last match", description: rule.lastMatchAt ? new Date(rule.lastMatchAt).toLocaleString() : "Never" },
                  { term: "Priority", description: rule.priority.toString() },
                  { term: "Created", description: new Date(rule.createdAt).toLocaleString() },
                  { term: "Status", description: <Badge tone={rule.isActive ? "success" : undefined}>{rule.isActive ? "Active" : "Inactive"}</Badge> },
                ]}
              />
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>

      <Modal
        open={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        title="Delete this rule?"
        primaryAction={{ content: "Delete", destructive: true, onAction: handleDelete }}
        secondaryActions={[{ content: "Cancel", onAction: () => setDeleteModalOpen(false) }]}
      >
        <Modal.Section>
          <Text as="p">This will delete the rule <strong>{rule.name}</strong>. Existing redirects created by this rule will not be affected.</Text>
        </Modal.Section>
      </Modal>
    </Page>
  );
}
