# RedirectGenius AI — Shopify App

A full-stack Shopify embedded app that manages 404 errors and URL redirects with AI-powered suggestions. Built with Remix, Polaris, Prisma, and OpenAI.

---

## Table of Contents

1. [What the App Does](#what-the-app-does)
2. [Tech Stack](#tech-stack)
3. [Project Structure](#project-structure)
4. [Database Schema](#database-schema)
5. [Authentication & Shopify Integration](#authentication--shopify-integration)
6. [Route Architecture](#route-architecture)
7. [Feature Deep-Dives](#feature-deep-dives)
   - [Dashboard](#dashboard)
   - [Redirects Manager](#redirects-manager)
   - [404 Error Tracker](#404-error-tracker)
   - [Redirect Rules Engine](#redirect-rules-engine)
   - [Bulk Import](#bulk-import)
   - [Migration Wizard](#migration-wizard)
   - [Analytics](#analytics)
   - [Settings](#settings)
   - [Billing & Plans](#billing--plans)
8. [AI System](#ai-system)
9. [Rules Engine](#rules-engine)
10. [Shopify API Integration](#shopify-api-integration)
11. [Webhooks](#webhooks)
12. [Theme Extension — 404 Tracker](#theme-extension--404-tracker)
13. [Navigation Implementation](#navigation-implementation)
14. [Key Implementation Decisions](#key-implementation-decisions)
15. [Dev Commands](#dev-commands)
16. [Environment Variables](#environment-variables)
17. [Deployment](#deployment)
18. [Known Bugs Fixed During Development](#known-bugs-fixed-during-development)

---

## What the App Does

RedirectGenius AI gives Shopify merchants a full redirect management system inside the Shopify admin:

- **Tracks 404 errors** in real time via a theme app extension that calls an app proxy endpoint
- **Creates and manages redirects** (301/302) that are synced to Shopify's native redirect system via GraphQL
- **AI-powered suggestions** use GPT-4o-mini to analyze a broken URL and suggest the best destination from the store's actual pages
- **Pattern-based rules** automatically create redirects when new 404s match configured patterns (wildcard, prefix, exact, regex)
- **Bulk CSV import** for migrating redirects from other platforms
- **Migration wizard** with one-click templates for WooCommerce, Magento, BigCommerce, and Shopware
- **SEO health score** based on what percentage of 404s have been resolved
- **Billing** with three plans (Free, Pro $7.99/mo, Business $29.99/mo) using Shopify's Billing API

---

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | Shopify Remix App (Vite + TypeScript) |
| UI | Shopify Polaris v13.9.5 |
| Shopify SDK | `@shopify/shopify-app-remix` v3.8.5 |
| App Bridge | `@shopify/app-bridge-react` v4 (embedded auth) |
| Database ORM | Prisma |
| Database (dev) | SQLite (`prisma/dev.db`) |
| Database (prod) | PostgreSQL |
| AI | OpenAI `gpt-4o-mini` via `openai` npm package |
| Session Storage | `@shopify/shopify-app-session-storage-prisma` |
| Dev Tunnel | Cloudflare (via custom `scripts/dev.mjs`) |

---

## Project Structure

```
app/
├── root.tsx                    # HTML shell (Meta, Links, Scripts, Outlet)
├── db.server.ts                # Prisma client singleton
├── shopify.server.ts           # shopifyApp() config + auth exports
├── entry.client.tsx            # React hydration entry point
├── entry.server.tsx            # Remix SSR handler + CSP headers
│
├── routes/
│   ├── app.tsx                 # Parent layout: AppProvider + NavMenu + Outlet
│   ├── app._index.tsx          # Dashboard (/app)
│   ├── app.redirects.tsx       # Redirect list (/app/redirects)
│   ├── app.redirects_.new.tsx  # Create redirect form (/app/redirects/new)
│   ├── app.redirects_.$id.tsx  # Edit/delete redirect (/app/redirects/:id)
│   ├── app.errors.tsx          # 404 error list (/app/errors)
│   ├── app.errors_.$id.tsx     # 404 detail + AI fix (/app/errors/:id)
│   ├── app.rules.tsx           # Rules list (/app/rules)
│   ├── app.rules_.new.tsx      # Create rule form (/app/rules/new)
│   ├── app.rules_.$id.tsx      # Edit rule (/app/rules/:id)
│   ├── app.import.tsx          # CSV bulk import (/app/import)
│   ├── app.migration.tsx       # Migration wizard (/app/migration)
│   ├── app.analytics.tsx       # Analytics dashboard (/app/analytics)
│   ├── app.settings.tsx        # App settings (/app/settings)
│   ├── app.billing.tsx         # Billing & plans (/app/billing)
│   ├── api.track-404.tsx       # App proxy endpoint — receives 404 events
│   ├── api.ai-suggest.tsx      # AI suggestion API (plan-gated)
│   ├── api.export.tsx          # CSV export endpoint
│   ├── webhooks.tsx            # Shopify webhook handler (GDPR + product/collection delete)
│   ├── auth.$.tsx              # OAuth callback handler
│   ├── auth.login/route.tsx    # Login page
│   └── _index.tsx              # Root redirect → /app
│
├── lib/
│   ├── ai.server.ts            # OpenAI integration, batch AI, auto-fix logic
│   ├── rules.server.ts         # matchRule(), tryAutoResolve(), categorizeUrl()
│   ├── shopify-api.server.ts   # GraphQL: create/delete redirects, fetch store paths
│   ├── store.server.ts         # upsertStore(), check404Limit(), logActivity()
│   └── navigate.ts             # Navigation note (use useNavigate from Remix)
│
extensions/
└── redirect-genius-tracker/    # Theme app extension
    ├── blocks/404-tracker.liquid    # Liquid block that fires on 404 pages
    ├── templates/404.json           # 404 page template
    └── assets/tracker.js            # JS that calls the app proxy

prisma/
├── schema.prisma               # Database schema
└── migrations/                 # Migration files

scripts/
└── dev.mjs                     # Custom dev runner: tunnel + Vite + Shopify CLI

shopify.app.toml                # App config: scopes, webhooks, app proxy, URLs
```

---

## Database Schema

Six models in Prisma (SQLite in dev, PostgreSQL in prod). All enum-like values are stored as `String` fields for SQLite compatibility.

### Session
Standard Shopify session storage. Managed entirely by `@shopify/shopify-app-session-storage-prisma`. Fields: `id`, `shop`, `accessToken`, `scope`, `expires`, `isOnline`, `userId`, etc.

### Store
One record per installed merchant. The central model everything else links to.

| Field | Type | Purpose |
|---|---|---|
| `shopDomain` | String (unique) | e.g. `mystore.myshopify.com` |
| `accessToken` | String | Shopify offline token |
| `plan` | String | `FREE`, `PRO`, or `BUSINESS` |
| `planActivatedAt` | DateTime? | When current plan started |
| `autoRedirectEnabled` | Boolean | Create redirects from rules automatically |
| `aiAutoFixEnabled` | Boolean | Auto-apply AI suggestions above threshold |
| `aiConfidenceThreshold` | Float | 0.0–1.0, default 0.8 |
| `emailNotifications` | Boolean | Send email digests |
| `notificationFrequency` | String | `REALTIME`, `DAILY`, `WEEKLY`, `NEVER` |
| `notificationEmail` | String? | Destination for notifications |
| `customPageEnabled` | Boolean | Business plan: custom 404 page |
| `ignorePatterns` | String | JSON array of URL patterns to skip |
| `tracked404sThisMonth` | Int | Usage counter, reset monthly |
| `aiSuggestionsUsed` | Int | AI quota counter |

### Redirect
One record per redirect rule synced to Shopify.

| Field | Type | Purpose |
|---|---|---|
| `shopifyRedirectId` | String? (unique) | Shopify's GID for the redirect |
| `sourcePath` | String | e.g. `/old-product` |
| `targetPath` | String | e.g. `/products/new-product` |
| `redirectType` | String | `PERMANENT` (301) or `TEMPORARY` (302) |
| `createdBy` | String | `MANUAL`, `AI`, `RULE`, `BULK_IMPORT`, `PROACTIVE`, `WEBHOOK` |
| `hitCount` | Int | How many times this redirect was served |
| `error404Id` | String? | Which 404 error triggered this redirect |
| `ruleId` | String? | Which rule auto-created this redirect |

Unique constraint: `(storeId, sourcePath)` — one redirect per source path per store.

### Error404
One record per unique 404 path detected in the store.

| Field | Type | Purpose |
|---|---|---|
| `path` | String | The broken URL path |
| `status` | String | `UNRESOLVED`, `RESOLVED`, `IGNORED`, `AUTO_RESOLVED` |
| `hitCount` | Int | How many times this 404 was hit |
| `firstSeenAt` / `lastSeenAt` | DateTime | Timestamps |
| `referrers` | String | JSON array of referring URLs |
| `userAgents` | String | JSON array of user agent strings |
| `aiSuggestedTarget` | String? | Best redirect target suggested by AI |
| `aiConfidence` | Float? | 0.0–1.0 confidence score |
| `resolvedAt` | DateTime? | When it was fixed |
| `resolvedBy` | String? | `MANUAL`, `AI`, `RULE`, `WEBHOOK` |
| `group` | String? | `products`, `collections`, `pages`, `other` |

Unique constraint: `(storeId, path)` — deduplication; repeated hits just increment `hitCount`.

### RedirectRule
Pattern-based rules that auto-create redirects when new 404s match.

| Field | Type | Purpose |
|---|---|---|
| `name` | String | Human-readable label |
| `sourcePattern` | String | e.g. `/products/*.html` |
| `targetPattern` | String | e.g. `/products/:match` |
| `matchType` | String | `WILDCARD`, `PREFIX`, `EXACT`, `REGEX` |
| `priority` | Int | Higher = checked first (0–100) |
| `isActive` | Boolean | Toggle without deleting |
| `matchCount` | Int | How many 404s this rule has resolved |

Free plan: max 3 rules. Pro/Business: unlimited.

### ImportJob
Tracks the status of CSV bulk import operations.

| Field | Purpose |
|---|---|
| `fileName` | Original CSV filename |
| `status` | `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED` |
| `totalRows` / `processedRows` | Progress tracking |
| `successCount` / `errorCount` | Result summary |
| `errors` | JSON array of row-level error messages |

### ActivityLog
Append-only event log for every significant action. Used by the dashboard activity feed and analytics.

Event types: `redirect_created`, `redirect_deleted`, `404_detected`, `404_resolved`, `404_ignored`, `rule_matched`, `rule_created`, `import_completed`, `webhook_product_deleted`, `webhook_collection_deleted`, `migration_wizard_used`.

---

## Authentication & Shopify Integration

### Config (`app/shopify.server.ts`)

```typescript
shopifyApp({
  apiKey: process.env.SHOPIFY_API_KEY,
  apiSecretKey: process.env.SHOPIFY_API_SECRET,
  apiVersion: ApiVersion.October24,
  scopes: process.env.SCOPES?.split(","),
  appUrl: process.env.SHOPIFY_APP_URL,
  authPathPrefix: "/auth",
  sessionStorage: new PrismaSessionStorage(db),
  distribution: AppDistribution.AppStore,
  future: {
    unstable_newEmbeddedAuthStrategy: true,  // App Bridge v4 token exchange
  },
})
```

**`unstable_newEmbeddedAuthStrategy: true`** — Uses App Bridge v4's session token flow instead of traditional cookie-based OAuth redirects. The embedded app exchanges session tokens with the Shopify admin parent frame via postMessage and uses them for every server request.

### How authentication works per request

Every route loader and action calls `authenticate.admin(request)` as the first line. This:
1. Validates the session token from the `Authorization: Bearer` header (injected by App Bridge for client-side Remix fetches)
2. Looks up the session in Prisma by shop domain
3. Returns `{ admin, session }` where `session.shop` is the store's domain

If auth fails, it throws a `Response` (302) redirect which `boundary.error()` handles.

### Route: `app.tsx` (parent layout)

Every `/app/*` route is wrapped by `app.tsx`. Its loader:
- Calls `authenticate.admin(request)`
- Ensures a `Store` record exists in the DB for this merchant (creates one if first install)
- Returns the `apiKey` for the client-side `AppProvider`

The `App` component renders:
```tsx
<AppProvider isEmbeddedApp apiKey={apiKey}>
  <NavMenu>...</NavMenu>
  <Outlet />  ← all child routes render here
</AppProvider>
```

---

## Route Architecture

### Remix flat file routing — dot vs underscore convention

In Remix v2, dots in filenames create parent-child nesting. A file named `app.redirects.new.tsx` would be a **child** of `app.redirects.tsx`, meaning:
- Both loaders run on every navigation to `/app/redirects/new`
- The child component renders inside the parent's `<Outlet />`
- Without `<Outlet />` in the parent, the child never renders

**This app uses the trailing underscore (`_`) convention to break nesting for form/detail pages:**

| File | URL | Nested under |
|---|---|---|
| `app.redirects.tsx` | `/app/redirects` | `app.tsx` |
| `app.redirects_.new.tsx` | `/app/redirects/new` | `app.tsx` only ✓ |
| `app.redirects_.$id.tsx` | `/app/redirects/:id` | `app.tsx` only ✓ |
| `app.rules.tsx` | `/app/rules` | `app.tsx` |
| `app.rules_.new.tsx` | `/app/rules/new` | `app.tsx` only ✓ |
| `app.rules_.$id.tsx` | `/app/rules/:id` | `app.tsx` only ✓ |
| `app.errors.tsx` | `/app/errors` | `app.tsx` |
| `app.errors_.$id.tsx` | `/app/errors/:id` | `app.tsx` only ✓ |

**Why this matters:** Without underscores, navigating to `/app/rules/new` would run 3 loaders simultaneously (`app.tsx`, `app.rules.tsx`, `app.rules_.new.tsx`), causing triple concurrent `authenticate.admin()` calls which breaks `unstable_newEmbeddedAuthStrategy` and creates infinite reload loops.

With underscores, only 2 loaders run: `app.tsx` + the specific route.

---

## Feature Deep-Dives

### Dashboard

**Route:** `app._index.tsx` → `/app`

**Loader fetches (parallel via `Promise.all`):**
- Total active redirects count
- Unresolved 404 count
- Top 10 unresolved 404s (by hit count) with AI suggestions
- Last 8 activity log entries
- Redirects created this month count
- SEO health score = `(resolved / total) * 100`

**UI sections:**
1. **Plan banner** — shows Free plan 404 quota (50/month) with upgrade CTA
2. **4 stat cards** — Active Redirects, Unresolved 404s, Redirects This Month, SEO Health Score (color-coded: green ≥80%, yellow ≥50%, red <50%)
3. **Recent 404 errors table** — Path, Hits, First Seen, AI Suggestion, Fix button
4. **Activity feed** — timestamped list of recent events with `timeAgo()` helper
5. **Quick actions** — buttons for Create Redirect, Upload CSV, Migration Wizard, View Errors, Manage Rules

---

### Redirects Manager

**Routes:** `app.redirects.tsx` (list), `app.redirects_.new.tsx` (create), `app.redirects_.$id.tsx` (edit/delete)

#### List page (`app.redirects.tsx`)
- **Server-side pagination** — 50 redirects per page with page/total tracking
- **Search** — filters by `sourcePath` OR `targetPath` (Prisma `contains`)
- **Filters** — redirect type (301/302), created-by source (Manual/AI/Rule/Import), status (Active/Inactive)
- **IndexTable** — Polaris table with bulk selection
- **Bulk actions** — Delete selected (with confirmation modal), Activate selected, Deactivate selected
- **Row click** → navigates to edit page
- All URL params persist as query strings (search, filter, page)

#### Create page (`app.redirects_.new.tsx`)
- `sourcePath` text field with validation: required, must start with `/`
- `targetPath` Autocomplete field: fetches all store pages/products/collections from Shopify GraphQL and shows them as suggestions
- `redirectType` Select: 301 Permanent or 302 Temporary
- Duplicate detection: checks DB for existing redirect with same `storeId + sourcePath`
- On success: creates in Shopify via GraphQL, saves to DB, logs activity, redirects to list
- Error display for: empty fields, invalid paths, circular redirects, Shopify "path taken" error

#### Edit page (`app.redirects_.$id.tsx`)
- Pre-populated form with current redirect data
- Can change `sourcePath`, `targetPath`, `redirectType`, `isActive`
- Sync with Shopify: updates Shopify redirect if `shopifyRedirectId` exists
- Delete: removes from Shopify + DB with confirmation modal
- Shows metadata: hit count, last hit, created by, creation date

---

### 404 Error Tracker

**Routes:** `app.errors.tsx` (list), `app.errors_.$id.tsx` (detail + fix)

#### List page (`app.errors.tsx`)
- **Filters** — status (Unresolved/Resolved/Ignored/Auto-Resolved), group (products/collections/pages/other)
- **Search** — by path
- **Bulk actions** — Mark as Ignored, Bulk AI Fix (runs AI on all selected unresolved errors), Quick Fix modal (create redirect for multiple at once)
- **Sort** — by hit count, last seen, first seen
- Quick fix modal: enter source + target once, creates redirects for all selected 404s

#### Detail page (`app.errors_.$id.tsx`)
- Full 404 details: path, status, hit count, first/last seen, referrers, user agents
- AI suggestion panel: shows suggested target + confidence percentage + reasoning
  - "Get AI Suggestion" button calls `getAiSuggestion()` inline
  - "Apply Suggestion" pre-fills the fix form
- Fix form: source path (pre-filled, read-only), target path with autocomplete, redirect type
- On fix: creates Shopify redirect, saves to DB, marks 404 as RESOLVED
- Status management: Ignore button, Mark Resolved button

---

### Redirect Rules Engine

**Routes:** `app.rules.tsx` (list), `app.rules_.new.tsx` (create), `app.rules_.$id.tsx` (edit)

#### How rules work
Rules run automatically when a new 404 is detected (via the app proxy endpoint). Each rule is checked in priority order (highest first). First match wins and creates a redirect.

#### Match types

| Type | Pattern example | How it works |
|---|---|---|
| `WILDCARD` | `/products/*.html` | `*` converted to regex `(.+)`, captured text inserted via `:match` in target |
| `PREFIX` | `/old-blog/` | Path must start with pattern; remainder appended to target |
| `EXACT` | `/old-page` | Exact string match only |
| `REGEX` | `/product/([0-9]+)` | Full JS regex; capture groups mapped to `$1`, `$2` etc. in target |

Regex is Business plan only. Free plan: max 3 rules total.

#### Create/Edit form (`app.rules_.new.tsx`)
- Rule name + optional description
- Match type selector with live examples in a Banner
- Source/target pattern fields with per-type placeholder examples
- Priority slider (0–100)
- Active checkbox
- **Test panel** — enter any URL path, click Test, server runs `matchRule()` and returns match/no-match result immediately (via `intent: "test"` action)
- **Migration templates sidebar** — click a preset (WooCommerce Products, Magento .html, etc.) to auto-fill fields
- Link to Migration Wizard for guided bulk setup

#### `matchRule()` function (`app/lib/rules.server.ts`)
Pure function. Takes a path string and a rule object. Returns `{ matched: boolean, targetPath: string | null }`.

Wildcard implementation:
1. Escape all regex special chars in the source pattern (except `*`)
2. Replace `\*` with `(.+)` capture group
3. Wrap in `^...$` anchors
4. Match path, replace `:match` and `:1`, `:2` etc. in target with captured groups

#### `tryAutoResolve()` function
Called by the app proxy when a new 404 is detected. Iterates active rules in priority order, calls `matchRule()` for each. On first match:
1. Checks DB for duplicate redirect
2. Creates redirect in Shopify via GraphQL
3. Saves to DB with `createdBy: "RULE"`
4. Marks 404 as `AUTO_RESOLVED`
5. Increments rule's `matchCount` and `lastMatchAt`
6. Logs activity

---

### Bulk Import

**Route:** `app.import.tsx` → `/app/import`

- Polaris `DropZone` for CSV file upload
- **CSV format:** `source_path,target_path,type` (type is optional, defaults to PERMANENT)
- **Preview step:** shows first 10 rows before confirming
- Progress indicator during processing
- Row-level error reporting (duplicate paths, invalid formats)
- Calls `shopifyCreateRedirect()` for each row (with error handling per row)
- Logs `import_completed` activity with success/error counts
- Template download: sample CSV with correct headers

---

### Migration Wizard

**Route:** `app.migration.tsx` → `/app/migration`

One-click platform migration templates. Each template pre-configures a set of redirect rules.

| Platform | Rules included |
|---|---|
| WooCommerce | `/product/*` → `/products/:match`, `/product-category/*` → `/collections/:match`, `/shop/` → `/collections/all` |
| Magento | `/catalog/product/view/id/*` → `/products/:match`, `*.html` → `:match`, `/catalog/category/view/*` → `/collections/:match` |
| BigCommerce | `/shop/*` → `/products/:match`, `/categories/*` → `/collections/:match` |
| Shopware | `/en/detail/*` → `/products/:match`, `/en/cat/*` → `/collections/:match`, `*.html` → `:match` |
| Custom | Opens the Create Rule page |

The action:
1. Finds the selected template
2. Creates each rule in DB (skips rules with names that already exist)
3. Reports how many were created vs skipped
4. Logs `migration_wizard_used` activity

Free plan: applying migration templates is blocked if rule count ≥ 3.

---

### Analytics

**Route:** `app.analytics.tsx` → `/app/analytics`

- SEO health score with trend
- 404 breakdowns by group (products, collections, pages, other)
- Top 10 most-hit 404 paths
- Top 10 most-used redirects
- AI suggestion accuracy stats (how many AI suggestions were accepted)
- Activity log with full event history

---

### Settings

**Route:** `app.settings.tsx` → `/app/settings`

**Email notifications section:**
- Enable/disable notifications toggle
- Notification email address (text field)
- Notification frequency: Real-time, Daily digest, Weekly report, Never

**Automation section:**
- "Auto-create redirects from rules" — toggles `autoRedirectEnabled` on Store
- "AI Auto-Fix" (Pro+) — toggles `aiAutoFixEnabled`; when enabled, shows confidence threshold slider (50–100%)

**Custom 404 page (Business only):**
- Checkbox to enable the theme extension's custom 404 page

**Ignore patterns:**
- Tag input to add URL patterns to skip (supports `*` wildcard)
- Stored as JSON array in `Store.ignorePatterns`
- Default ignored: `/wp-admin/*`, `/favicon.ico`, `/.env`, `/xmlrpc.php`, `/*.map`

**Data management sidebar:**
- Export All Redirects (links to `/api/export`)
- Reset Analytics — deletes all `Error404` and `ActivityLog` records, resets `tracked404sThisMonth` to 0

**Current plan card** with link to billing page.

All settings saved via single POST with `intent: "save_settings"`.

---

### Billing & Plans

**Route:** `app.billing.tsx` → `/app/billing`

#### Three plans

| Plan | Price | Key limits |
|---|---|---|
| Free | $0 | 50 tracked 404s/month, 3 rules, 10 AI suggestions/month |
| Pro | $7.99/month | Unlimited 404s, unlimited rules, wildcard patterns, 100 AI suggestions, AI auto-fix |
| Business | $29.99/month | Everything in Pro + regex patterns, unlimited AI, custom 404 page, priority support |

#### Billing flow (production)
1. Merchant clicks "Upgrade to Pro/Business"
2. Action sends `AppSubscriptionCreate` GraphQL mutation to Shopify Billing API
3. Shopify returns a `confirmationUrl` — server redirects merchant there
4. Merchant approves payment on Shopify
5. Shopify redirects back to `/app/billing?plan=PRO&success=true`
6. Loader detects `?success=true&plan=PRO`, updates `Store.plan` in DB

#### Dev mode bypass
In `NODE_ENV !== "production"`, clicking Upgrade directly updates `Store.plan` in DB without going through Shopify Billing. This allows testing all plan-gated features locally.

#### Cancel / downgrade
- In production: runs `AppSubscriptionCancel` GraphQL mutation for all active subscriptions, then sets `plan: "FREE"` in DB
- In dev: sets `plan: "FREE"` directly

---

## AI System

**File:** `app/lib/ai.server.ts`

### `getAiSuggestion()`

Called when a merchant clicks "Get AI Suggestion" on a 404 detail page, or during batch processing.

**Input:** store object (with plan + usage count), broken path, array of available store paths
**Output:** `{ targetPath, confidence (0–1), reasoning }` or `null` if over quota

**Process:**
1. Checks `store.aiSuggestionsUsed` against plan limit (FREE=10, PRO=100, BUSINESS=∞)
2. Takes up to 200 available paths (to stay within token budget)
3. Sends to OpenAI with a system prompt that instructs it to act as a "Shopify SEO expert"
4. Prompt explicitly tells GPT to prefer semantic matches, preserve search intent, avoid suggesting `/` unless necessary
5. Response format: `{ "target_path": "/...", "confidence": 0.0–1.0, "reasoning": "..." }`
6. Increments `store.aiSuggestionsUsed` counter in DB on success
7. Returns parsed result

**Model:** `gpt-4o-mini` with `response_format: { type: "json_object" }` for structured output, `max_tokens: 200`, `temperature: 0.1` (low randomness for consistency).

### `runBatchAiSuggestions()`

Called via the "Bulk AI Fix" button on the 404 errors list.

1. Fetches up to 50 unresolved 404s without existing AI suggestions
2. Calls `getAiSuggestion()` for each
3. Saves `aiSuggestedTarget` and `aiConfidence` to the `Error404` record
4. If `store.aiAutoFixEnabled` is true AND `suggestion.confidence >= store.aiConfidenceThreshold`:
   - Creates the Shopify redirect via GraphQL
   - Creates the `Redirect` record in DB with `createdBy: "AI"`
   - Marks the 404 as `AUTO_RESOLVED`
5. Returns `{ processed, errors }` counts

### AI limits by plan
```typescript
const AI_LIMITS = { FREE: 10, PRO: 100, BUSINESS: Infinity };
```

---

## Rules Engine

**File:** `app/lib/rules.server.ts`

### Pattern matching (`matchRule`)

**EXACT:** Simple `path === sourcePattern` string comparison.

**PREFIX:** `path.startsWith(sourcePattern)` — appends the remainder to the target.
- Example: source `/old-blog/`, target `/blog/`, path `/old-blog/my-post` → `/blog/my-post`

**WILDCARD:** Converts `*` to a regex capture group.
1. Escape all regex metacharacters in the source pattern
2. Replace `\*` with `(.+)` (any non-empty sequence)
3. Wrap in `^...$` anchors, test against path
4. Replace `:match` and `:1`, `:2` etc. in target with captured text

Example: source `/products/*.html`, target `/products/:match`
- Path `/products/red-shoes.html` → captures `red-shoes` → target `/products/red-shoes`

**REGEX:** Full JavaScript regex. Capture groups map to `$1`, `$2` etc. in the target pattern.
- Business plan only (enforced in action)

### Ignore patterns (`shouldIgnorePath`)

Always-ignored defaults: `/wp-admin`, `/wp-login`, `/favicon.ico`, `/.env`, `/xmlrpc.php`, `/.git`, `/robots.txt`, `/sitemap.xml`

Plus the store's custom ignore patterns from `Store.ignorePatterns` JSON field. Supports:
- Prefix match: `/wp-admin` matches `/wp-admin/anything`
- Wildcard suffix: `/admin*` matches anything starting with `/admin`
- Extension: `*.map` matches any path ending in `.map`

### Auto-resolve flow

Triggered in `api.track-404.tsx` when a new 404 is ingested:
1. Check if path should be ignored
2. Check free plan quota (50/month limit)
3. Upsert the `Error404` record (increment hit count if already exists)
4. If `store.autoRedirectEnabled`, call `tryAutoResolve()`
5. If no rule matched and AI suggestions have room, queue async AI suggestion

---

## Shopify API Integration

**File:** `app/lib/shopify-api.server.ts`

All calls use the `admin.graphql()` method from the authenticated session.

### `shopifyCreateRedirect(admin, sourcePath, targetPath)`
GraphQL `urlRedirectCreate` mutation. Returns the created redirect's GID. Extracts numeric ID from the GID for storage.

### `shopifyDeleteRedirect(admin, redirectId)`
GraphQL `urlRedirectDelete` mutation. Called when a redirect is deleted from the app.

### `shopifyUpdateRedirect(admin, redirectId, sourcePath, targetPath)`
GraphQL `urlRedirectUpdate` mutation. Called when editing an existing redirect.

### `getAllStorePaths(admin)`
Fetches all available destination paths from:
1. Products (`/products/{handle}`)
2. Collections (`/collections/{handle}`)
3. Pages (`/pages/{handle}`)
4. Blogs and blog posts

Returns an array of path strings used by the Autocomplete on the Create Redirect form.

### `shopifyGetRedirectCount(admin)`
Used by analytics to get the total number of Shopify-native redirects.

---

## Webhooks

**Route:** `webhooks.tsx`

Registered in `shopify.app.toml`:

| Topic | Handler |
|---|---|
| `PRODUCTS_DELETE` | Find all 404 errors in the `products` group, attempt to find their redirects, mark those as needing review. Log `webhook_product_deleted`. |
| `COLLECTIONS_DELETE` | Same for collections group. Log `webhook_collection_deleted`. |
| `CUSTOMERS_DATA_REQUEST` | GDPR: Return empty (no PII stored) |
| `CUSTOMERS_REDACT` | GDPR: No-op (no customer PII) |
| `SHOP_REDACT` | GDPR: Delete all store data (Store + cascades to all related records via Prisma `onDelete: Cascade`) |

Webhook handlers call `authenticate.webhook(request)` and must return a 200 quickly. Heavy work is done async if needed.

---

## Theme Extension — 404 Tracker

**Directory:** `extensions/redirect-genius-tracker/`

### How it works

1. A Liquid block (`blocks/404-tracker.liquid`) is included in the store's `404.json` template
2. When a customer hits a 404, the block renders and loads `assets/tracker.js`
3. The JS reads `window.location.pathname` and the Shopify page's referrer
4. It POSTs to the app proxy URL: `https://mystore.myshopify.com/apps/redirect-genius/track`
5. Shopify app proxy forwards the request to `https://your-app.com/api/track-404`
6. The `api.track-404.tsx` route handles it (no auth needed — app proxy validates the request)

### App proxy config (`shopify.app.toml`)
```toml
[[app_proxy]]
url = "https://your-app.com/api"
prefix = "apps"
subpath = "redirect-genius"
```

### `api.track-404.tsx` handler
1. Validates shop using `unauthenticated.public.appProxy(request)`
2. Reads `path`, `referrer`, `userAgent` from request body
3. Checks ignore patterns
4. Checks free plan 404 quota
5. Upserts `Error404` record
6. Calls `tryAutoResolve()` (checks rules)
7. If no rule matched, queues AI suggestion if plan allows

---

## Navigation Implementation

**Rule:** ALL navigation inside the Shopify embedded iframe MUST use Remix's `useNavigate()` hook or `<Link>` from `@remix-run/react`. Never use `window.location`, `window.location.assign`, or `window.open`.

**Why:** Shopify embedded apps run inside a `<iframe>` in the Shopify admin. App Bridge v4 intercepts Remix's client-side `fetch()` calls (used by `navigate()` to load loader data) and injects the `Authorization: Bearer <session-token>` header. Full-page navigations (`window.location`) bypass App Bridge, the request arrives at the server without a session token, and `authenticate.admin()` throws a 302 redirect to OAuth, which loads `accounts.shopify.com` in the iframe — blocked by X-Frame-Options.

**Pattern used in every route:**
```tsx
import { useNavigate } from "@remix-run/react";
const navigate = useNavigate();

// In button handlers:
onAction: () => navigate("/app/redirects/new")
onClick: () => navigate(`/app/redirects/${id}`)
```

The `app/lib/navigate.ts` file exists as a reminder comment only — it does not export any navigation utility.

---

## Key Implementation Decisions

### 1. SQLite for dev, PostgreSQL for prod
Prisma's schema uses SQLite-compatible types. No native enums (Prisma SQLite doesn't support them) — enum-like values stored as `String`. JSON arrays stored as `TEXT` fields with `JSON.parse/stringify`. `shopifyRedirectId` is `String` (not `BigInt`) for SQLite compatibility.

### 2. `unstable_newEmbeddedAuthStrategy: true`
Uses App Bridge v4's token exchange flow. The session token is a short-lived JWT provided by the Shopify admin. The server validates it on every request. No traditional cookie-based OAuth redirects after initial install. This avoids OAuth loops for client-side Remix navigations.

### 3. Route isolation via underscore naming
Sub-routes (form pages, detail pages) use `app.redirects_.new.tsx` naming to opt out of being nested inside `app.redirects.tsx`. This ensures:
- Only 2 loaders run per navigation (app.tsx + the target route)
- No missing `<Outlet />` issues
- Each page is fully self-contained with its own loader, action, and component

### 4. No `<Outlet />` in list routes
`app.redirects.tsx`, `app.rules.tsx`, `app.errors.tsx` are terminal list pages — they do NOT have `<Outlet />` because their sub-routes (form/detail pages) use underscore naming to be standalone.

### 5. Polaris v13 component patterns
- `Layout.Section` variants: only `"oneHalf"`, `"oneThird"`, `"fullWidth"`, or `undefined` (no `"oneQuarter"`)
- For 4-column layouts: `<InlineStack wrap={false}><div style={{ flex: 1 }}>` pattern
- `useIndexResourceState` requires `{ [key: string]: unknown }[]` — cast with `as any[]`
- `Badge` children must be string — use template literals for numbers
- Polaris CSS module import: `import polarisStyles from "...styles.css?url"` needs `// @ts-ignore`

### 6. HMR disabled in Vite
`hmr: false` in `vite.config.ts` — HMR uses `ws://localhost:64999` which is blocked as mixed content inside the Shopify admin HTTPS iframe.

### 7. root.tsx has no server-only imports
`root.tsx` does NOT import from `./shopify.server` or any Prisma/Node.js modules. Those imports crash client bundles. CSP headers are set in `entry.server.tsx` instead.

### 8. Store record created in parent loader
The `Store` DB record is created in `app.tsx`'s loader (the parent layout), not in each individual route. This ensures the store exists for all child routes without duplicate creation logic.

---

## Dev Commands

```bash
# Start everything (Cloudflare tunnel + Vite dev server + Shopify CLI)
npm run dev

# Shopify CLI only (without custom tunnel)
npm run dev:shopify

# Generate Prisma client + run migrations
npm run setup

# Visual database browser
npx prisma studio

# TypeScript type check (zero errors expected)
npx tsc --noEmit

# Push schema changes (dev)
npx prisma db push

# Generate Prisma client after schema changes
npx prisma generate
```

The custom `scripts/dev.mjs` starts:
1. Cloudflare tunnel (pointing to port 3000)
2. Vite dev server on port 3000
3. Shopify CLI on port 59000

---

## Environment Variables

```bash
# Required
SHOPIFY_API_KEY=your_api_key
SHOPIFY_API_SECRET=your_api_secret
SHOPIFY_APP_URL=https://your-tunnel-or-domain.com
SCOPES=write_redirects,read_redirects,read_products,read_script_tags,write_script_tags

# Database
DATABASE_URL=file:./dev.db          # SQLite (dev)
DATABASE_URL=postgresql://...       # PostgreSQL (prod)

# Optional
OPENAI_API_KEY=sk-...              # Required for AI suggestions
SHOP_CUSTOM_DOMAIN=                # For custom Shopify domains
NODE_ENV=development               # Controls billing dev bypass
```

---

## Deployment

**Recommended: Fly.io**

```bash
# 1. Create app in Shopify Partner Dashboard
# 2. Fill .env with SHOPIFY_API_KEY, SHOPIFY_API_SECRET
# 3. Update shopify.app.toml client_id and URLs
# 4. Add OPENAI_API_KEY

# Deploy
fly deploy

# Or Railway
railway up
```

`fly.toml` is configured in the project root. PostgreSQL connection string goes in `DATABASE_URL` secret.

After deploy:
1. Update `shopify.app.toml` with the production URL
2. Run `shopify app deploy` to push webhook registrations
3. Run `npx prisma migrate deploy` to apply migrations on production DB

---

## Known Bugs Fixed During Development

This section documents bugs encountered and how they were resolved.

### 1. Blank screen on all routes (React hydration failure)
**Cause:** `root.tsx` imported `addDocumentResponseHeaders` from `./shopify.server`. Shopify server imports Prisma/Node.js modules that crash the client bundle during hydration.
**Fix:** Removed the import, loader, and headers from `root.tsx`. CSP headers are set in `entry.server.tsx`. The `addDocumentResponseHeaders` is still available from `shopify.server.ts` but only called in `entry.server.tsx` on the server side.

### 2. HMR WebSocket error in embedded iframe
**Cause:** Vite's HMR connects to `ws://localhost:64999` — blocked as mixed content inside an HTTPS iframe.
**Fix:** Set `hmr: false` in `vite.config.ts`.

### 3. "Create redirect" / "Create rule" buttons did nothing
**Root cause (final):** Child routes (`app.redirects.new.tsx`, `app.rules.new.tsx`) were using dot notation, making them children of their parent list routes. Parents had no `<Outlet />`, so child components never rendered. Users saw the list page, not the form.
**Intermediate failed attempts:**
- `appNavigate()` with saved pushState + synthetic popstate — App Bridge re-patched History API
- `restoreHistoryApi()` in useEffect — timing issue (child effects run before parent effects)
- `window.location.assign()` + `?shop=` param — full-page loads lose App Bridge session token, auth fails
**Final fix:** Renamed files to use trailing underscore (`app.redirects_.new.tsx`) to make sub-routes standalone and not nested in list pages.

### 4. `/app/rules/new` infinite reload loop
**Cause:** Same nesting issue — 3 loaders running concurrently for one navigation (`app.tsx`, `app.rules.tsx`, `app.rules.new.tsx`) caused session token exchange conflicts with `unstable_newEmbeddedAuthStrategy`.
**Fix:** Same underscore rename — reduced to 2 concurrent loaders.

### 5. 302 redirect to `accounts.shopify.com` on sub-routes
**Cause:** `window.location.assign()` (a failed intermediate fix) did full-page navigations. The server received requests without the App Bridge session token and without `?shop=` in URL. `authenticate.admin()` couldn't identify the store → redirected to OAuth → `accounts.shopify.com` loaded in iframe → blocked by X-Frame-Options.
**Fix:** Reverted to Remix `useNavigate()` which uses client-side fetch with App Bridge token injection.

### 6. Auth succeeds on list routes, fails on sub-routes
**Cause:** A previous fix added `?shop=shopDomain` to navigation URLs via `window.location.assign()`. List routes loaded via NavMenu `<Link>` (client-side, App Bridge adds token = success). Sub-routes loaded via `window.location.assign()` (full-page, no token = failure).
**Fix:** Removed all `window.location` navigation entirely.

### 7. `legacyResourceId` not available on Page objects
**Cause:** Shopify GraphQL API 2024-10+ doesn't expose `legacyResourceId` on `Page` nodes.
**Fix:** Extract numeric ID with `id.split("/").pop()` from the GID string.

### 8. Store not found on first load
**Cause:** Store creation was in the dashboard loader (`app._index.tsx`), not the parent layout loader. Navigating directly to any non-dashboard route had no store record.
**Fix:** Moved store upsert to `app.tsx` loader so it runs on every page load within the app.

### 9. Polaris `Layout.Section variant="oneQuarter"` TypeScript error
**Cause:** Polaris v13 doesn't support `"oneQuarter"` as a variant value.
**Fix:** Used `<InlineStack wrap={false}><div style={{ flex: 1 }}>` pattern for 4-column layouts.
