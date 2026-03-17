# Master Development Prompt: Shopify 404/301 Redirect Manager App

> **App Name:** RedirectGenius AI (or your preferred name)
> **Feed this entire prompt into Claude to build the app step by step.**

---

## CONTEXT FOR CLAUDE

You are an expert Shopify app developer with 10+ years of experience. You will build a complete Shopify embedded app that manages URL redirects, detects 404 errors, and helps merchants protect their SEO rankings. This is a production-ready app that will be published on the Shopify App Store.

---

## 1. PRODUCT OVERVIEW

### What This App Does
A smart URL redirect manager for Shopify stores that automatically detects 404 broken links, allows merchants to create 301 redirects (single + bulk), supports wildcard/pattern-based redirect rules, provides AI-assisted redirect suggestions, and sends email notifications — all to protect SEO rankings and improve customer experience.

### Target Users
- Shopify merchants migrating from other platforms (WooCommerce, Magento, Shopware, BigCommerce)
- Stores with large/frequently changing product catalogs
- SEO-conscious store owners who want to fix broken links
- Agencies managing multiple Shopify stores

### Competitive Positioning
We are competing against these apps:
1. **SC Easy Redirects** — 4.7★, 281 reviews, $0/14.99/39.99/mo (market leader, Built for Shopify badge)
2. **Redirectify** — 4.6★, 15 reviews, $9/mo flat (simple, focused on relevancy suggestions)
3. **Redirect Pro** — 4.4★, 16 reviews, $0/2.99/4.99/10.99/mo (cheapest, good for migrations)
4. **Redirect Ninja AI** — 5.0★, 45 reviews, $0/7.99/29.99/mo (newest, Built for Shopify badge, AI-assisted)

### Our Differentiators (Beat Competitors With)
- **AI-powered smart matching**: Use AI to suggest the best redirect target based on URL slug analysis, product similarity, and collection context (better than Redirect Ninja's basic AI)
- **Google Search Console integration**: Import 404s directly from GSC (like Redirectify, but better)
- **Real-time 404 detection + proactive product deletion tracking**: Catch 404s as they happen AND detect when products/pages are deleted before customers hit them
- **Visual analytics dashboard**: Beautiful charts showing redirect performance, 404 trends, SEO health score
- **One-click migration wizard**: Pre-built URL pattern templates for WooCommerce, Magento, BigCommerce, Shopware migrations
- **Free tier that's actually useful**: 50 tracked 404s/month free (vs 10 for competitors)

---

## 2. TECH STACK

### Required Stack
- **Framework**: Shopify Remix App Template (latest)
- **Language**: TypeScript
- **Frontend**: React + Shopify Polaris (latest version)
- **Backend**: Remix loaders/actions
- **Database**: Prisma ORM + SQLite for development, PostgreSQL for production
- **Session Storage**: Prisma-based session storage
- **Authentication**: Shopify OAuth via @shopify/shopify-app-remix
- **Billing**: Shopify Billing API (AppSubscription + AppUsageRecord)
- **Background Jobs**: Bull queue with Redis (for bulk operations, scanning)
- **Email**: Resend or SendGrid for notifications
- **AI**: OpenAI API (GPT-4o-mini) for smart redirect suggestions
- **Hosting**: Fly.io or Railway (recommend Fly.io)

### Shopify APIs Used
- **Admin REST API**: URL Redirects (CRUD), Products, Collections, Pages
- **Admin GraphQL API**: Redirect operations, Billing mutations, Webhooks
- **Webhooks**: `PRODUCTS_DELETE`, `PRODUCTS_UPDATE`, `COLLECTIONS_DELETE`, `APP_UNINSTALLED`
- **App Proxy**: For intercepting 404s on storefront (Script Tag or Theme App Extension)

---

## 3. DATABASE SCHEMA (Prisma)

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

// ==================== CORE MODELS ====================

model Session {
  id            String   @id
  shop          String
  state         String
  isOnline      Boolean  @default(false)
  scope         String?
  expires       DateTime?
  accessToken   String
  userId        BigInt?
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
}

model Store {
  id              String   @id @default(cuid())
  shopDomain      String   @unique
  accessToken     String
  plan            PlanType @default(FREE)
  planActivatedAt DateTime?
  email           String?
  name            String?
  timezone        String?  @default("UTC")
  
  // Settings
  autoRedirectEnabled    Boolean @default(true)
  emailNotifications     Boolean @default(true)
  notificationEmail      String?
  notificationFrequency  NotificationFrequency @default(DAILY)
  customPageEnabled      Boolean @default(false)
  
  // Usage tracking
  tracked404sThisMonth   Int     @default(0)
  usagePeriodStart       DateTime @default(now())
  
  // Relations
  redirects       Redirect[]
  errors404       Error404[]
  redirectRules   RedirectRule[]
  importJobs      ImportJob[]
  activityLogs    ActivityLog[]
  
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
}

model Redirect {
  id          String   @id @default(cuid())
  storeId     String
  store       Store    @relation(fields: [storeId], references: [id], onDelete: Cascade)
  
  // Shopify redirect ID (if synced)
  shopifyRedirectId  BigInt?  @unique
  
  sourcePath    String      // /old-page
  targetPath    String      // /new-page
  redirectType  RedirectType @default(PERMANENT)  // 301 or 302
  
  // Metadata
  createdBy     CreatedBy   @default(MANUAL)   // manual, ai, rule, bulk, proactive
  isActive      Boolean     @default(true)
  
  // Analytics
  hitCount      Int         @default(0)
  lastHitAt     DateTime?
  
  // Link to the 404 error it resolved (if any)
  error404Id    String?
  error404      Error404?   @relation(fields: [error404Id], references: [id])
  
  // Link to rule that created it (if any)
  ruleId        String?
  rule          RedirectRule? @relation(fields: [ruleId], references: [id])
  
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  
  @@index([storeId, sourcePath])
  @@index([storeId, createdAt])
}

model Error404 {
  id          String   @id @default(cuid())
  storeId     String
  store       Store    @relation(fields: [storeId], references: [id], onDelete: Cascade)
  
  path        String          // The broken URL path
  status      Error404Status  @default(UNRESOLVED)
  
  // Detection info
  firstSeenAt   DateTime @default(now())
  lastSeenAt    DateTime @default(now())
  hitCount      Int      @default(0)
  
  // Source info (where the 404 came from)
  referrers     Json?    // Array of referrer URLs
  userAgents    Json?    // Array of user agents (bot vs human)
  
  // AI suggestion
  aiSuggestedTarget   String?
  aiConfidence        Float?   // 0-1 confidence score
  
  // Resolution
  resolvedAt    DateTime?
  resolvedBy    CreatedBy?
  redirects     Redirect[]
  
  // Grouping
  group         String?  // For categorizing (e.g., "products", "collections", "pages")
  
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  
  @@unique([storeId, path])
  @@index([storeId, status])
  @@index([storeId, lastSeenAt])
  @@index([storeId, hitCount])
}

model RedirectRule {
  id          String   @id @default(cuid())
  storeId     String
  store       Store    @relation(fields: [storeId], references: [id], onDelete: Cascade)
  
  name        String          // Human-readable name
  description String?
  
  // Pattern matching
  sourcePattern    String     // e.g., /products/*.html or /category/:slug
  targetPattern    String     // e.g., /products/:match or /collections/:slug
  matchType        MatchType  @default(WILDCARD) // wildcard, regex, prefix
  
  isActive    Boolean  @default(true)
  priority    Int      @default(0)   // Higher = checked first
  
  // Analytics
  matchCount  Int      @default(0)
  lastMatchAt DateTime?
  
  redirects   Redirect[]
  
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  
  @@index([storeId, isActive])
}

model ImportJob {
  id          String   @id @default(cuid())
  storeId     String
  store       Store    @relation(fields: [storeId], references: [id], onDelete: Cascade)
  
  fileName    String
  status      ImportStatus @default(PENDING)
  
  totalRows      Int    @default(0)
  processedRows  Int    @default(0)
  successCount   Int    @default(0)
  errorCount     Int    @default(0)
  
  errors      Json?    // Array of error details
  
  startedAt   DateTime?
  completedAt DateTime?
  createdAt   DateTime @default(now())
}

model ActivityLog {
  id          String   @id @default(cuid())
  storeId     String
  store       Store    @relation(fields: [storeId], references: [id], onDelete: Cascade)
  
  action      String     // "redirect_created", "404_detected", "rule_matched", etc.
  details     Json?
  
  createdAt   DateTime @default(now())
  
  @@index([storeId, createdAt])
}

// ==================== ENUMS ====================

enum PlanType {
  FREE
  PRO
  BUSINESS
}

enum RedirectType {
  PERMANENT    // 301
  TEMPORARY    // 302
}

enum CreatedBy {
  MANUAL
  AI
  RULE
  BULK_IMPORT
  PROACTIVE
  WEBHOOK
}

enum Error404Status {
  UNRESOLVED
  RESOLVED
  IGNORED
  AUTO_RESOLVED
}

enum MatchType {
  WILDCARD
  REGEX
  PREFIX
  EXACT
}

enum ImportStatus {
  PENDING
  PROCESSING
  COMPLETED
  FAILED
}

enum NotificationFrequency {
  REALTIME
  DAILY
  WEEKLY
  NEVER
}
```

---

## 4. APP ARCHITECTURE & PAGES

### Page Structure (Remix Routes)

```
app/
├── routes/
│   ├── app._index.tsx              → Dashboard (overview/analytics)
│   ├── app.redirects.tsx           → Redirect list (CRUD)
│   ├── app.redirects.new.tsx       → Create single redirect
│   ├── app.redirects.$id.tsx       → Edit redirect
│   ├── app.errors.tsx              → 404 errors list
│   ├── app.errors.$id.tsx          → 404 error detail + fix
│   ├── app.rules.tsx               → Redirect rules (patterns/wildcards)
│   ├── app.rules.new.tsx           → Create new rule
│   ├── app.rules.$id.tsx           → Edit rule
│   ├── app.import.tsx              → Bulk import (CSV upload)
│   ├── app.migration.tsx           → Migration wizard
│   ├── app.analytics.tsx           → Detailed analytics
│   ├── app.settings.tsx            → App settings
│   ├── app.billing.tsx             → Plan selection & billing
│   ├── webhooks.tsx                → Webhook handlers
│   └── api/
│       ├── api.track-404.tsx       → Endpoint for 404 tracking (app proxy)
│       ├── api.ai-suggest.tsx      → AI redirect suggestion endpoint
│       └── api.export.tsx          → Export redirects as CSV
```

---

## 5. FEATURE SPECIFICATIONS

### 5.1 Dashboard (app._index.tsx)
**Purpose**: At-a-glance overview of redirect health.

**UI Components** (all Polaris):
- **Stats Cards Row**: Total Redirects, Active 404 Errors, Redirects This Month, SEO Health Score
- **404 Trend Chart**: Line chart showing 404s detected per day (last 30 days) using Polaris `LineChart` or a lightweight charting lib
- **Recent 404 Errors**: Table showing last 10 unresolved 404s with "Fix" quick action
- **Recent Activity**: Feed of recent actions (redirects created, rules matched, etc.)
- **Quick Actions**: Buttons for "Create Redirect", "Import CSV", "Run Migration Wizard"

### 5.2 Redirect Management (app.redirects.tsx)
**Purpose**: Full CRUD for all redirects.

**Features**:
- **ResourceList/IndexTable** with Polaris showing: Source Path, Target Path, Type (301/302), Created By, Hit Count, Status, Created Date
- **Filters**: By type (301/302), created by (manual/AI/rule/bulk), status (active/inactive), date range
- **Search**: By source or target path
- **Bulk Actions**: Delete selected, activate/deactivate selected, export selected
- **Sorting**: By hit count, date created, source path
- **Pagination**: Server-side, 50 per page

**Create Redirect (app.redirects.new.tsx)**:
- Source Path input with validation (must start with /)
- Target Path input with **live path suggestions** (autocomplete from store's products, collections, pages)
- Redirect Type selector (301 Permanent / 302 Temporary)
- "Test Redirect" button that verifies the target URL exists
- Duplicate detection (warn if source path already has a redirect)

### 5.3 404 Error Tracking (app.errors.tsx)
**Purpose**: Show all detected 404 errors and help fix them.

**How 404s Are Detected**:
1. **Theme App Extension** (preferred): Inject a small script via Shopify's theme app extension that pings our API when a 404 page loads
2. **Proactive Webhook Tracking**: Listen to `PRODUCTS_DELETE` and `COLLECTIONS_DELETE` webhooks to create 404 entries BEFORE customers hit them
3. **Manual Import**: Let merchants paste URLs or import from Google Search Console

**UI Components**:
- **IndexTable**: Path, Hit Count, First Seen, Last Seen, Status, AI Suggestion, Actions
- **Status Badges**: Unresolved (red), Resolved (green), Ignored (gray), Auto-Resolved (blue)
- **Quick Fix Button**: Opens a modal with:
  - AI-suggested redirect target with confidence score
  - Manual path input with autocomplete
  - "Ignore" option (mark as not needing a redirect)
- **Bulk Fix**: Select multiple 404s → "Fix with AI" (auto-apply AI suggestions) or "Fix with Rule"
- **Filters**: By status, date range, hit count threshold, group (products/collections/pages)

### 5.4 Redirect Rules / Patterns (app.rules.tsx)
**Purpose**: Create pattern-based rules that auto-redirect matching URLs.

**Rule Types**:
1. **Wildcard**: `/products/*.html` → `/products/:match` (the `*` captures a slug)
2. **Prefix**: `/old-blog/` → `/blog/` (any URL starting with prefix gets rewritten)
3. **Regex**: Advanced pattern matching for power users (Pro+ plan only)

**Pre-built Migration Templates** (app.migration.tsx):
- **WooCommerce → Shopify**: `/product/` → `/products/`, `/product-category/` → `/collections/`
- **Magento → Shopify**: `/catalog/product/view/id/` → `/products/`, `.html` suffix removal
- **BigCommerce → Shopify**: `/shop/` → `/products/`
- **Shopware → Shopify**: Common Shopware URL patterns
- **Custom**: Build your own source → target pattern

**Rule Matching Logic** (server-side):
```
When a new 404 is detected:
  1. Check all active rules (ordered by priority)
  2. If a rule matches the 404 path:
     a. Generate the target URL from the pattern
     b. Verify target exists in the store
     c. Create a Shopify redirect via API
     d. Mark the 404 as AUTO_RESOLVED
     e. Log the activity
  3. If no rule matches:
     a. Run AI suggestion (if enabled and plan allows)
     b. Store as UNRESOLVED for manual review
```

### 5.5 Bulk Import (app.import.tsx)
**Purpose**: Upload CSV files to create redirects in bulk.

**CSV Format**:
```csv
source_path,target_path,redirect_type
/old-page,/new-page,301
/blog/old-post,/blog/new-post,301
```

**Features**:
- Drag & drop CSV upload
- Preview first 10 rows before importing
- Validation (check for duplicates, invalid paths, circular redirects)
- Progress bar for large imports
- Background processing via job queue for files with 100+ rows
- Error report after completion (downloadable CSV of failed rows with reasons)
- Support for Shopify's native redirect export format

### 5.6 AI-Powered Smart Suggestions
**Purpose**: Automatically suggest the best redirect target for 404 URLs.

**How It Works**:
```
1. Parse the 404 URL slug (e.g., /products/blue-summer-dress-2023)
2. Extract keywords: ["blue", "summer", "dress", "2023"]
3. Query store's products, collections, and pages via Shopify API
4. Send to OpenAI GPT-4o-mini:
   - System: "You are a Shopify SEO expert. Given a broken URL and a list of 
     available store pages, suggest the BEST redirect target that preserves 
     search intent and SEO value. Return JSON with target_path and confidence."
   - User: "Broken URL: /products/blue-summer-dress-2023
     Available pages: [list of product handles, collection handles, page handles]"
5. Parse response → store suggestion with confidence score
6. If auto-redirect enabled AND confidence > 0.8 → create redirect automatically
7. If confidence < 0.8 → show suggestion for manual review
```

**Plan Limits**:
- FREE: 10 AI suggestions/month
- PRO: 100 AI suggestions/month
- BUSINESS: Unlimited AI suggestions

### 5.7 Analytics Dashboard (app.analytics.tsx)
**Purpose**: Visual insights into redirect performance and SEO health.

**Charts & Metrics**:
- **404s Over Time**: Line chart (daily/weekly/monthly)
- **Redirects Created Over Time**: Bar chart
- **Top Hit Redirects**: Table of most-used redirects
- **404 Sources**: Pie chart (products vs collections vs pages vs other)
- **Redirect Hit Rate**: How many redirects are actually being used
- **SEO Health Score**: Calculated as `(resolved_404s / total_404s) * 100`
- **Bot vs Human Traffic**: Breakdown of 404 hits by user agent

### 5.8 Settings (app.settings.tsx)
- **Notification Settings**: Email address, frequency (realtime/daily/weekly)
- **Auto-Redirect**: Enable/disable automatic redirect creation from rules
- **AI Auto-Fix**: Enable/disable auto-applying AI suggestions above confidence threshold
- **Confidence Threshold**: Slider for AI auto-fix threshold (default 0.8)
- **404 Ignore Patterns**: Paths to never track (e.g., `/wp-admin/*`, `/favicon.ico`, `*.map`)
- **Custom 404 Page**: Toggle to show a branded 404 page with search and popular products
- **Data Management**: Export all data, delete all 404s, reset analytics

---

## 6. PRICING & BILLING

### Plan Structure (Shopify Billing API)

| Feature | FREE | PRO ($7.99/mo) | BUSINESS ($29.99/mo) |
|---------|------|-----------------|----------------------|
| Monthly Tracked 404s | 50 | Unlimited | Unlimited |
| Manual Redirects | Unlimited | Unlimited | Unlimited |
| Bulk CSV Import | ✅ | ✅ | ✅ |
| Basic Redirect Rules | 3 rules | Unlimited | Unlimited |
| Wildcard Patterns | ❌ | ✅ | ✅ |
| Regex Patterns | ❌ | ❌ | ✅ |
| AI Suggestions | 10/month | 100/month | Unlimited |
| AI Auto-Fix | ❌ | ✅ | ✅ |
| Analytics Dashboard | Basic | Full | Full |
| Email Notifications | Daily digest | Realtime + Daily | Realtime + Daily |
| Migration Wizard | ❌ | ✅ | ✅ |
| Google Search Console Import | ❌ | ✅ | ✅ |
| Priority Support | ❌ | ❌ | ✅ |
| Custom 404 Page | ❌ | ❌ | ✅ |

### Billing Implementation
```typescript
// Use Shopify GraphQL to create subscriptions
const SUBSCRIBE_MUTATION = `
  mutation AppSubscriptionCreate($name: String!, $lineItems: [AppSubscriptionLineItemInput!]!, $returnUrl: URL!, $test: Boolean) {
    appSubscriptionCreate(name: $name, lineItems: $lineItems, returnUrl: $returnUrl, test: $test) {
      appSubscription { id }
      confirmationUrl
      userErrors { field message }
    }
  }
`;

// Recurring charge line item
const lineItem = {
  plan: {
    appRecurringPricingDetails: {
      price: { amount: 7.99, currencyCode: "USD" },
      interval: "EVERY_30_DAYS"
    }
  }
};
```

Also offer **annual billing** with ~17% discount:
- PRO Annual: $79.99/year (save $15.89)
- BUSINESS Annual: $299.99/year (save $59.89)

---

## 7. SHOPIFY API INTEGRATION

### URL Redirects API
```typescript
// Create a redirect via Shopify Admin REST API
// POST /admin/api/2024-10/redirects.json
const createRedirect = async (admin: AdminApiContext, sourcePath: string, targetPath: string) => {
  const response = await admin.rest.post({
    path: "redirects",
    data: {
      redirect: {
        path: sourcePath,
        target: targetPath
      }
    }
  });
  return response.body.redirect;
};

// List redirects (with pagination)
// GET /admin/api/2024-10/redirects.json?limit=250
const listRedirects = async (admin: AdminApiContext) => {
  const response = await admin.rest.get({ path: "redirects", query: { limit: 250 } });
  return response.body.redirects;
};

// Delete a redirect
// DELETE /admin/api/2024-10/redirects/{id}.json
const deleteRedirect = async (admin: AdminApiContext, id: number) => {
  await admin.rest.delete({ path: `redirects/${id}` });
};

// Count total redirects
// GET /admin/api/2024-10/redirects/count.json
```

### Webhook Registration
```typescript
// Register webhooks in app config (shopify.app.toml)
// [webhooks]
// api_version = "2024-10"
//
// [[webhooks.subscriptions]]
// topics = ["products/delete", "products/update", "collections/delete", "app/uninstalled"]
// uri = "/webhooks"
```

### Theme App Extension (404 Tracking Script)
```liquid
<!-- extensions/theme-404-tracker/blocks/tracker.liquid -->
{% if template == '404' %}
<script>
  (function() {
    fetch('{{ shop.url }}/apps/redirect-genius/api/track-404', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: window.location.pathname,
        referrer: document.referrer,
        userAgent: navigator.userAgent,
        timestamp: new Date().toISOString()
      })
    }).catch(function() {});
  })();
</script>
{% endif %}
```

---

## 8. KEY IMPLEMENTATION DETAILS

### 404 Tracking Endpoint (App Proxy)
```typescript
// app/routes/api.track-404.tsx
export const action = async ({ request }: ActionFunctionArgs) => {
  const body = await request.json();
  const { path, referrer, userAgent, timestamp } = body;
  
  // Get shop from app proxy headers
  const shop = request.headers.get("X-Shopify-Shop-Domain");
  if (!shop) return json({ error: "Unauthorized" }, { status: 401 });
  
  const store = await db.store.findUnique({ where: { shopDomain: shop } });
  if (!store) return json({ error: "Store not found" }, { status: 404 });
  
  // Check plan limits
  if (store.plan === "FREE" && store.tracked404sThisMonth >= 50) {
    return json({ error: "Plan limit reached" }, { status: 429 });
  }
  
  // Check ignore patterns
  const ignorePatterns = ["/wp-admin", "/favicon.ico", "/.env", "/xmlrpc.php"];
  if (ignorePatterns.some(p => path.startsWith(p))) {
    return json({ ignored: true });
  }
  
  // Upsert 404 error
  const error404 = await db.error404.upsert({
    where: { storeId_path: { storeId: store.id, path } },
    create: {
      storeId: store.id,
      path,
      hitCount: 1,
      referrers: referrer ? [referrer] : [],
      userAgents: userAgent ? [userAgent] : [],
      group: categorizeUrl(path), // "products", "collections", "pages", "other"
    },
    update: {
      hitCount: { increment: 1 },
      lastSeenAt: new Date(),
      // Append referrer/userAgent to arrays (deduplicated)
    }
  });
  
  // Increment monthly counter
  await db.store.update({
    where: { id: store.id },
    data: { tracked404sThisMonth: { increment: 1 } }
  });
  
  // Try to auto-resolve with rules
  await tryAutoResolve(store, error404);
  
  return json({ tracked: true });
};
```

### AI Suggestion Function
```typescript
async function getAiRedirectSuggestion(
  store: Store, 
  brokenPath: string
): Promise<{ targetPath: string; confidence: number }> {
  
  // 1. Get store's available paths
  const products = await getStoreProducts(store); // handles only
  const collections = await getStoreCollections(store);
  const pages = await getStorePages(store);
  
  const availablePaths = [
    ...products.map(p => `/products/${p.handle}`),
    ...collections.map(c => `/collections/${c.handle}`),
    ...pages.map(p => `/pages/${p.handle}`),
    "/" // Homepage as fallback
  ];
  
  // 2. Call OpenAI
  const response = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: `You are a Shopify SEO expert. Given a broken URL path and available store pages, suggest the BEST redirect target. Consider:
- URL slug keywords and their semantic meaning
- Product/collection name similarity
- Preserve search intent
- Prefer specific matches over generic ones
- Only suggest homepage "/" as last resort

Respond with JSON: { "target_path": "/path", "confidence": 0.0-1.0, "reasoning": "brief explanation" }`
      },
      {
        role: "user",
        content: `Broken URL: ${brokenPath}\n\nAvailable pages:\n${availablePaths.join("\n")}`
      }
    ],
    max_tokens: 200,
    temperature: 0.1
  });
  
  const result = JSON.parse(response.choices[0].message.content);
  return { targetPath: result.target_path, confidence: result.confidence };
}
```

### Wildcard Pattern Matching
```typescript
function matchWildcardRule(
  path: string, 
  rule: RedirectRule
): { matched: boolean; targetPath: string | null } {
  
  if (rule.matchType === "WILDCARD") {
    // Convert wildcard to regex: /products/*.html → /products/(.+)\.html
    const regexStr = rule.sourcePattern
      .replace(/\*/g, "(.+)")
      .replace(/\./g, "\\.");
    const regex = new RegExp(`^${regexStr}$`);
    const match = path.match(regex);
    
    if (match) {
      let target = rule.targetPattern;
      // Replace :match with captured group
      match.slice(1).forEach((captured, i) => {
        target = target.replace(`:match`, captured);
        target = target.replace(`:${i + 1}`, captured);
      });
      return { matched: true, targetPath: target };
    }
  }
  
  if (rule.matchType === "PREFIX") {
    if (path.startsWith(rule.sourcePattern)) {
      const remainder = path.slice(rule.sourcePattern.length);
      const target = rule.targetPattern + remainder;
      return { matched: true, targetPath: target };
    }
  }
  
  if (rule.matchType === "REGEX") {
    try {
      const regex = new RegExp(rule.sourcePattern);
      const match = path.match(regex);
      if (match) {
        let target = rule.targetPattern;
        match.slice(1).forEach((captured, i) => {
          target = target.replace(`$${i + 1}`, captured);
        });
        return { matched: true, targetPath: target };
      }
    } catch (e) {
      // Invalid regex, skip
    }
  }
  
  return { matched: false, targetPath: null };
}
```

---

## 9. THEME APP EXTENSION

### For 404 Tracking
Create a Shopify Theme App Extension that injects the tracking script only on 404 pages.

```toml
# extensions/redirect-genius-tracker/shopify.extension.toml
api_version = "2024-10"

[[extensions]]
type = "theme"
name = "RedirectGenius 404 Tracker"
handle = "redirect-genius-tracker"

  [[extensions.blocks]]
  template = "404"
  name = "404 Tracker"
  target = "body"
```

### Optional: Custom 404 Page (Business Plan)
A theme app block that replaces the default 404 page with a branded one showing search and popular products.

---

## 10. APP PROXY CONFIGURATION

```toml
# In shopify.app.toml
[app_proxy]
url = "https://your-app-url.fly.dev/api"
subpath = "redirect-genius"
prefix = "apps"
```

This allows the storefront to call:
`https://store.myshopify.com/apps/redirect-genius/api/track-404`

---

## 11. BACKGROUND JOBS

Use BullMQ with Redis for:

1. **Bulk Import Processing**: Parse CSV, validate rows, create redirects in batches of 50
2. **AI Suggestion Batch**: Run AI suggestions for all unresolved 404s (nightly or on-demand)
3. **Email Digest**: Compile and send daily/weekly 404 summary emails
4. **Monthly Usage Reset**: Reset `tracked404sThisMonth` counter on billing cycle
5. **Redirect Sync**: Periodically sync app's redirect database with Shopify's native redirects
6. **Store Scan**: Crawl store sitemap to proactively find broken internal links (Business plan)

---

## 12. EMAIL NOTIFICATIONS

### Templates Needed:
1. **New 404 Alert** (realtime): "A new broken link was detected: /products/old-item"
2. **Daily Digest**: Summary of 404s detected today, redirects created, SEO health score
3. **Weekly Report**: Week-over-week trends, top 404s, recommendations
4. **Import Complete**: "Your bulk import of 500 redirects is complete. 495 succeeded, 5 failed."
5. **Plan Limit Warning**: "You've used 45 of 50 free 404 tracking slots this month."

---

## 13. SHOPIFY APP STORE LISTING

### App Name
**RedirectGenius AI** — Smart 404 & 301 URL Redirect Manager

### Tagline
Fix broken links, protect SEO rankings & manage 301 redirects with AI-powered automation.

### Key Features for Listing
- Detect and fix 404 broken links in real-time to protect SEO search rankings
- AI-powered smart redirect suggestions that match broken URLs to the best pages
- Create wildcard pattern rules to auto-redirect entire URL structures
- One-click migration wizard for WooCommerce, Magento, BigCommerce imports
- Upload unlimited 301 redirects via CSV for fast bulk migrations
- Visual analytics dashboard with SEO health score and redirect performance

### Categories
- SEO
- Site optimization

### Tags/Features to Select
- Broken links, Redirects, 404 pages, URL optimization, Automations
- Bulk editing, AI generation
- Analytics, Reporting, Tracking, Link analysis

---

## 14. DEVELOPMENT ORDER (Build Sequence)

Build in this order for fastest path to MVP:

### Phase 1: Foundation (Week 1)
1. Scaffold Remix app with Shopify CLI
2. Set up Prisma schema + database
3. OAuth + session management
4. Basic store settings page
5. Shopify Billing API integration (free + paid plans)

### Phase 2: Core Redirects (Week 2)
6. Redirect CRUD (create, read, update, delete)
7. Sync with Shopify Redirects API
8. Redirect list with search, filter, pagination
9. Live path suggestions (autocomplete from store data)
10. Duplicate + circular redirect detection

### Phase 3: 404 Detection (Week 3)
11. Theme App Extension for 404 tracking
12. App Proxy endpoint for receiving 404 data
13. 404 error list page with status management
14. Webhook handlers (product/collection delete → proactive 404)
15. Ignore patterns for junk URLs

### Phase 4: Automation (Week 4)
16. Redirect rules engine (wildcard + prefix matching)
17. Migration wizard with pre-built templates
18. Bulk CSV import with validation + background processing
19. Auto-resolve 404s using rules

### Phase 5: AI & Analytics (Week 5)
20. OpenAI integration for smart redirect suggestions
21. AI auto-fix flow with confidence threshold
22. Analytics dashboard with charts
23. Email notification system (digests + alerts)

### Phase 6: Polish & Launch (Week 6)
24. Settings page (all configurations)
25. Onboarding flow for new installs
26. Error handling + edge cases
27. Performance optimization
28. App Store listing + screenshots
29. Submit for Shopify review

---

## 15. IMPORTANT NOTES FOR CLAUDE

1. **Always use Polaris components** — never custom UI for standard elements. Use `Page`, `Layout`, `Card`, `IndexTable`, `ResourceList`, `Modal`, `Banner`, `Badge`, `Button`, `TextField`, `Select`, `Autocomplete`, etc.

2. **Follow Shopify's App Design Guidelines** — embedded apps must look native. No custom headers, no external CSS frameworks.

3. **Use Remix conventions** — loaders for GET data, actions for mutations, proper form handling.

4. **Error handling everywhere** — every API call, every database query, every webhook should have try/catch with meaningful error messages.

5. **Rate limiting** — Shopify API has rate limits (REST: 2 requests/second, GraphQL: 1000 cost/second). Use throttling for bulk operations.

6. **Test mode for billing** — always include `test: true` parameter during development.

7. **GDPR compliance** — implement mandatory webhooks: `customers/data_request`, `customers/redact`, `shop/redact`.

8. **Aim for "Built for Shopify" badge** — follow all requirements: theme app extensions (no script tags), session tokens, proper webhook handling, app proxy instead of external API calls.

9. **TypeScript strict mode** — use proper types for all Shopify API responses and Prisma models.

10. **The app should work immediately on install** — set up webhooks automatically, start tracking 404s right away, provide value before asking to upgrade.

---

## END OF PROMPT

Feed this entire document to Claude and say: "Build this Shopify app step by step, starting with Phase 1. Create each file with full implementation code."
