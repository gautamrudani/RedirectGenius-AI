import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import { useLoaderData, useSubmit, useNavigation, useActionData, useRouteError, isRouteErrorResponse } from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  Text,
  BlockStack,
  InlineStack,
  Button,
  Badge,
  List,
  Divider,
  Banner,
  Box,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";

const PLANS = {
  FREE: {
    name: "Free",
    price: 0,
    interval: null,
    features: [
      "50 tracked 404s/month",
      "Unlimited manual redirects",
      "Bulk CSV import",
      "3 basic redirect rules",
      "10 AI suggestions/month",
      "Basic analytics",
      "Daily email digest",
    ],
    limitations: [
      "No wildcard patterns",
      "No AI auto-fix",
      "No migration wizard",
      "No Google Search Console import",
    ],
  },
  PRO: {
    name: "Pro",
    price: 7.99,
    interval: "EVERY_30_DAYS",
    features: [
      "Unlimited 404 tracking",
      "Unlimited manual redirects",
      "Bulk CSV import",
      "Unlimited redirect rules",
      "Wildcard URL patterns",
      "100 AI suggestions/month",
      "AI auto-fix",
      "Full analytics dashboard",
      "Realtime + daily notifications",
      "Migration wizard",
      "Google Search Console import",
    ],
    limitations: ["No regex patterns", "No custom 404 page", "No priority support"],
  },
  BUSINESS: {
    name: "Business",
    price: 29.99,
    interval: "EVERY_30_DAYS",
    features: [
      "Everything in Pro",
      "Unlimited AI suggestions",
      "Regex URL patterns",
      "Custom branded 404 page",
      "Priority support",
      "Advanced analytics",
    ],
    limitations: [],
  },
} as const;

const SUBSCRIBE_MUTATION = `
  mutation AppSubscriptionCreate($name: String!, $lineItems: [AppSubscriptionLineItemInput!]!, $returnUrl: URL!, $test: Boolean) {
    appSubscriptionCreate(name: $name, lineItems: $lineItems, returnUrl: $returnUrl, test: $test) {
      appSubscription { id status }
      confirmationUrl
      userErrors { field message }
    }
  }
`;

const ACTIVE_SUBSCRIPTIONS_QUERY = `
  query {
    currentAppInstallation {
      activeSubscriptions {
        id
        name
        status
      }
    }
  }
`;

const CANCEL_MUTATION = `
  mutation AppSubscriptionCancel($id: ID!) {
    appSubscriptionCancel(id: $id) {
      appSubscription { id status }
      userErrors { field message }
    }
  }
`;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shopDomain = session.shop;
  const url = new URL(request.url);

  // After Shopify subscription confirmation, update plan in DB
  const successPlan = url.searchParams.get("plan");
  const isSuccess = url.searchParams.get("success") === "true";
  if (isSuccess && successPlan && ["PRO", "BUSINESS"].includes(successPlan)) {
    await db.store.update({
      where: { shopDomain },
      data: {
        plan: successPlan,
        planActivatedAt: new Date(),
      },
    });
  }

  const store = await db.store.findUnique({ where: { shopDomain } });

  return json({
    currentPlan: store?.plan ?? "FREE",
    planActivatedAt: store?.planActivatedAt?.toISOString() ?? null,
  });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  console.log("[billing action] POST received");
  const { session, admin } = await authenticate.admin(request);
  const shopDomain = session.shop;

  const formData = await request.formData();
  const intent = formData.get("intent") as string;
  const isDev = process.env.NODE_ENV !== "production";
  console.log("[billing action] intent:", intent, "plan:", formData.get("plan"), "isDev:", isDev);

  // Handle downgrade to FREE (cancel active subscription)
  if (intent === "cancel") {
    try {
      // In production, cancel Shopify subscription first
      if (!isDev) {
        const subRes = await admin.graphql(ACTIVE_SUBSCRIPTIONS_QUERY);
        const subData = await subRes.json();
        const subs = subData.data?.currentAppInstallation?.activeSubscriptions ?? [];
        for (const sub of subs) {
          await admin.graphql(CANCEL_MUTATION, { variables: { id: sub.id } });
        }
      }

      await db.store.update({
        where: { shopDomain },
        data: { plan: "FREE", planActivatedAt: new Date() },
      });

      return json({ success: true, message: "Downgraded to Free plan." });
    } catch (error) {
      console.error("Cancel error:", error);
      return json({ error: "Failed to cancel subscription" }, { status: 500 });
    }
  }

  const plan = formData.get("plan") as "PRO" | "BUSINESS";

  if (!plan || !["PRO", "BUSINESS"].includes(plan)) {
    return json({ error: "Invalid plan" }, { status: 400 });
  }

  // In dev mode, directly update plan in DB (Billing API requires public app distribution)
  if (isDev) {
    await db.store.update({
      where: { shopDomain },
      data: { plan, planActivatedAt: new Date() },
    });
    return json({ success: true, message: `Switched to ${PLANS[plan].name} plan (dev mode).` });
  }

  // Production: use Shopify Billing API
  const planConfig = PLANS[plan];
  const returnUrl = `${process.env.SHOPIFY_APP_URL || process.env.HOST}/app/billing?plan=${plan}&success=true`;

  try {
    const response = await admin.graphql(SUBSCRIBE_MUTATION, {
      variables: {
        name: `RedirectGenius AI ${planConfig.name}`,
        lineItems: [
          {
            plan: {
              appRecurringPricingDetails: {
                price: { amount: planConfig.price, currencyCode: "USD" },
                interval: planConfig.interval,
              },
            },
          },
        ],
        returnUrl,
        test: true,
      },
    });

    const data = await response.json();
    const { confirmationUrl, userErrors } =
      data.data?.appSubscriptionCreate ?? {};

    if (userErrors?.length > 0) {
      return json({ error: userErrors[0].message }, { status: 400 });
    }

    if (confirmationUrl) {
      return redirect(confirmationUrl);
    }

    return json({ error: "No confirmation URL returned" }, { status: 500 });
  } catch (error) {
    console.error("Billing error:", error);
    return json({ error: "Failed to create subscription" }, { status: 500 });
  }
};

export default function Billing() {
  const { currentPlan, planActivatedAt } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const submit = useSubmit();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === "submitting" || navigation.state === "loading";

  const handleSubscribe = (plan: "PRO" | "BUSINESS") => {
    const formData = new FormData();
    formData.append("intent", "subscribe");
    formData.append("plan", plan);
    submit(formData, { method: "POST" });
  };

  const handleDowngradeToFree = () => {
    if (window.confirm("Are you sure you want to downgrade to the Free plan? You will lose access to paid features.")) {
      const formData = new FormData();
      formData.append("intent", "cancel");
      submit(formData, { method: "POST" });
    }
  };

  return (
    <Page title="Billing & Plans" subtitle="Choose the plan that fits your store">
      <BlockStack gap="600">
        {(actionData as any)?.success && (
          <Banner tone="success">{(actionData as any).message}</Banner>
        )}
        {(actionData as any)?.error && (
          <Banner tone="critical">{(actionData as any).error}</Banner>
        )}
        {currentPlan !== "FREE" && (
          <Banner tone="success">
            <p>
              You are currently on the <strong>{currentPlan}</strong> plan
              {planActivatedAt &&
                `, activated on ${new Date(planActivatedAt).toLocaleDateString()}`}
              .
            </p>
          </Banner>
        )}

        <Layout>
          {/* Free Plan */}
          <Layout.Section variant="oneThird">
            <Card>
              <BlockStack gap="400">
                <InlineStack align="space-between" blockAlign="start">
                  <Text as="h2" variant="headingLg">
                    {PLANS.FREE.name}
                  </Text>
                  {currentPlan === "FREE" && (
                    <Badge tone="success">Current Plan</Badge>
                  )}
                </InlineStack>
                <InlineStack gap="100" blockAlign="end">
                  <Text as="span" variant="heading2xl">
                    $0
                  </Text>
                  <Text as="span" variant="bodyMd" tone="subdued">
                    /month
                  </Text>
                </InlineStack>
                <Divider />
                <List>
                  {PLANS.FREE.features.map((f) => (
                    <List.Item key={f}>{f}</List.Item>
                  ))}
                </List>
                {PLANS.FREE.limitations.length > 0 && (
                  <>
                    <Divider />
                    <Text as="p" variant="bodySm" tone="subdued">
                      Not included:
                    </Text>
                    <List>
                      {PLANS.FREE.limitations.map((l) => (
                        <List.Item key={l}>{l}</List.Item>
                      ))}
                    </List>
                  </>
                )}
                <Box paddingBlockStart="200">
                  <Button
                    fullWidth
                    disabled={currentPlan === "FREE"}
                    onClick={handleDowngradeToFree}
                    loading={isSubmitting}
                  >
                    {currentPlan === "FREE" ? "Current Plan" : "Downgrade to Free"}
                  </Button>
                </Box>
              </BlockStack>
            </Card>
          </Layout.Section>

          {/* Pro Plan */}
          <Layout.Section variant="oneThird">
            <Card>
              <BlockStack gap="400">
                <InlineStack align="space-between" blockAlign="start">
                  <Text as="h2" variant="headingLg">
                    {PLANS.PRO.name}
                  </Text>
                  {currentPlan === "PRO" ? (
                    <Badge tone="success">Current Plan</Badge>
                  ) : (
                    <Badge tone="attention">Most Popular</Badge>
                  )}
                </InlineStack>
                <InlineStack gap="100" blockAlign="end">
                  <Text as="span" variant="heading2xl">
                    $7.99
                  </Text>
                  <Text as="span" variant="bodyMd" tone="subdued">
                    /month
                  </Text>
                </InlineStack>
                <Text as="p" variant="bodySm" tone="subdued">
                  or $79.99/year (save 17%)
                </Text>
                <Divider />
                <List>
                  {PLANS.PRO.features.map((f) => (
                    <List.Item key={f}>{f}</List.Item>
                  ))}
                </List>
                {PLANS.PRO.limitations.length > 0 && (
                  <>
                    <Divider />
                    <Text as="p" variant="bodySm" tone="subdued">
                      Not included:
                    </Text>
                    <List>
                      {PLANS.PRO.limitations.map((l) => (
                        <List.Item key={l}>{l}</List.Item>
                      ))}
                    </List>
                  </>
                )}
                <Box paddingBlockStart="200">
                  <Button
                    variant="primary"
                    fullWidth
                    onClick={() => handleSubscribe("PRO")}
                    loading={isSubmitting}
                    disabled={currentPlan === "PRO"}
                  >
                    {currentPlan === "PRO"
                      ? "Current Plan"
                      : currentPlan === "BUSINESS"
                        ? "Downgrade to Pro"
                        : "Upgrade to Pro"}
                  </Button>
                </Box>
              </BlockStack>
            </Card>
          </Layout.Section>

          {/* Business Plan */}
          <Layout.Section variant="oneThird">
            <Card>
              <BlockStack gap="400">
                <InlineStack align="space-between" blockAlign="start">
                  <Text as="h2" variant="headingLg">
                    {PLANS.BUSINESS.name}
                  </Text>
                  {currentPlan === "BUSINESS" && (
                    <Badge tone="success">Current Plan</Badge>
                  )}
                </InlineStack>
                <InlineStack gap="100" blockAlign="end">
                  <Text as="span" variant="heading2xl">
                    $29.99
                  </Text>
                  <Text as="span" variant="bodyMd" tone="subdued">
                    /month
                  </Text>
                </InlineStack>
                <Text as="p" variant="bodySm" tone="subdued">
                  or $299.99/year (save 17%)
                </Text>
                <Divider />
                <List>
                  {PLANS.BUSINESS.features.map((f) => (
                    <List.Item key={f}>{f}</List.Item>
                  ))}
                </List>
                <Box paddingBlockStart="200">
                  <Button
                    fullWidth
                    onClick={() => handleSubscribe("BUSINESS")}
                    loading={isSubmitting}
                    disabled={currentPlan === "BUSINESS"}
                  >
                    {currentPlan === "BUSINESS"
                      ? "Current Plan"
                      : "Upgrade to Business"}
                  </Button>
                </Box>
              </BlockStack>
            </Card>
          </Layout.Section>
        </Layout>

        <Card>
          <BlockStack gap="200">
            <Text as="h2" variant="headingMd">
              All plans include
            </Text>
            <InlineStack gap="400" wrap>
              <Text as="span" variant="bodyMd">
                14-day free trial
              </Text>
              <Text as="span" variant="bodyMd">
                Cancel anytime
              </Text>
              <Text as="span" variant="bodyMd">
                No setup fees
              </Text>
              <Text as="span" variant="bodyMd">
                Instant activation
              </Text>
            </InlineStack>
          </BlockStack>
        </Card>
      </BlockStack>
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
            ? `${error.status} — ${error.statusText || "Error loading billing"}`
            : error instanceof Error
            ? error.message
            : "An unexpected error occurred."}
        </Text>
      </Banner>
    </Page>
  );
}
