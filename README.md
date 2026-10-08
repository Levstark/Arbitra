# Phase 10 — real-evidence operation

Continue this existing private ARBITRA project. Normal operation uses real captures, imports,
manual facts and observations. Missing eBay, Amazon or OpenAI access never activates demo.
Use `DATA_MODE=live` and `ALLOW_DEMO_DATA=false`; explicit fixtures are for isolated tests only.
Keepa is not selected. Apply migrations with `npm run db:migrate` before running updated code.

Bulk Listing Studio (`/studio/bulk`) saves per-user drafts and immutable revision history.
Review source facts, condition, quantity, handling time and image permissions, then approve
and export a portable CSV worksheet. It is **not an eBay upload template** and does not publish.
Discover and Scanner show stored-evidence leads; live marketplace scans remain optional.
A URL with no facts creates a research-required record, with unknown prices and sales.

Settings offers optional server-side OpenAI summaries. Enable them explicitly to send the
question and selected findings to OpenAI. They only select/reorder grounded statements;
deterministic scores, evidence and verdicts remain authoritative. Failures fall back locally.
See [HANDOFF.md](HANDOFF.md) for current verification and limitations; older sections below
are historical implementation context, superseded by the Phase 10 architecture above.

# Arbitra — product research for marketplace sellers

Paste an Amazon product link. Arbitra:

1. finds the matching eBay listings and separates exact matches from variations, accessories and used items;
2. scores **demand**, **competition**, **profit** and **risk**, plus an overall **opportunity** score;
3. explains each score, showing where every number came from.

> Research aid only. Estimates are labelled, and nothing here guarantees sales or profit.

For the current project state and next steps, see **[HANDOFF.md](./HANDOFF.md)**.

The current release is Phase 10 on `milestone/intelligence-hud-v2`; see HANDOFF.md for the verified release tag. Earlier phase tags preserve the project history.

## Quick start (no accounts or keys needed)

```bash
# Requires Node.js 20.9+ (22 LTS recommended)
npm install
npm run dev
```

Open http://localhost:3000, create a local account, then go to **Analyse Product**. Without eBay keys the app uses your own captured, imported and manually supplied evidence. A URL without facts is saved as research required. The database runs embedded in `./.data/pglite` and sets itself up automatically.

### Use real data

1. Create a free eBay developer account (developer.ebay.com). Once eBay approves it, open **Application Keysets** and copy the App ID (Client ID) and Cert ID (Client Secret) of the **Sandbox** or **Production** keyset.
2. Set `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET` and `EBAY_ENVIRONMENT` (`sandbox` or `production`, matching the keys) in `.env.local`, or use **Settings → Data sources → eBay Browse API → Connect** (stored encrypted).
   - **Production keys only work after eBay's Marketplace Account Deletion requirement is met.** Arbitra stores seller information, so it uses the proper notification route rather than the "not persisting eBay data" exemption:
     1. Deploy the app on a public HTTPS address.
     2. Set `EBAY_DELETION_VERIFICATION_TOKEN` (32–80 characters) and `EBAY_DELETION_ENDPOINT_URL=https://<your-domain>/api/ebay/account-deletion`.
     3. Enter the same URL and token in the eBay portal under **Alerts & Notifications**.
   - The endpoint answers eBay's challenge, verifies every notification's signature (ECDSA, eBay public key), and deletes that eBay user's data (seller row, listings, and their username inside saved analyses and scans). It's idempotent and logs no personal data.
3. For Amazon product data, connect the **Amazon Creators API** (requires an Associates account with qualifying sales) when available. Stored captures and imports are resolved first. Otherwise save the product reference and add facts manually; missing values remain unavailable. No marketplace API is required.

## What data is (and isn't) available legitimately

| Data | Source | Notes |
|---|---|---|
| Active eBay listings, prices, postage, condition, category, images, sellers, feedback, item specifics, barcodes | eBay **Browse API** (official, free) | 5,000 calls/day by default; app tokens are cached (≈1,000 token requests/day allowed) |
| Sold history per period | eBay **Marketplace Insights API** | Limited release; only works if eBay approves your app |
| Sold counts over time | **Our own observations** | Each scan records eBay's lifetime sold counter; repeat scans turn this into real sales per period |
| Rough sales pace | Lifetime sold ÷ listing age | Shown as **Estimated**, low confidence, no trend |
| Your own sold data | **CSV import** (Settings) | e.g. exports you're entitled to use |
| Amazon product, price, identifiers | Stored supplier captures/imports, manual facts, optional **Amazon Creators API** | Creators API doesn't provide ratings, reviews or Prime status, so those show "Data unavailable" |
| eBay fees | Your fee settings | Always shown as an **estimate** |

The eBay Finding and Shopping APIs (`findCompletedItems`) were decommissioned on 4 Feb 2025. Arbitra doesn't scrape marketplaces. If no source provides a value, it shows **"Data unavailable"** rather than a guess.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build / server. `npm start` needs `SESSION_SECRET` and `ENCRYPTION_KEY` |
| `npm run typecheck` | TypeScript |
| `npm run lint` | ESLint |
| `npm test` | Unit tests (Vitest) |
| `npm run db:generate` | Generate a migration after changing `src/lib/db/schema.ts` |
| `npm run db:migrate` | Apply migrations (Postgres/Supabase via `DATABASE_URL`, otherwise local PGlite) |
| `npm run inngest:dev` | Local Inngest dev server (when `JOB_RUNNER=inngest`) |
| `BASE_URL=http://localhost:3000 node tests/e2e/ui-flow.mjs` | Browser end-to-end check (93 steps, isolated explicit fixture mode) against a running server. Needs Playwright installed; it isn't a project dependency. See HANDOFF §6 |
| `PHASE=setup\|verify\|isolation node tests/e2e/supabase-persistence.mjs` | Supabase persistence + per-user isolation check (two test accounts, server restart between phases). See HANDOFF, session 5 |

## Configuration

Copy `.env.example` to `.env.local`. Every variable is documented there, and all are optional for local use. In production you need:

- `SESSION_SECRET` (32+ characters)
- `ENCRYPTION_KEY` (`openssl rand -base64 32`)
- **For Supabase:**
  - `DATABASE_URL`: Supabase → Connect → **Transaction pooler** (port 6543). Then run `npm run db:migrate`.
  - `AUTH_MODE=supabase`
  - `NEXT_PUBLIC_SUPABASE_URL`
  - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: the `sb_publishable_…` key (public; safe in the browser).
  - Row Level Security is on for every table. Signed-in users can only read their own rows through Supabase's Data API, and all writes go through the server. No service-role key is used anywhere.
  - Email confirmation links land on `/auth/callback`. For a deployed site, set the Site URL and add `https://<your-domain>/auth/callback` under Authentication → URL Configuration.
- **On Vercel:** `JOB_RUNNER=inngest` plus the Inngest keys.

## Project structure

```
src/
  app/                    pages (App Router) + API routes (src/app/api/**)
  components/             UI (ui/ primitives, product/, scanner/, settings/, …)
  lib/
    domain/               pure logic: URL parsing, matching, scoring, profit, sales, price history
    providers/            data adapters: ebayProvider, amazonProvider, productMatcher, feeProvider,
                          salesProvider, registry; ebay/, amazon/, demo/ implementations
    services/             orchestration + persistence (analysis, scans, sellers, watchlist, alerts…)
    db/                   Drizzle schema + client (PGlite locally, Postgres/Supabase in production)
    auth/                 local auth + Supabase Auth
    security/             AES-256-GCM, scrypt, rate limiting
    jobs/                 inline runner + Inngest function
drizzle/                  SQL migrations (0000_init, 0001_enable_rls)
tests/unit/               Vitest tests
tests/e2e/ui-flow.mjs     Playwright UI flow (run manually against a server)
```
