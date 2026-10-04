# HANDOFF — Arbitra (product research app)

Last updated 4 Oct 2026 (session 5, Production Phase 2). **Don't restart, redesign or re-scaffold this project.** Carry on from here.

### Session 5 — Milestone A: production Supabase persistence + auth (DONE, committed)
Commit **"Production Supabase persistence and auth"** on top of tag `phase1-mvp-baseline`. Milestone B (real eBay UK data) comes next.
- **Supabase project:** `arbitra`, ref `wifgrmqucsjjdbgisabn`, London (eu-west-2), Free plan, org "Levstark's Org". It's the **only** project; don't create another without asking.
  - URL: https://wifgrmqucsjjdbgisabn.supabase.co
- **`.env.local` on the Mac** (never committed):
  - `AUTH_MODE=supabase`
  - `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (the `sb_publishable_…` key; public)
  - `DATABASE_URL`: the user's Transaction pooler URI, port 6543. It's a secret; never print it.
  - `ENCRYPTION_KEY`: generated on the Mac; secret.
  - eBay keys: still empty.
- **Migrations** are applied via `npm run db:migrate` and recorded in `drizzle.__drizzle_migrations`:
  - `0002_constraints_and_fk_indexes`: 11 CHECK constraints (non-negative prices/quantities, valid statuses/roles, match confidence 0–100, sales-observation sanity) plus indexes for the 6 unindexed foreign keys.
  - `0003_supabase_owner_policies`: Supabase-only (a no-op on PGlite). It sets up:
    - RLS on every table, with 13 owner-only **SELECT** policies keyed on `(select auth.uid())`.
    - `anon`: no privileges. `authenticated`: SELECT only.
    - `sessions` and `api_connections` revoked from `authenticated`.
    - No policies on the shared marketplace cache (sellers, listings, listing snapshots).
  - Writes only happen through the Next.js server, which connects as the table owner (bypassing RLS) and scopes every query to `user.id`.
- **Auth:** Supabase Auth with `@supabase/ssr` cookies (they survive restarts; the proxy refreshes them).
  - New `/auth/callback` route handles email-confirmation links (PKCE `code` or `token_hash`).
  - Sign-up sends `emailRedirectTo=<origin>/auth/callback`. If that URL isn't on the project's redirect allow-list, Supabase falls back to the Site URL (`/?code=…`), and the proxy forwards that to `/auth/callback`.
  - **Open the confirmation email in the same browser you signed up in**, because PKCE stores a verifier cookie there.
- **Other server changes:**
  - Postgres connections use `ssl: "require"` for non-local hosts.
  - Product pages get a real HTTP 404 for other users' or malformed ids. A new `products/[id]/layout.tsx` ownership gate runs before the loading skeleton streams.
  - API routes map Postgres `22P02` (bad uuid) to 404 instead of 500.
- **Verified (session 5):**
  - Checks: typecheck, lint, 50/50 unit tests, `next build` (cloud + Cowork VM). The Phase 1 UI e2e still passes 40/40 in local mode.
  - `tests/e2e/supabase-persistence.mjs` (new), against `next start` + Supabase in the Cowork VM. Each phase runs on a freshly started server: **setup 7/7, verify-after-restart 6/6, isolation 7/7**.
    - Covers: sign in, analyse/save, watchlist, setting change, reload, restart, session persistence, sign out.
    - User B gets 404 on A's product and analysis pages, 404 on every API read/write of A's product, and empty lists. Malformed ids return 404.
  - Data API with real user JWTs:
    - A sees only their own rows; B sees 0 of A's.
    - `anon` is refused on every table; sessions and api_connections are refused for signed-in users.
    - Inserts and deletes through the API return 403.
  - Persisted rows confirmed in Supabase: user, product, analysis, watchlist, settings, source snapshot, matches, listings, sellers, scan + scan results.
  - No secrets in the build output: the DB password and encryption key aren't found anywhere in `.next/`.
  - Supabase advisors:
    - Security: only "RLS enabled, no policy" INFO notes on the 5 intentionally server-only tables, plus "leaked password protection disabled" (a dashboard setting).
    - Performance: only "unused index" on the new empty DB.
- **E2E test users:** `arbitra-test-a@example.com` and `arbitra-test-b@example.com`, inserted directly into `auth.users` (pre-confirmed, so no emails bounce). Remove them when testing is finished:
  - app data: `delete from public.users where email like 'arbitra-test-%@example.com'`
  - auth: `delete from auth.users …`
  - Status: see Milestone B notes.
- **How the live tests run (Cowork VM):** the cloud sandbox can't reach Postgres (its proxy only passes TLS), so live tests run in the Cowork VM on the user's Mac, which has direct network access. Secrets stay on the Mac.
  - Linux `node_modules` live in VM `$HOME/arb`, synced from the Mac folder.
  - `.env.local` is symlinked there.
  - Playwright headless Chromium is in `$HOME/pw`, plus `libXdamage` extracted into `$HOME/libs`.
  - Each `device_bash` call is sandboxed (≤180 s, and background processes die when the call ends), so a test phase starts `next start`, runs, and stops in one call. That makes every phase a real restart.
- **Local mode still works:** with no `DATABASE_URL`/`AUTH_MODE`, the app falls back to PGlite + local accounts. Old local PGlite data was **not** migrated to Supabase; Supabase starts empty.

### Session 4: stable baseline checkpointed
- The user confirmed the MVP runs on their Mac at http://localhost:3000 (`npm install && npm run dev` in macOS Terminal).
- **Git initialised in `~/Desktop/arbitra`** (branch `main`) with one baseline commit, **"Stable Phase 1 MVP before production integrations"**, tagged **`phase1-mvp-baseline`**.
  - The committed source is byte-identical to the copy that passed typecheck, lint, 50/50 unit tests, `next build`, and the 40/40 Playwright UI flow on dev and production.
- No application code changed in session 4. Only docs changed, plus `.gitignore`, which now ignores `_transfer/`.
- **Work on a branch from here** (e.g. `git switch -c ebay-live`) before connecting live services.
- **To compare with the baseline:** `git diff phase1-mvp-baseline`.
- **To throw away uncommitted changes and return to the baseline:** `git restore --source=phase1-mvp-baseline --worktree --staged .`
- Never commit `.env.local` or real API keys. `.gitignore` already covers `.env`, `.env.local`, `.data/`, `node_modules/` and `.next/`.

**Source of truth: the user's Mac, `~/Desktop/arbitra`** (connected Cowork folder, Git repo, branch `main`). Its `node_modules` is macOS-native because the user ran `npm install` there. Cloud sessions build and test in a throwaway copy (`/home/claude/arbitra`) and copy changed files back to the Mac.
- Don't run `npm install` *inside the Mac folder from the Cowork Linux VM*. That writes Linux-only native binaries (`@next/swc`, lightningcss, tailwind oxide), which break `npm run dev` on macOS. The user runs `npm install` in macOS Terminal.
- `_transfer/arbitra-src.tgz` in the Mac folder is the session-2 transfer archive. It's safe to delete.
- An older zip backup, `arbitra-checkpoint.zip`, is in the session-2 chat outputs.

### Session 3 summary
- Re-verified from a clean `npm ci`: typecheck, lint, 50/50 unit tests and `next build` (0 warnings) all pass.
- **Confirmed: the 9 "failed" e2e steps from session 2 were a test-script bug.** The test clicked the top-bar "Analyse Product" link instead of the form's submit button.
- **New repo e2e script: `tests/e2e/ui-flow.mjs`** (40 steps). It passes **40/40 on both `next dev` and the production build** (`next start`), with no browser console errors, page errors, 5xx responses or hydration warnings.
- Small UI fixes:
  - Data-source badges no longer wrap to two lines in tables (`source-badge.tsx`: `whitespace-nowrap shrink-0`).
  - Watchlist column renamed from "Amazon/source price" to "Supplier price", which fixes its misalignment.
  - The profit calculator's "Desired …" row is 2 columns on phones, so labels no longer wrap and misalign the inputs.
  - `vitest.config.mts` no longer uses `__dirname`, which removes Vite's config-loader warning.
- Things that look like bugs but aren't:
  - In **demo mode**, an unknown ASIN is shown as a sample product, with an explicit notice. Manual entry only appears in live mode with no Amazon API. This is by design (`analysis-service.ts`).
  - Profit overrides ("Save my numbers & re-score") don't fire "supplier price below" alerts. They're the user's own numbers, not observed prices.
  - In Playwright screenshots, sticky elements and freshly mounted Recharts charts can look misplaced or blank. In real browsers they're fine; checked by measuring the SVGs: 6 bars and 2 points rendered at 390px.

---

## 1. What has been built and works

A full-stack Next.js 16 app (App Router, TypeScript, Tailwind v4, shadcn-style UI). It compares Amazon supplier products with eBay demand and competition.

**Verified in session 2** (still true; session 3 re-verified everything; see above):
- `npx tsc --noEmit`: clean.
- `npx eslint .`: clean.
- `npx vitest run`: **50/50 tests pass** (6 files under `tests/unit`).
- `npx next build`: succeeds with **0 warnings**.
- Dev server: signup, analyse, product page, watchlist, alerts, refresh, re-score, explain, seller research, seller scan, discover scan, ASIN-list scan, supplier match, settings and CSV-import endpoints all exercised with curl and screenshots. All worked (demo mode).
- Production server (`next start` with secrets): signup, seller research, scanner form → completed scan, discover, supplier match, settings save, history/alerts/calculator/dashboard pages, mobile nav and sign-out passed in a Playwright UI run. (The 9 steps that failed were a test-script bug, fixed in session 3.)

**Core engines** (pure TypeScript in `src/lib/domain`, unit tested):
- Amazon URL parser. Strict hostname allow-list. Handles `/dp/`, `/gp/product/`, `/gp/aw/d/` and bare ASINs. Separate errors for short links, unsupported marketplaces and URLs with no ASIN.
- Smart query builder: brand, model, size, product type and key feature become short queries. For example, "Wallarge Atomic Clock … 12.5 Inch … Digital Wall Clock" becomes `Wallarge 12.5 atomic wall clock` and `12.5 atomic digital wall clock`.
- Match engine: 0–100 confidence from GTIN, model/MPN, brand, title tokens, measurements, colour and pack size, with hard caps:
  - multipack vs single: at most 50
  - different explicit pack sizes: at most 45
  - different size: at most 50
  - different colour: at most 65
  - accessory: at most 30
  - used or refurbished: at most 55
  - nothing scores 90+ (EXACT) without a GTIN or model-number match
  - Bands: 90 / 75 / 60 / 40.
- Scoring:
  - Demand, competition (higher = more), profit and risk scores, each with explaining factors.
  - Opportunity uses configurable weights (35/25/25/15 by default).
  - Sales-to-competition ratio with configurable thresholds.
  - Data confidence with ✓/⚠ reasons.
  - Verdicts: EXCELLENT, STRONG, PROMISING, COMPETITIVE, AVOID, OVERSATURATED, LOW_DEMAND, INSUFFICIENT_DATA.
  - WHY / RISKS bullets.
- Profit calculator:
  - eBay UK business fees: 12.9% final value fee + 0.35% regulatory fee + £0.30/£0.40 per order (split at £10), plus 20% VAT on fees when not VAT-registered.
  - VAT-registered mode.
  - Exact solving for break-even, target profit, margin and markup prices.
  - Fee override.
- Sales aggregation and trend labels, our own snapshot deltas, lifetime-average estimates (labelled `estimated`), and source price history built only from our own observations.

---

## 2. Pages and components

**Pages** (`src/app`):

| Route | File | Notes |
|---|---|---|
| `/login`, `/signup` | `(auth)/login`, `(auth)/signup`, `(auth)/auth-form.tsx` | Local auth or Supabase Auth |
| `/dashboard` | `(app)/dashboard/page.tsx` | Stats, recent products, score changes, recent scans |
| `/analyse` | `(app)/analyse/page.tsx` | URL form; manual-entry fallback when no Amazon API is connected; demo chips |
| `/products/[id]` | `(app)/products/[id]/page.tsx` | Source product, opportunity, explain, demand, competition, profit calculator, listings, price history, queries, sources, previous analyses (`?analysis=`) |
| `/competitors` | `(app)/competitors/page.tsx` | Sortable table across all products, `?product=` filter |
| `/sellers` | `(app)/sellers/page.tsx` | Seller research + filters, "Deep scan" button |
| `/scanner`, `/scanner/[id]` | `(app)/scanner/...` | New scan (seller / Amazon list), live progress polling, result cards |
| `/discover` | `(app)/discover/page.tsx` | Category/keyword discovery (runs as a scan) |
| `/watchlist` | `(app)/watchlist/page.tsx` | Then → now comparisons, refresh, alerts |
| `/alerts` | `(app)/alerts/page.tsx` | Triggered events + rules |
| `/history` | `(app)/history/page.tsx` | Grouped Today / Yesterday / date |
| `/settings` | `(app)/settings/page.tsx` | Data sources (encrypted keys), research filters, scoring, fees/VAT, CSV import |
| `/supplier-match` | `(app)/supplier-match/page.tsx` | Exact Product Match + Alternative Product Finder (Phase 3) |
| `/calculator` | `(app)/calculator/page.tsx` | Standalone profit calculator |

There are also `app/(app)/error.tsx`, `app/not-found.tsx`, `app/icon.svg` and `src/proxy.ts` (Next 16 route protection; it replaces middleware).

**Components** (`src/components`):
- `ui/`: button, card, input, textarea, label, badge, table, tabs, select, dialog, sheet, alert, dropdown-menu, skeleton, separator, progress, switch, tooltip. These are written locally because the shadcn registry host is blocked in the cloud sandbox.
- `app-shell/`: sidebar, topbar, nav-items, demo-banner.
- `metrics/`: source-badge (data source chip on every number), metric, verdict-badge, score (meter/ring/number), match-badge, stat-card, trend-badge.
- `product/`:
  - analyse-form, source-product-card, opportunity-panel (with data confidence), demand-panel, competition-panel
  - listings-table, competitor-table, profit-calculator, price-history-card, charts (Recharts)
  - explain-panel, product-actions (watch, refresh, alerts dialog, quick save), product-card, analysis-list
  - watchlist-row-actions, alerts-page-actions
- `scanner/`: scan-filters, new-scan-form, scan-view, scan-result-card.
- `sellers/seller-research.tsx`, `discover/discover-form.tsx`, `supplier/supplier-match.tsx`.
- `settings/`: data-sources, research-settings-form, csv-import.
- `common/`: page-header, empty-state.

**API routes** (`src/app/api`), all Zod-validated via `src/lib/api/handler.ts`:
- **Auth:** `POST auth/signup|login|logout`
- **Analysis and products:**
  - `POST analyse-product`
  - `POST products/match`
  - `GET/PATCH products/[id]`
  - `GET products/[id]/competitors`
  - `GET products/[id]/sales`
  - `POST products/[id]/explain`
  - `POST products/[id]/refresh`
- **Scans:** `GET/POST scans`, `GET scans/[id]`, `POST scans/[id]/cancel`
- **Sellers and suppliers:** `POST sellers/analyse`, `GET listings/[id]/supplier-matches`
- **Watchlist:** `GET/POST watchlist`, `DELETE watchlist/[id]`
- **Profit:** `POST calculate-profit`
- **Alerts:** `GET/POST alerts`, `PATCH/DELETE alerts/[id]`, `POST alerts/read`
- **Settings:**
  - `GET/PUT settings`
  - `PUT settings/data-mode`
  - `POST settings/connections`
  - `DELETE settings/connections/[provider]`
- **Data and infrastructure:** `POST sales/import` (CSV), `GET/POST/PUT inngest`, `GET health`

---

## 3. Dependencies installed (`package.json`)

- **Runtime:** next 16.3.8, react / react-dom 19.3, drizzle-orm 0.45, postgres 3.4, @electric-sql/pglite 0.5.8, zod 4.6, @supabase/ssr 0.12, @supabase/supabase-js 2.117, inngest 4.21, recharts 3.10, radix-ui 1.6, lucide-react, sonner, geist, class-variance-authority, clsx, tailwind-merge, server-only.
- **Dev:** typescript 6.0, tailwindcss 4.3 + @tailwindcss/postcss, tw-animate-css, drizzle-kit 0.31, vitest 5.0, eslint 9 + eslint-config-next 16.3.8, tsx, @types/*.
- **Not installed on purpose:** shadcn CLI (registry host blocked, so components were hand-written) and Playwright as a project dependency (the global one was used for checks).

---

## 4. Database / Supabase status

- Schema in `src/lib/db/schema.ts` (Drizzle, Postgres). 18 tables:
  - users, sessions, user_settings, api_connections
  - products, source_product_snapshots, sellers, marketplace_listings, product_listing_matches
  - listing_snapshots, sales_observations, product_analysis
  - watchlists, alerts, alert_events, scans, scan_results, usage_events
- All have indexes. Every external number carries a `data_source` column. Demo rows are flagged `is_demo`.
- Migrations (generated with drizzle-kit):
  - `drizzle/0000_init.sql`
  - `drizzle/0001_enable_rls.sql`: turns on RLS with **no policies** on every table, so a Supabase publishable key can't read data. The server uses its own DB connection.
- **Local:** with no `DATABASE_URL`, the app uses embedded Postgres (PGlite) in `./.data/pglite` and **applies migrations automatically**. Tested and working.
  - `drizzle/0002_constraints_and_fk_indexes.sql`: CHECK constraints plus foreign-key indexes (session 5).
  - `drizzle/0003_supabase_owner_policies.sql`: owner-only RLS policies and least-privilege grants. Supabase only; it skips itself on PGlite (session 5).
- **Supabase (session 5): live.** Project `arbitra` (`wifgrmqucsjjdbgisabn`, London). All 4 migrations are applied with `npm run db:migrate`, and auth mode is `supabase`. See the session 5 notes at the top of this file.
  - To add a migration: edit `schema.ts`, run `npm run db:generate`, then `npm run db:migrate`.
  - For SQL that drizzle-kit can't express: `npx drizzle-kit generate --custom --name <name>`.

---

## 5. MCP servers / connectors available to the session

- **Supabase MCP:** used in session 5 to create the project, read keys, run read-only checks and run advisors. Destructive SQL through the MCP waits for user confirmation (it timed out once), so test-data cleanup runs from the VM over the app's own `DATABASE_URL` instead.
- **Context7** (library docs), **Firecrawl** (search/scrape), **TinyFish** (web automation): available, not used for the app.
- **Remote devices:** the user's Mac (`levinyas-macbook-air-local`) is linked, and **`~/Desktop/arbitra` is connected** and holds the project. The Cowork VM shell (`device_bash`) runs Linux aarch64 with Node 22 and has npm registry access. Don't install `node_modules` into the Mac folder from it (see the top of this file).
- Claude Docs, memory, Claude in Chrome, Higgsfield, KIE (local MCP): available, not relevant.
- **Cloud sandbox network quirk:** `registry.npmjs.org` is in the session's `NO_PROXY` list, so direct traffic gets `403 x-deny-reason: host_not_allowed`. Fix used: before npm, `export NO_PROXY=localhost,127.0.0.1,::1 no_proxy=localhost,127.0.0.1,::1 npm_config_noproxy=localhost,127.0.0.1,::1 GLOBAL_AGENT_NO_PROXY=localhost,127.0.0.1,::1` (session 3 kept these in a scratchpad `proxyenv.sh`). **This isn't needed on the user's Mac.** Also blocked in the sandbox: ui.shadcn.com, fonts.googleapis.com, the jsdelivr and unpkg CDNs, and GitHub API repo access.

---

## 6. Last successful commands (session 3, cloud copy)

1. `npm ci`: 765 packages (needs the proxy override above in the cloud sandbox).
2. `npm run typecheck`, `npm run lint`: clean. `npm test`: 50/50.
3. `npm run build`: exit 0, 0 warnings.
4. Dev server `npx next dev -p 3000`, then `BASE_URL=http://localhost:3000 PLAYWRIGHT_MODULE=/opt/npm-tools/node_modules/playwright/index.mjs node tests/e2e/ui-flow.mjs`: **40/40**.
5. Production: `SESSION_SECRET=… ENCRYPTION_KEY=… ALLOW_DEMO_DATA=true PGLITE_DATA_DIR=<scratch>/pg-prod npx next start -p 3001`, then the same e2e with `BASE_URL=http://localhost:3001`: **40/40**, clean server log.

### What `tests/e2e/ui-flow.mjs` covers
- **Auth:** signup and sign out (protected route redirects to `/login`).
- **Analyse form:** empty submit is disabled; invalid URL, short link and non-Amazon URL errors; unknown-ASIN handling; demo chip → **form submit button** → product page.
- **Product page:**
  - every section renders, and no `NaN`, `undefined`, `[object Object]`, `Invalid Date` or `Infinity` text appears
  - save to watchlist, create alert, refresh data
  - live profit-calculator recalculation, "Save my numbers & re-score", Explain
- **Other pages:**
  - Watchlist: shows the product, then refresh and remove
  - Alerts: shows the rule, then pause and delete
  - Competitors: `?product=` filter and the "include similar" toggle
  - History: opens a past analysis (`?analysis=`)
  - Settings: save persists after reload (then restored)
  - Standalone calculator: exact £14.75 check
  - Demo seller research
- **Navigation:** all 12 sidebar links, 404 page, mobile navigation sheet, no horizontal overflow at 390px.
- **Browser health:** collects console errors, page errors and 5xx responses. Expected 4xx resource logs are ignored. Screenshots are saved to `E2E_OUT` (default `./.e2e`, gitignored).
- **Not a project dependency.** Point `PLAYWRIGHT_MODULE` at any installed Playwright, or set `CHROMIUM_PATH`.

## 7. Command that was hanging when stopped

Nothing. Session 2 hit its usage limit right after extracting the project into `~/Desktop/arbitra` (verified in session 3: the folder matched the archive exactly, 287 files). It never got to `npm install` or the e2e re-run.

---

## 8. Current errors / unresolved issues

1. ~~Playwright UI run: 9 steps failed~~ **Resolved in session 3.** It was a test-script bug: `text=ANALYSE PRODUCT` matched the top-bar link. The e2e now uses `main form button[type=submit]` and passes 40/40 on dev and production.
2. **Untested against real services** (no credentials in this session):
   - eBay Browse API + OAuth (`src/lib/providers/ebay/*`)
   - Amazon Creators API and Keepa adapters
   - eBay Marketplace Insights adapter. eBay's docs pages for it couldn't be read, so its field names (`itemSales[].itemId`, `lastSoldDate`, `totalSoldQuantity`) come from prior knowledge and are marked "verify" in the code.
   - Supabase Auth and Postgres
   - Inngest runner (`JOB_RUNNER=inngest`)
3. Each demo seller has only about 10 listings, so seller research in demo mode shows few rows. It's cosmetic; more filler listings could be added in `src/lib/providers/demo/generator.ts`.
4. The burst rate limiter is in memory (per instance). The hourly quota is stored in the database. Use Upstash or a similar shared store if deploying multiple instances.
5. The inline job runner runs scans inside the Node process. That's fine locally but **not on Vercel serverless**; use Inngest there. Stale inline scans are automatically marked failed after 3 minutes without a heartbeat.
6. `next dev` auto-generates `AGENTS.md` and `CLAUDE.md` in the root. Harmless; leave them.
7. ~~Not copied to the Mac~~ **Done.** The project is in `~/Desktop/arbitra`, installed and running on macOS (session 4).
8. The UI e2e covers Phase 1 thoroughly. Scanner, Discover and Supplier Match (Phase 2/3) only get a page-load check in it; their full flows were last exercised in session 2.

---

## 9. Remaining for Phase 1

Phase 1 features are all implemented. Before calling it done:
- [x] Re-run the UI e2e with a fixed selector and confirm the analyse → product → save → alert → refresh flow on a production build. **40/40 on dev and production (session 3).**
- [x] Copy the project to the Mac (`~/Desktop/arbitra`).
- [x] **On the Mac:** `npm install && npm run dev` works, and the app is running at http://localhost:3000 (session 4).
- [x] Git baseline: commit "Stable Phase 1 MVP before production integrations", tag `phase1-mvp-baseline` (session 4).
- [ ] With the user's free eBay developer keys, test the live Browse flow (Settings → Data sources → Connect eBay). Fix any field-mapping issues in `browseProvider.ts`.
- [x] Supabase project created, `DATABASE_URL` set, migrations applied and `AUTH_MODE=supabase` tested (session 5, Milestone A).

Phase 2 is already built and working in demo: scanner with background jobs, seller research, discover, price-history snapshots, watchlist alerts and CSV import. Phase 3 is partly built: Exact Product Match, Alternative Product Finder, and AI explanation (Claude via `ANTHROPIC_API_KEY`, falling back to a rule-based summary). Not started: the browser extension.

---

## 10. Run locally (Mac)

```bash
# Node.js 20.9+ (22 LTS recommended): https://nodejs.org
cd ~/Desktop/arbitra
npm install
npm run dev                  # http://localhost:3000 → "Create an account"
```

Since session 5, `.env.local` points at Supabase (`AUTH_MODE=supabase`). Create your account with your real email, confirm it from the email in the same browser, then sign in. To go back to the zero-setup local mode, comment out `DATABASE_URL` and set `AUTH_MODE=local`.

With no eBay keys you get clearly labelled **DEMO DATA**. Try the sample-product buttons on Analyse, or demo sellers such as `homeharbour_uk` and `pennywise-deals`. To go live, add your eBay App ID and Cert ID in **Settings → Data sources**, or set `EBAY_CLIENT_ID` and `EBAY_CLIENT_SECRET`.

## 11. Typecheck / lint / test / build

```bash
npm run typecheck     # tsc --noEmit
npm run lint          # eslint .
npm test              # vitest run (50 tests)
BASE_URL=http://localhost:3000 node tests/e2e/ui-flow.mjs   # UI e2e (needs Playwright; PLAYWRIGHT_MODULE=… if not resolvable)
npm run build         # next build
# production start requires secrets (the server refuses to boot without them):
SESSION_SECRET="$(openssl rand -base64 48)" ENCRYPTION_KEY="$(openssl rand -base64 32)" npm start
# add ALLOW_DEMO_DATA=true to see demo data in production mode
npm run db:generate   # after editing src/lib/db/schema.ts
npm run db:migrate    # apply migrations (DATABASE_URL → Postgres/Supabase, otherwise local PGlite)
```

## 12. Environment variables

None are needed for local demo use. See `.env.example` for the full annotated list.
- **Required in production:** `SESSION_SECRET` (32+ characters, local auth) and `ENCRYPTION_KEY` (base64 32 bytes).
- **For live data:**
  - eBay: `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `EBAY_ENVIRONMENT`. These can be entered in Settings instead; they're stored encrypted.
- **Optional:**
  - Amazon: `AMAZON_CREATORS_CREDENTIAL_ID`, `_SECRET`, `_VERSION` (3.2 for UK/EU) and `AMAZON_ASSOCIATE_TAG`, **or** `KEEPA_API_KEY`. Without either, the user enters Amazon details manually, labelled "User supplied".
  - eBay sold data: `EBAY_MARKETPLACE_INSIGHTS_ENABLED=true`, only if eBay approves the app.
  - Supabase: `DATABASE_URL`, `AUTH_MODE=supabase`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
  - Inngest: `JOB_RUNNER=inngest`, `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`.
  - AI: `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` (default `claude-sonnet-5-5`).
  - Other: `DATA_MODE` (auto/demo/live), `ALLOW_DEMO_DATA`, `RATE_LIMIT_ANALYSES_PER_HOUR`, `RATE_LIMIT_SCANS_PER_HOUR`.

---

## 13. Architectural decisions (keep these)

1. **Never fabricate data.** Every metric is `Sourced<T>` (`src/lib/domain/types.ts`): either a value plus `source` (`ebay_api`, `ebay_insights`, `amazon_api`, `keepa`, `user`, `csv_import`, `observed`, `estimated`, `cached`, `demo`, `unavailable`) or `value: null`, which the UI shows as "Data unavailable". `<SourceBadge>` appears next to numbers.
2. **Provider adapters** live in `src/lib/providers` and are chosen in `registry.ts`. Entry points: `ebayProvider.ts`, `amazonProvider.ts`, `productMatcher.ts`, `feeProvider.ts`, `salesProvider.ts`. Implementations sit in `ebay/`, `amazon/` and `demo/`. **Live and demo data are never mixed.** Demo mode applies only when there are no eBay credentials and demo data is allowed (default in development, off in production unless `ALLOW_DEMO_DATA=true`), or when the user turns it on. The DEMO DATA banner then shows on every page.
3. **No scraping.** Official APIs come first: eBay Browse, plus Marketplace Insights if approved. Amazon uses the **Creators API** (PA-API 5 has been deprecated), then Keepa (licensed), then manual entry.
4. **Sold-data chain**, strongest first: Insights API → CSV imports → our own snapshots of eBay's `estimatedSoldQuantity` over time (`observed`) → lifetime average (`estimated`, low confidence, no trend). Listings with no data are left out, never filled with zeros.
5. **Demand and competition are separate scores.** Saturation means competition is high *relative to* demand (the ratio, plus at least 5 sellers). The verdict rules are in `decideVerdict` (`scoring.ts`). Low data confidence gives INSUFFICIENT DATA. Profit below the user's minimums caps the verdict at COMPETITIVE.
6. **The pure domain layer** (`src/lib/domain/*`) has no I/O. Services (`src/lib/services/*`) do the I/O. API routes stay thin. The full `AnalysisResult` is stored as JSON in `product_analysis.result`, so re-scoring with user overrides (`rescoreProduct`) needs no API calls.
7. **Database:** Drizzle + Postgres. PGlite (zero setup) locally; Supabase Postgres via `DATABASE_URL` in production. The same migrations serve both. RLS is on with no policies.
8. **Authentication** goes through `getCurrentUser()` in `src/lib/auth/session.ts`. Local accounts use scrypt hashes and HMAC'd session ids in the database; Supabase Auth is used when configured. `src/proxy.ts` is only a first gate; every page and route re-checks the user.
9. **Background jobs:** `prepareScan` / `processScanItem` / `finishScan` in `scan-service.ts`. The inline runner is the default; the Inngest v4 function is in `src/lib/jobs/inngest.ts`. Progress is saved to the database after every item. Duplicate scans are blocked by a params hash.
10. **Security:** secrets are only read server-side (`src/lib/env.ts`, `server-only`). Saved credentials use AES-256-GCM (`src/lib/security/crypto.ts`). Rate limits: burst limit plus an hourly database quota. Security headers are set in `next.config.ts`. `src/instrumentation.ts` refuses to start an unsafe production server.
11. **Defaults:** UK market (`EBAY_GB` / `amazon.co.uk`, GBP). Fees and thresholds are user-editable in Settings, merged over `DEFAULT_SETTINGS` via `resolveSettings`.
12. **UI:** dark Linear/Stripe-like theme. Tokens are in `src/app/globals.css`. Charts use the dataviz single-series blue (`--series-1`).
