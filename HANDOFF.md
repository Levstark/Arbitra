# HANDOFF — Arbitra (product research app)

## LOCKED FINAL PRODUCT SCOPE — status (updated at Checkpoint K2, 20 October 2026)

Arbitra is an ecommerce intelligence, research, listing, monitoring and automation system — not a training or community platform (dropshipping training, private community, support portal and live meetings are excluded). It is not production-ready until every capability below is IMPLEMENTED, or is blocked by an external provider/marketplace limit with the best safe fallback built and documented.

| # | Capability | Status | Where / what remains |
|---|---|---|---|
| 1 | Product Hunter / Opportunity Radar | IMPLEMENTED (C, C2) | `/discover`. Discover → dedupe → filter → research step → rank → explain → promote. Inputs: eBay searches, sellers' pages, supplier pages, Amazon search / Best Sellers lists (C2), imports, your products. |
| 2 | AI product research | IMPLEMENTED | Product case + market engine + AI Analyst use only Arbitra's evidence. No new work in C. |
| 3 | Winning product finder ("What should I sell?") | IMPLEMENTED (C) | AI Analyst TOP_OPPORTUNITIES answers from your products plus radar candidates. |
| 4 | Competitor research | IMPLEMENTED (G) | Matched active listings, named-seller counts, price range, saturation and concentration exist. E records competing-seller count changes; individual competitor history remains limited. |
| 5 | Seller analysis | PARTIAL | Checkpoint B plus fixes: public seller pages (API optional), product grouping, strongest products, demand and sold price. Seller-product momentum and history views still to come. |
| 6–8 | AI listing / titles / descriptions | IMPLEMENTED (H3, H4) | Listing Studio builds from known facts only and now also uses the user's captured same-product eBay titles. Every score is for the title in the editor. Draft editor: REGENERATE TITLE, IMPROVE DESCRIPTION, FILL ITEM SPECIFICS, SUGGEST KEYWORDS (facts only, one-step undo), PREVIEW, SAVE DRAFT; fields for title, description, item specifics, keywords, category, condition (eBay list), price, postage charged + service, returns, quantity, handling, SKU. Free deterministic generation — no paid AI.
| 9 | One-click eBay listing | EXTERNAL BLOCKER (architecture IMPLEMENTED, I) | Write boundary `src/lib/marketplace/`: Inventory API request builders (inventory item, offer, publish, bulk price/quantity ≤25) and a write provider that reports NEEDS AUTHORISED EBAY CONNECTION and refuses to send. Drafts show NEEDS REVIEW → EXPORT READY · NEEDS AUTHORISED EBAY CONNECTION → PUBLISH READY (only when connected with category ID, condition grade, photos, policies, location). Fallback: export + Action Queue. |
| 10 | Bulk listing | IMPLEMENTED (publish: EXTERNAL BLOCKER) | Bulk Listing Studio: drafts, save, reopen by link (`/studio/bulk?draft=`), edit, validation, bulk regenerate titles / improve descriptions / fill item specifics / markup / category / fulfilment cost, approve, CSV export (now with keywords, postage service, returns). |
| 11 | Price monitoring | IMPLEMENTED (E) | Write-once canonical snapshots, source/sold/asking/own-listing prices and noise-aware changes. Captures/imports/analysis drive recording; no scheduled collection. |
| 12 | Stock monitoring | IMPLEMENTED (E) | Explicit observed stock transitions, unknown/not measured/stale states and advisory actions. |
| 13 | Automatic price updates | IMPLEMENTED as approved actions (write: EXTERNAL BLOCKER) | `/actions` PRICE ACTION REQUIRED with the exact minimum viable price vs your Seller Hub listing price, evidence and Seller Hub instruction; approve → apply yourself → mark done. `priceQuantityRequests` is ready for an authorised connection. |
| 14 | Automatic stock updates | IMPLEMENTED as approved actions (write: EXTERNAL BLOCKER) | STOCK ACTION REQUIRED: supplier OUT OF STOCK (fresh, ≤7 days) with quantity on sale → quantity 0, destructive, explicit confirmation required; LOW STOCK / back in stock → review without an invented number. |
| 15 | Order automation | IMPLEMENTED as a reviewable workflow (J); automatic supplier ordering EXTERNAL BLOCKER | `/orders`: Seller Hub orders report → linked product (custom label) → sources → stock/freshness → ACTUAL revenue/fees + estimated costs → fulfilment progress (new / ordered / dispatched / delivered / issue / cancelled) with a checklist. Unfulfilled orders join the Action Queue as ORDER ACTION REQUIRED. No authorised supplier integration exists, so nothing is ordered automatically. |
| 16 | Supplier order processing | IMPLEMENTED as prepared, user-placed orders (J) | Wholesale sources allowed; retail sources (Amazon, Argos…) refused for fulfilment under eBay UK's drop-shipping rule; the user records supplier, what they paid and the supplier reference; actual cost replaces the estimate. No checkout bots. |
| 17 | Profit calculator / intelligence | IMPLEMENTED | Missing postage and costs stay missing; the radar uses the same fee maths. |
| 18 | Product performance tracking | IMPLEMENTED (E) | Canonical snapshots and separate improving/stable/deteriorating/needs-attention/insufficient-history trends. |
| 19 | eBay marketplace integration | PARTIAL (WRITE: EXTERNAL BLOCKER) | READ: public pages, Companion, imports, optional Browse API, provider router. WRITE: boundary and payloads built (I); needs eBay developer write access + the seller's OAuth consent (sell.inventory). |
| 20 | UK commerce dashboard | IMPLEMENTED (D, E) | Command Center opens with TODAY'S PRIORITIES: SELL / WATCH / AVOID / RESEARCH REQUIRED counts, today's opportunities (top Radar finds), products needing attention, recent market changes and listing actions. E adds a streamed compact monitoring summary. |

### Full-specification gap matrix (acceptance criteria from the final product specification)

| # | Capability | Status | Evidence / what remains |
|---|---|---|---|
| 21 | Competitor discovery database | IMPLEMENTED (G) | `/competitors`: every seller seen on captured eBay pages, deduplicated case-insensitively, aggregated in SQL and paged 50 at a time. Shows listings seen, dated sales in 7D/30D/90D/custom, median sold price, price range, overlap with your products, first/last seen, profile and sold-items links. Listings without a seller name are never a seller. |
| 22 | Bulk competitor research | PARTIAL (G) | Select up to 25 → research from stored captures, 3 at a time → saved, reopenable session → CSV export. Sellers whose own pages aren't captured are told so, with their sold-items link. Stored-data batches work; pause/resume/cancel and large queued jobs from the master specification are not implemented. |
| 23 | Advanced product filtering | PARTIAL | Competitors: period, sort, name, minimum dated sales, overlap. Radar, Market Pulse and Product Sniper have their own filters; no single cross-screen filter builder. |
| 24 | Product Sniper | IMPLEMENTED (F) | `/sniper`: product that sells → supplier offers compared attribute by attribute → delivered economics → competitive price within your minimums → listing draft. |
| 25 | Product substitution | IMPLEMENTED (F) | Cheaper alternatives with saving, margin, differences and a "never advertise as the original" warning. An unknown delivered cost is never called cheaper. |
| 26 | Supplier Finder / comparison | IMPLEMENTED (F); supplier APIs EXTERNAL | Ranks captured, imported and manually entered offers by identity, stock, delivered cost, delivery, MOQ, type and dropship. Wholesale CSV columns: EAN, Model, MPN, MOQ, Supplier type, Dropship, Material. Never "verified". The Amazon Creators API path (`/supplier-match`) needs the user's API access. |
| 27 | AI product image studio | PARTIAL | Creative Studio scores photos and writes image prompts from real facts. H2 adds local crop, proportional resize, brightness, sharpening, edge-connected plain-background removal, white fill, original comparison/reset and PNG export. Generative/lifestyle image rendering and saved editing projects remain absent. |
| 28 | Advanced UK profit calculator | PARTIAL | Profit Intelligence: VAT modes, fee profile, ad rate, other costs, break-even, risk-adjusted, scenarios. H1 adds editable target-margin/profit prices, revenue/deductions, and margin/markup/return-on-cost explanations on one screen. Return reserves remain a separate estimate. |
| 29 | Marketplace / supplier action queues | IMPLEMENTED (I) | One queue (`/actions`, Command Center summary, nav): price, stock, EXPORT READY listings, research refresh. Decisions per exact proposal (`marketplace_actions`, migration 0017 + RLS); a changed proposal is a new action. Supplier-order actions come with J. |
| 30 | Cloud access | PARTIAL — deployment/account pending | K2: redacted cloud preflight and deployment/acceptance checklist prepared. No public host is deployed or verified. Provider/account choice pending; native phone installation also remains unverified. |
| 31 | Mobile / PWA | PARTIAL | K1: standalone manifest, 192/512 icons, production service worker, public-only offline notice and Settings installation guidance. Desktop/390/393/430 verified. Native phone installation and deployed HTTPS validation remain pending; no private offline data or queued writes. |
| 32 | Robots / watchers | NOT STARTED | L: bounded watchers calling the same monitoring, radar and sniper engines. |
| 33 | Hostile QA / stable release | NOT STARTED | N. |

Remaining plan (H, I and J done): K (cloud, PWA), L (robots), M (business dashboard), N (hostile QA, stable release). Robots (Opportunity Scout, Market / Price / Stock / Competition Watchers, Seasonal Scout, Listing Assistant, fulfilment assistant) must reuse the same services. `getOpportunityRadar(userId)` is a pure read model that a scheduled scout can call.

## Checkpoint K2 — Cloud readiness, no deployment (20 October 2026)

`node scripts/cloud-preflight.mjs` checks the target environment without loading local secret files, contacting providers or changing any state. Fixed findings cover public HTTPS origin, persistent hosted Postgres, unsafe database TLS modes, encryption-key format, auth configuration, production/data mode, public credential leakage and selected job-runner credentials. Warnings explain local-only Obsidian/Ollama, inline-job limitations, and the need for deployed QA. No environment values are printed. A pass means static configuration readiness only, not connectivity, ownership, RLS or production safety certification.

`docs/CLOUD-READINESS.md` records deployment commands, key preservation, migration/backup/auth requirements, local integration limits, and the full deployed acceptance gate. Provider constraints checked against official documentation: Vercel Hobby is non-commercial only; Render free services sleep and have ephemeral storage. Neither has been selected or deployed. The user has been asked for an existing host/domain; no answer has arrived at this checkpoint.

Validation: **5/5** preflight tests (valid optional-provider setup, missing storage/config, unsafe modes/TLS/public keys, output redaction, Inngest configuration), typecheck and lint PASS. This is a CLI/documentation-only checkpoint; the K1 production build and 11 browser checks remain the latest app-build verification. No application runtime/database changes in K2. Cloud configuration was tested with synthetic values only; no claim that the Mac environment is deployment-ready. Logs: `/tmp/arbitra-completion/cloud-*`.

Next exact step: when host information arrives, prepare and verify that target without exposing credentials; until then continue L with bounded watcher orchestration reusing the existing read/monitoring services and no remote marketplace writes. Review remaining PARTIAL capabilities in the matrix before final QA. No stable-release tag.

## Checkpoint K1 — PWA shell and recovery verification (20 October 2026)

The authoritative Mac repository advanced from `f3371c3` to clean `1b9c390`: preserved H3 `9f83b08`, H4 `8f060b0`, I `4e184d9`, J `1b9c390`. H3's current-title fix was verified in the authenticated real localhost application using STATUS: the generated 49-character title scored 87; clearing it made both title/search cards unscored; entering “Status” produced 37 in both title displays. These temporary edits were not saved. No H3–J functionality was rebuilt. Their full-suite and database results above are historical evidence, not fresh reruns.

K1 adds `manifest.webmanifest`, 192/512 PNG icons, production-only service-worker registration, and a standalone public offline notice. Only `/offline.html` is cached. No authenticated page, API response, token or pending mutation is cached/replayed. Navigation remains network-first; a network failure receives the generic offline notice. Updates remove only older Arbitra offline caches. The worker is served with no-store headers and automatic updates wait for existing clients to close. No forced reload interrupts an open draft. Settings explains installation, HTTPS and continued server/connectivity requirements. The service worker is deliberately inactive in dev builds.

Validation: **30/30** targeted tests (PWA and current Listing Studio suite), typecheck/lint/build PASS. `pwa-flow.mjs`: **11/11**, including unauthenticated manifest/icon access, worker headers/registration/control, online auth, exact cache contents, offline fallback, reconnection, and axe/no overflow at 1440, 390×844, 393×852 and 430×932. Real authenticated Settings and offline document were visually inspected. Logs `/tmp/arbitra-completion/pwa-*`; screenshots `/tmp/arbitra-checkpoint-e/pwa-flow/`. No database/schema changes. Redacted secret scan: 2,148 files and 1,559 history blobs; no findings; `.env.local` ignored.

Limits: this is an installable web shell, not offline research/editing. Native iOS/Android installation and deployed HTTPS remain unverified. Cloud provider/account selection is pending user input; no deployment or public exposure was performed. K remains partial until deployed verification. Next: cloud readiness and provider decision, then L watchers and remaining matrix gaps. No stable tag.

## Checkpoint J — Orders and supplier fulfilment (19 October 2026)

**Rule verified:** eBay UK allows dropshipping only from a wholesale supplier; "listing an item on eBay and then purchasing the item from another retailer or marketplace" — including having it shipped straight to the buyer — is not allowed (ebay.co.uk/help/…/drop-shipping?id=4176, fetched 19 Oct 2026). Arbitra therefore treats Amazon and other retail captures as reference prices only and refuses to record a retailer as an order's supplier.

**Data:** migration **0018** adds `own_sales.order_ref` ("Sales record N" — the seller's own record number; the eBay order number is deliberately NOT stored because the existing privacy test treats it as identifying), `own_sales.dispatched_at` (the report's dispatch date; tracking numbers are still stripped on the device) and `order_fulfilments` (state, method, supplier, supplier reference, what the user paid, event history; RLS enabled, owner-select policy). Orders report aliases: `Sales record number`, `Dispatched on date` / `Despatched on date`.

**Engine (`src/lib/orders/fulfilment.ts`, pure):** source kinds (wholesale by stated type; retail by type, retail site or name; otherwise "type not stated"), per-source eligibility and notes (retail policy, out of stock, stock not shown, older than 7 days, delivery not shown, didn't say whether it dropships → only "ships to me"), order economics (revenue and fees ACTUAL from the report when present, supplier cost ESTIMATED from the latest offer until the user enters what they paid, your postage from Settings or 0 when the supplier delivers to the buyer; profit null with the missing items named), state from the user's record or the report's dispatch date, 14-day "history — not tracked" rule, checklist, transition checks.

**Service/UI:** `listOrders` (last 120 days, ≤200 lines; sources via Product Sniper's same-product offers plus the product's own source page, ≤20 products, 3 at a time), `updateFulfilment`; `/orders` (filters Needs action / In progress / Delivered-cancelled / History / All, sources with badges, economics with bases, checklist with copy, progress form; cancel needs a "Cancelled in Seller Hub" tick); `/api/orders`; nav "Orders"; Action Queue kind ORDER ACTION REQUIRED (urgent after 2 days or when an issue is marked) with "Open order"; Command Center summary counts orders.

Validation: unit `order-fulfilment` 6/6 and `order-db` 4/4 (stored refs and dispatch dates, no buyer data or eBay order number, sources and states, economics, queue appears/clears, retailer refused, transitions, isolation); full unit suite **80 files / 1,094 tests**; typecheck and full lint clean; production build passed. Browser `orders-flow.mjs` **10/10**: wholesale list + orders report imported through the Data Inbox UI, buyer details and the eBay order number never shown, wholesale vs RETAIL badges, "Revenue · ACTUAL £19.98" and "Supplier cost · ESTIMATED −£4.60", ORDER ACTION REQUIRED → Open order, 45-day-old order shown as history, Amazon refused, wholesaler recorded with £5.00 paid → ACTUAL cost → dispatched → delivered → queue clears, axe clean, 390/393/430 px, no requests to other sites. `action-queue-flow.mjs` re-run 11/11 after hardening both flows to wait for the import to finish (a race could read the page before the import was stored). Screenshots at 1440 and 390 px inspected. The full demo-mode `ui-flow.mjs` (now including `/actions`, and the Seller Hub orders CSV/XLSX imports with the new columns) passed **95/95**. Migration 0018 applied to the configured Supabase: **48 tables, 19 migrations, 706 columns**, owner probes passed, `order_fulfilments` RLS + policy, `own_sales.order_ref`/`dispatched_at` present, 0 public tables without RLS.

## Checkpoint I — eBay read/write boundary and the action queue (19 October 2026)

**Write boundary (`src/lib/marketplace/ebay-write.ts`, `write-provider.ts`).** eBay listing, price and quantity changes need an OAuth user token (authorization-code grant, `https://api.ebay.com/oauth/api_scope/sell.inventory`) from an approved developer application plus the seller's consent. Arbitra has neither, so the provider's status is **NEEDS AUTHORISED EBAY CONNECTION** and `send` throws `PROVIDER_NOT_CONFIGURED`. No Seller Hub automation, no alternate developer account, no claimed success. Request builders follow eBay's Inventory API (checked against developer.ebay.com via the Context7 eBay docs index: `PUT /sell/inventory/v1/inventory_item/{sku}`, `POST /offer`, `POST /offer/{offerId}/publish`, `POST /bulk_update_price_quantity`, ≤25 per bulk call): only confirmed-rights images, stated identifiers, changed fields only; conditions map to eBay values and an ungraded "Used" is never guessed. `publishReadiness`: NEEDS REVIEW → EXPORT READY (· NEEDS AUTHORISED EBAY CONNECTION) → PUBLISH READY only when connected with numeric category ID, condition grade, a photo with rights, business policies and item location. Bulk Listing Studio shows the state per draft and the write status banner.

**Action queue (`src/lib/actions/queue.ts` pure; `services/actions/action-service.ts`; `/actions`; `/api/actions`, `/api/actions/decide`).** Derived on every read from the same engines: monitoring summaries (E), the product case's minimum viable price / break-even (dossiers), the user's own listing (latest Seller Hub listings-report row per product, linked by custom label = ASIN/id) and drafts. Kinds: PRICE ACTION REQUIRED (exact proposal = minimum viable price rounded up to the penny when the live listing is below it; urgent below break-even; otherwise a review that says why no number can be proposed), STOCK ACTION REQUIRED (quantity 4 → 0 when the supplier is out of stock — destructive, needs a confirmation tick, server-enforced), EXPORT READY (approved drafts with no blocking checks), RESEARCH REFRESH REQUIRED. Each has evidence with dates, a copy-ready Seller Hub instruction and a disabled "Apply on eBay · needs authorised connection". Decisions (approve / dismiss / done / reopen) are stored per exact proposal in `marketplace_actions` (**migration 0017, RLS enabled, owner-select policy; applied to the configured Supabase: 47 tables, 18 migrations, 693 columns, owner probes passed, 0 public tables without RLS**); a decision on a stale proposal is refused. Command Center streams an Action Queue summary; nav has "Action Queue".

Validation: unit `action-queue` 11/11 (exact proposals, no invented numbers, destructive confirmation, stale evidence, decisions per proposal, Inventory API payloads, bulk chunking, conditions, publish states) and `action-queue-db` 4/4 on PGlite (Seller Hub listing below minimum → exact price, out of stock → quantity 0 with confirmation, approve/done/reopen, stale key refused, account isolation). Full unit suite **78 files** passing (two halves); typecheck and full lint clean; production build passed. Browser (Chromium, real app): `action-queue-flow.mjs` **11/11** — Seller Hub listings CSV imported in the Data Inbox links by ASIN, Command Center summary, PRICE ACTION REQUIRED "Price: £1.00 → £11.49" URGENT with the instruction, approve → done → persists after reload, an approved draft shows "EXPORT READY · NEEDS AUTHORISED EBAY CONNECTION" with what eBay would still need and appears in the queue, a later supplier capture showing "Currently unavailable" creates "Quantity: 4 → 0" whose Approve stays disabled until confirmed, axe clean, 390/393/430 px, and **no request leaves the app**. `a11y-audit.mjs` 50 page audits / 0 blocking (now includes `/actions`), `mobile-flow.mjs` 30/30 (demo server needs `DATA_MODE=demo`). Screenshots of `/actions` at 1440 and 390 px inspected; the filter chip was renamed "Active" so it no longer disagrees with the "To do" tile.

Limits: actions are computed for the 50 most recently updated products; quantity on a LOW STOCK supplier is the user's judgement; no supplier-order actions yet (J).

## Checkpoint H4 — Listing system completed (19 October 2026)

Gaps closed against the listing-system acceptance criteria (title, description, specs, keywords, category, price, shipping, item specifics, quantity, condition, SKU, editor, preview, save/reopen, bulk, export; GENERATE / REGENERATE TITLE / IMPROVE DESCRIPTION / FILL ITEM SPECIFICS / PREVIEW / SAVE DRAFT):

- `src/lib/listings/assist.ts` (pure): `regenerateTitle` cycles the distinct fact-based title options; `improveDescription` builds a buyer-facing description (overview, key features, specifications, box contents, care) from the facts plus the seller's own condition / dispatch / postage service / returns — unknown seller details are listed as "to confirm", never written as placeholders or guessed; `fillItemSpecifics` adds only stated facts, fills blanks, never overwrites a seller value and lists category specifics the facts don't state; `suggestKeywords` uses competitor-title words only when the facts support them; `EBAY_CONDITIONS`; `categorySuggestions`.
- Draft schema gains `keywords`, `shippingService`, `returnsPolicy` with defaults, so every older stored draft still parses (no migration — the draft `edit` column is JSONB). Missing postage service / returns are warnings, not approval blocks. CSV export adds Keywords, Postage service, Returns policy.
- Bulk Listing Studio editor: listing-assistant bar (Regenerate title, Improve description, Fill item specifics, Suggest keywords, Preview, one-step Undo, explanation of what changed), condition and category suggestion lists, postage service, returns, keyword chips; buyer PREVIEW (`listing-preview.tsx`) that shows "Not set" for anything missing and only images with confirmed reuse rights. Bulk actions: Improve descriptions and Fill item specifics. `?draft=<id>` reopens a saved draft.
- Listing Studio: SAVE DRAFT creates a stored draft from the product's facts, carries the chosen title (and price), and opens it in the editor.
- Integration: Listing Studio and new drafts now add the user's **captured** same-product eBay titles (EXACT/STRONG matches, last 90 days, deduplicated) to the listing market context (`withCapturedCompetitors`). Before, a product with captured eBay results still showed "SEARCH RELEVANCE — no competitor titles". The priced competitor count and median stay the analysis values (asking prices are never sold prices). Competitor listing quality now needs titles only.
- Terminology: the product-page calculator's "Desired markup % (profit as % of cost)" was actually a return-on-cost target; it is now labelled "Desired return on cost %", and its ROI tile "Return on cost", matching Profit Intelligence's definitions (H1).

Validation: full unit suite **76 files / 1,061 tests** (two halves, 2 workers); typecheck and full lint clean; production build passed. Browser (Chromium, real app, real-evidence mode, Companion fixtures): new `listing-system-flow.mjs` **15/15** (captured titles measured, save from Listing Studio and reopen by link, regenerate + undo, fill specifics refills a cleared Brand only, keywords, improve description with and without seller details, condition list, preview, persistence after reload, approve, CSV columns, bulk buttons, axe, 390/393/430 px); `listing-title-score-flow.mjs` 8/8; `product-sniper-flow.mjs` 16/16; existing `product-pipeline.mjs` **40/40** with 24 accessibility audits clear. Screenshots of the preview (1440) and the editor at 390 px were inspected; the phone preview image box was then capped at 10 rem.

Not included (by design): eBay publish (EXTERNAL BLOCKER → I), generative AI copy (no paid AI is activated; deterministic and grounded).

## Checkpoint H3 — Listing Studio scores the current title (19 October 2026)

Reproduced in the real app (production build, real-evidence mode, STATUS fixture captured through the real Companion script): with the title field **emptied**, the TITLE SCORE card still showed **94/100 "Strong title"** — the score of the generated balanced title — while the live checker under the field said "Enter a title to score it". Cause: `generateListing(facts, market, draft)` fell back to the generated title whenever the draft title was blank (`draftTitle || balanced.text`), for the title, search-relevance and readability scores. The underlying `scoreTitle` already penalised short titles (a 4-character title scored 31), so no scoring weights were changed.

Fix: whenever a draft is supplied, every score describes the draft's **current** title — empty → unscored ("Enter a title to score it"), edited → rescored; only a call with no draft describes the generated listing (`scoredOn` is now `"draft"` for any supplied draft). Listing Studio states above the cards whose title is scored, and each title option keeps its own score.

Second defect found during the same browser pass: every generated title read **"STATUS Way Socket Extension Lead"** — the "4" of "4 Way" was dropped (numbers are excluded from the product type and its leading modifier). A count now stays with its compound word (way, gang, pin, port, tier, socket, outlet, slot, shelf, drawer, speed…), including the hyphenated "4-Way"; plain modifiers ("Steel Desk Lamp") are unchanged.

Validation: `studio-intelligence` + UI render **30/30** (2 new regression tests: current-title scoring incl. empty/short/edited/no-draft, and count compounds); listing/market/agent/radar/sniper suites that use generated titles **158/158**; typecheck and lint clean; production build passed. New `tests/e2e/listing-title-score-flow.mjs` **8/8** in Chromium against the real app: generated title keeps "4 Way" and the card matches the editor's score, empty title shows "—", "Lead" scores below 50 and an edited title is rescored, choosing a title option scores that option, 390/430 px without sideways scrolling, axe no serious violations. Screenshots before/after were inspected (`2-empty.png`: 94/100 before, —/100 after).

Next (done in H4): the remaining listing-generator gaps.

## Checkpoint H2 — Local product-photo editing (19 October 2026)

Creative Studio now edits JPEG/PNG/WebP photos locally using canvas and pure bounded pixel operations. Inputs are limited to 20 MB / 20 megapixels; output longest side is 64–2048 px. Crop preserves the resulting aspect ratio; brightness and sharpening are explicit controls. Plain-background removal flood-fills from image edges and preserves enclosed matching-colour details. Optional white fill and PNG export support transparent or white backgrounds. Original download preserves the input bytes; reset removes edits. No upload, model, paid service, database mutation or changes to verified product evidence are involved.

This is **not AI segmentation or generative imagery**. Similar-coloured product edges may be removed; the UI tells users to inspect the preview. Upscaling does not recover detail. Editing projects live only in the current tab and must be downloaded to save. The broader image-studio capability remains PARTIAL.

Validation: **4/4** image-operation unit tests; typecheck, lint and production build passed. `image-editor-flow.mjs` passed **9/9** checks: byte-identical original, actual resize dimensions, transparent edge / opaque subject, square PNG crop/white fill, reset, no POST upload, and axe/no horizontal overflow at desktop 1440 and phones 390×844, 393×852, 430×932. Browser verification discovered and fixed a crop validation bug caused by inspecting unrelated editor options; regression coverage now checks the actual options-object shape. The authenticated real app at localhost:3000 was also exercised with the generated red-square test photo; original and transparent-background preview were visually inspected. No real product/account data changed. Logs: `/tmp/arbitra-completion/image-*`; browser screenshots: `/tmp/arbitra-checkpoint-e/image-editor-flow/`. Earlier full-suite results remain historical; expensive unrelated suites were not repeated for this isolated client feature.

Redacted secret scan passed: 2,023 files and 1,483 history blobs, no findings; `.env.local` remains ignored.

Next exact step: verify the documented short-title scoring issue in Listing Studio against its existing evidence-aware scoring engine; fix only a reproduced defect and validate the real draft workflow. Then complete the remaining acceptance-matrix gaps. No stable-release claim or tag.

## Checkpoint H1 — Pricing targets and recovery audit (19 October 2026)

Recovered committed work: `0320a6f` (F: Supplier Finder/Sniper/Substitution) and `f6b161f` (G: competitor database/bulk sessions), with clean working tree. No recovery reset or rewrite was needed. Both Supplier Match correctness repairs and request-local supplier data were already retained in F. The F/G focused suites passed **42/42**. The database audit confirms **46 tables, 17 migrations, 684 columns**, owner probes passed, no issues. Earlier F/G browser results above are historical reports, not reruns in this recovery pass.

Profit Intelligence now exposes editable target net margin and target net profit using the existing `computeProfitIntelligence` / `solvePrice` engine. It shows the individual target prices and the price meeting both, includes configured fees/VAT/ad/payment costs, rejects invalid or unreachable targets, and withholds a complete target quote when supplier delivery or own postage is unknown. Null imported supplier delivery is retained in the input instead of becoming zero. Targets are temporary what-if inputs and do not mutate saved settings, verdicts or listings. Revenue, total deductions and return on cost are visible; markup is explained separately from net margin. Return reserves remain separately labelled risk-adjusted estimates, not included silently in the target.

Validation: existing profit suites **39/39**, build/typecheck/lint passed. New `profit-targets-flow.mjs`: **10/10**, including missing costs, unreachable/invalid targets, settings unchanged after reload, and axe/no-overflow at 1440, 390, 393 and 430 pixels. The actual authenticated localhost calculator was used and visually inspected: £10 source, £2 own postage, £1 packaging, 20% target margin and £3 target profit produced £21.03 as the price meeting both. No real account settings were changed. Logs are in `/tmp/arbitra-completion/`; browser artifacts are in `/tmp/arbitra-checkpoint-e/profit-targets-flow/`.

The final-spec matrix remains an acceptance checklist, not a stable-release claim. Bulk competitor research is corrected to PARTIAL: selecting 25 in-request jobs does not fulfil pause/resume/cancel and 500-profile queued research requirements. Next H work: verify Listing Studio scoring gaps and implement local image editing/export in Creative Studio. Then follow I–N; no `arbitra-stable-v2` tag is warranted yet.

## Checkpoint G — Competitor database and bulk competitor research (19 October 2026)

### What the user gets — `/competitors`
- **Competitor database.** Built from `market_observations`: the eBay rows on pages you captured (product searches, wider searches, sellers' own pages).
  - Grouped by `lower(trim(seller))` in one SQL query. Rows with no seller name are excluded, never counted as one seller.
  - Per seller:
    - listings seen and active listings this week;
    - dated sales in the period, deduplicated by item and sale day;
    - median sold price, excluding "best offer accepted" (the real price isn't shown);
    - price range and how many of your products they compete on;
    - first/last seen, the public profile link and a sold-items link to capture.
  - No revenue, no buyer data, no private seller data.
- **Period and filters.** 7D / 30D / 90D chips, plus a custom period (1–365 days), sort (dated sales, listings, overlap, median price, recency, name), seller-name search, minimum dated sales and "competes on my products". Results are 50 per page with Previous/Next; hundreds of sellers never load at once.
- **Bulk research.** Select up to 25 → `POST /api/competitors/research` runs Seller Intelligence on each, 3 at a time, from stored captures only.
  - The result is saved as a session (`competitor_research_sessions`, migration 0016, RLS owner-select) and can be reopened from "Saved research sessions".
  - Sellers whose own pages aren't captured say so and link to their sold items.
- **CSV export.** The database page (`/api/competitors?format=csv`) and each session (`/api/competitors/sessions/:id?format=csv`). Cells are guarded against spreadsheet formula injection.
- **API listings.** Listings returned by API analyses (the old table) are kept behind a disclosure. It is open when you filter by product, or when there are no captured competitors (demo mode).

### Verification
- vitest: 1,047/1,047 (74 files). `competitor-db` (6): aggregation and case-insensitive dedupe, period, overlap and search filters, paging, a bulk session with the capture link for an uncaptured seller, CSV formula guard, account isolation.
- The `product-sniper-flow` e2e now includes the competitor database, bulk research → session, and the CSV export: 16/16.
- ui-flow 94/94, mobile-flow 29/29, a11y 48 audits with 0 findings.
- Browser audit of the seeded account at 1440 and 390/430:
  - 8 sellers; CSV downloaded; a session was saved; the custom 14-day period rendered.
  - One defect was fixed: the filter form was too tall on phones and now sits behind a disclosure, with the period chips kept visible.

### Known limitations
- Competitor data is limited to what your captured pages showed. Feedback scores appear only for API-sourced listings.
- Pause/resume is not implemented because research jobs read stored data and finish within one request.

## Checkpoint F — Product Sniper, Supplier Finder and Product Substitution (19 October 2026)

### Recovered work
The uncommitted Supplier Match fixes left on the Mac after `eba721a` were kept and finished, not redone:
- `isExactSupplierMatch` needs a 90+ match with no known difference, so a title-only lookalike can't count as the same product.
- `supplierEconomics` charges supplier delivery, competitor postage, your postage setting and configured costs.
- An unknown cost leaves profit uncalculated with the reason. Foreign-currency quotes are never subtracted from GBP.
- The per-process supplier cache shared between accounts was removed.

### What the user gets — `/sniper` (nav: Product Sniper; product page → More actions → Find suppliers)
- **Target.** The product that sells, with buyers' typical sold price, the lowest matched asking price (captures from the last 7 days only), seller count and the matched competitor listings.
- **Supplier Finder.** Every supplier offer the account holds is ranked by identity, then stock, then delivered cost, then delivery days, then recency. Offers come from Companion captures, imported supplier files, manual entries and Amazon list tiles.
  - Each offer shows MOQ, supplier type and dropship only when stated, plus its provenance and the date seen, and always "not verified by Arbitra".
  - A list tile without a variation never duplicates the same listing's product page.
- **Side by side.** Title, brand, model/MPN, EAN/GTIN/UPC, size, colour, quantity/pack and material are compared, each as MATCH, PARTIAL, DIFFERENT or NOT STATED. Attributes neither side states are NOT STATED, never a match.
  - The economics rows show price, delivery, delivered cost, estimated profit, margin and return on cost.
- **Identity classes.**
  - IDENTICAL: GTIN or model match, a 90+ match score, and no difference or variation conflict.
  - LIKELY SAME: 75+ with no differences but no identifier — confirm before buying.
  - SUBSTITUTE: anything else above 35, with its differences listed.
  - Accessories and low matches are dropped.
- **Recommended price.**
  - Default: a penny under the lowest matched asking price when that is within what buyers paid and above your minimum (the larger of minimum profit and minimum margin, solved with the same fee engine).
  - Otherwise: the minimum, with the reason.
  - If the minimum exceeds what buyers paid, it says so ("too expensive to compete").
  - Without sold evidence it prices from your minimums only.
  - Without supplier delivery or a postage setting it gives no price.
- **Product Substitution.** Cheaper alternatives (known delivered cost and a positive saving only), with margin and differences, and a clear "list it as itself — never as the original".
- **Create listing draft** carries the product into Listing Studio.

### Code
- `src/lib/supplier/sniper.ts` — pure engine: offer facts, identity class, delivered economics, price recommendation, comparison rows, ranking, dedupe, `snipe`.
- `src/lib/services/supplier/sniper-service.ts` — owner-scoped reads: product case, supplier offers (365 days, 3,000 maximum), market history.
- `src/components/supplier/sniper-view.tsx`, `src/app/(app)/sniper/page.tsx`.
- Supplier CSV import (`ingestion/detect.ts`, `normalize.ts`) accepts optional EAN/GTIN/UPC, Model, MPN, MOQ, Supplier type, Dropship and Material, stored as stated.
- No migration.

### Verification
- **Typecheck, lint, build:** pass.
- **vitest:** 1,037/1,037 (73 files).
  - New: `product-sniper` (17), `product-sniper-db` (4, including account isolation).
  - Existing: `supplier-comparison` (7).
  - `testTimeout` was raised to 30s for DB tests under parallel load. Two existing DB tests passed alone but timed out at the 5s default with both workers busy.
- **Browser flows** (all headless Chromium in the cloud workspace):
  - New `product-sniper-flow`: 14/14 — a real Data Inbox CSV upload, product page → More actions → Find suppliers, side by side, substitutes, the missing-delivery case, axe, listing handoff, 390/393/430 phones.
  - ui-flow: 94/94.
  - mobile-flow: 29/29.
  - a11y: 48 audits, 0 findings.
- **Visual audit:** the seeded 40-product account plus a wholesale CSV, at 1440 and 390. Three defects were found and fixed:
  - pack "not stated / not stated" was shown as MATCH;
  - an alternative with an unknown cost was counted as cheaper;
  - a duplicate Amazon list-tile offer appeared.

### Known limitations
- Supplier discovery reads only offers the user has captured, imported or entered, plus the optional Amazon Creators API on `/supplier-match`. Arbitra does not crawl supplier sites.
- MOQ and dropship suitability are shown only when a supplier file states them. Reliability evidence beyond the Companies House register check on `/supplier-match` is not available.
- The recommended price assumes the price includes postage to the buyer (conservative: no buyer postage revenue is added).

## Checkpoint E — Price, stock and performance monitoring (19 October 2026)

### Recovery and scope
Claude's partial E recovery: **Unavailable — Claude's workspace was not synced to the Mac before quota expiry.** The user authorised continuing from clean `6f4f08d` on `milestone/live-market-research`. No Git reset, checkout, A–D rebuild, deployment or Checkpoint F work was performed. The D section below remains the historical record of its own measurements.

### Architecture and persistence
- Reuses `product_observations`; migration `0015_monitoring_snapshot` adds one nullable JSONB `monitoring` field. No parallel history tables. Existing owner RLS and product/time indexes remain in use. Migration applied to the configured database.
- `services/monitoring/service.ts` records versioned facts after analysis/import/capture mutations using the existing `getProductCase` authoritative dossier, verdict, confidence and profit calculation. Monitoring never recomputes a commercial verdict. Snapshot writes require owner/product/observation identity and `monitoring IS NULL`; later reads never write or reconstruct past decisions.
- Saving changed calculator assumptions appends through the existing import-observation path (with no import ID), preserving the previous snapshot. Auxiliary recording failure logs only a generic event and does not discard the saved analysis. A failed snapshot is missing history, not invented data.
- `monitoring/engine.ts` contains pure comparisons, structured events, freshness, window coverage, trend and action logic. Future robots can call it; no robots or marketplace writes were added.
- Reads are user-scoped and bounded: at most 100 snapshots per product and 100 products in one ranked query. Product history is fetched on interaction, 20 observations per page. Dashboard covers the 100 most recently updated products; Watchlist sorts stock actions, then price actions, then research actions. Radar labels supplement its existing ranking and decision without changing either.

### Meaning of the recorded facts
- Source cost, typical matched SOLD price, active ASKING median/range, and legitimate imported own-listing price remain separate. Each fact stores its value, currency, observation timestamp, source and provenance. Captured eBay UK prices retain GBP; imports retain their own currency. There is no implicit FX conversion. Own-listing currency is carried through the existing dossier (no scoring changes).
- Captured sold buyer totals and sold item-only prices have different provenance. Imported Product Research is labelled search-level evidence. Asking prices are not sold demand. Null values remain not measured. Profit/margin and all demand, competition, opportunity, verdict, confidence and momentum values come from the canonical case; missing own postage is disclosed.
- Source/sold price alerts require comparable source, provenance and currency, fresh evidence at observation, a changed evidence timestamp, and a difference of at least the greater of 0.10 currency units or 2%. Margin changes use 2 percentage points or a minimum-margin threshold crossing. Competition changes require at least two sellers or 20%. Missing intermediate prices can compare against the preceding non-null observation.
- Explicit IN STOCK / LOW STOCK / OUT OF STOCK are distinct from UNKNOWN and NOT MEASURED. Failure/missing evidence never infers OUT OF STOCK. Freshness is computed from evidence time, not page access or snapshot creation; evidence older than seven days is STALE. Stock actions require fresh explicit out/low stock.
- Performance is IMPROVING, STABLE, DETERIORATING, NEEDS ATTENTION or INSUFFICIENT HISTORY. Opportunity (3 points), margin (2 points), and momentum (5 points) changes establish direction; mixed changes need attention. These labels never replace SELL/WATCH/AVOID/RESEARCH REQUIRED. Tests preserve SELL + DETERIORATING and AVOID + IMPROVING.
- 24H / 7D / 30D / 3M (90 days) require an actual baseline at/before the window start and a recent endpoint (within the shorter of the window or seven days). These are sampled endpoints, not continuous coverage. Eight recorded days cannot establish a 30-day trend. Different currency/postage bases cannot establish a comparable trend.
- PRICE ACTION REQUIRED flags negative profit, below-minimum margin, source increases or margin deterioration. STOCK ACTION REQUIRED flags fresh explicit out/low stock. RESEARCH REFRESH REQUIRED flags missing/stale evidence, unknown stock, worsening verdict or increased competition. Actions are advisory links, not publish/update jobs. Dashboard change counts describe the latest change per product in seven days, not every historical event.

### UI and real account verification
Product monitoring streams below the primary decision, with collapsed paginated provenance history. Watchlist displays current decision plus monitoring status/facts. Command Center retains D's hierarchy and adds four compact counters and an expandable action list. Radar can display NEW OPPORTUNITY, GAINING MOMENTUM or LOSING MOMENTUM from genuine recorded history.

The existing authenticated localhost app was inspected with browser tools: STATUS, Xylla, Tapo and Philips render the panel with **INSUFFICIENT HISTORY**, while their current evidence/decisions remain primary. The real 3M control was verified. Real Watchlist is empty; populated behaviour is covered by isolated browser tests. Command Center and Radar were inspected, including a real research-refresh action linking to its recorded product. Real monitoring layout had no horizontal overflow at 390×844, 393×852 and 430×932. No real product verdict was edited to manufacture a trend.

### Performance comparison
Production builds of clean D `6f4f08d` (separate temporary archive, no checkout) and E used the same existing seeded-catalogue harness: 40 controlled-fixture products, three watched products, radar captures, one cold and two warm loads per route. Isolated PGlite, not the latency-injected PostgreSQL used by the original D benchmark; the tables must not be compared across environments. Times below are warm medians in milliseconds, D → E.

| Route | Server response | LCP | DB queries | Client JS KB |
|---|---|---|---|---|
| Command Center | 228 → 246 | 316 → 332 | 54 → 57 | 222 → 223 |
| Radar | 105 → 110 | 172 → 168 | 30 → 31 | 223 → 223 |
| Analyse | 46 → 33 | 104 → 84 | 21 → 21 | 219 → 219 |
| Product STATUS | 122 → 87 | 228 → 260 | 39 → 40 | 244 → 245 |
| Product Xylla | 105 → 59 | 216 → 116 | 39 → 40 | 244 → 245 |
| Product Tapo | 67 → 66 | 420 → 144 | 39 → 40 | 244 → 245 |
| Product Philips | 58 → 72 | 200 → 136 | 39 → 40 | 244 → 245 |
| Watchlist | 44 → 37 | 104 → 92 | 24 → 25 | 219 → 219 |

Monitoring adds bounded work, not zero cost: one Product query and about 1 KB client JS, three Dashboard queries, one Radar/Watchlist query. The fast primary Product viewport, lazy advanced details, request caching and other D architecture remain. Timing differences are local observations, not a production latency guarantee. The subsequent currency-only correction adds no query/render work.

### Verification and limitations
Verification logs/screenshots and performance JSON are outside Git in `/tmp/arbitra-checkpoint-e/`.

- Full unit/integration suite: **1005/1005**. After the final currency correction, affected monitoring/persistence/analyst tests: **49/49** (including a USD own-listing snapshot).
- Monitoring browser flow: **10/10**, including write-once persistence, price/stock transitions, UNKNOWN instead of false OUT OF STOCK, window honesty, preserved verdict, Product/Watchlist/Command Center/Radar, account isolation and accessibility at all three phone widths.
- Existing desktop UI flow: **93/93**; mobile flow: **28/28**. Full accessibility: **46 page audits, zero blocking/advisory violations**. These green suites were not rerun unnecessarily; affected final workflows were rerun after relevant changes.
- Real database audit: **45 tables, 16 applied migrations, 677 columns, zero issues**. Rollback-only probes verified draft/revision, market history and new monitoring-snapshot isolation under the authenticated role. Client write grants remain absent.
- Final standalone **typecheck, lint and production build passed**. Radar browser flow **15/15** and market-intelligence flow **14/14** passed on the final currency-corrected build. The market flow verified postage changes move the existing decision consistently across surfaces.
- Redacted secret scan: **1,955 files and 1,420 Git history blobs**, zero findings/unsafe public credential variables; `.env.local` remains ignored. No secret values printed.
- Final diff inspection found only intended E source/tests, the minimal migration and its generated schema metadata, the RLS verification enhancement and this handoff. No screenshots, test databases, temporary archives or benchmark logs are committed.
- **Checkpoint E: PASS.** All locally controllable checks above passed. Stop after this checkpoint; no F work authorised or performed.

Limitations: monitoring starts with new successful evidence mutations; old JSON-null observations are not backfilled. Thin or stale history stays insufficient. No continuous inventory feed, scheduled collector, remote listing updates or FX conversion. The summary bounds can omit older baselines/older portfolio products; paginated history remains available (API offset capped at 10,000). Write-once enforcement is in the server service and existing client write restrictions, not a database immutability trigger. Own-listing evidence depends on legitimate linked imports. Existing marketplace/provider limitations continue unchanged. **Checkpoint F is not started.**

## Checkpoint D — Performance, UX and unified dashboard (18 October 2026)

Two agents did this checkpoint. Codex/OpenCode built the first part (latest-analysis read models, cached settings, the Command Center priorities draft, Risk wording, the seller form, lazy charts and the profiling logger). Claude merged that work unchanged from the uncommitted Mac tree, then continued.

### How it was measured
- **Tools.** `scripts/dev/seed-perf-catalogue.mjs` seeds a disposable real-evidence account; `scripts/dev/route-timings-seeded.mjs` measures it.
- **Account.** 40 products, including STATUS, Xylla, Tapo and Philips with sold and active eBay captures, 36 captured supplier products, 3 watched products, and Radar inputs (a wider eBay search, a seller's pages, an Amazon Best Sellers list). Seeding uses local fixtures through the real Companion capture script; nothing is fetched.
- **Runs.** Each route gets one cold load, two warm loads, and an in-app navigation from the Command Center. All runs are production builds.
- **Database.**
  - Main comparison: a local PostgreSQL 16 behind a proxy adding 7 ms each way. That gives the ~14 ms round trip measured from this Mac to the Supabase project.
  - "Before" is the same harness against a build of `d3bf34f`.
  - Query counts come from opt-in `ARBITRA_DB_PROFILE=1`. It logs a hashed statement shape and a timestamp, never SQL, parameters or ids.
- **Units.** Milliseconds, warm median.

| Route | Server response before → after | First paint before → after | Main content (LCP) before → after | JS KB before → after |
|---|---|---|---|---|
| Command Center | 1117 → **351** | 1564 → 900 | 1564 → **900** | 222 → 222 |
| Opportunity Radar | 680 → **339** | 1068 → 624 | 1068 → **624** | 223 → 223 |
| Analyse Product | 471 → **80** | 828 → 404 | 828 → **404** | 219 → 219 |
| Product (STATUS) | 143 → **86** | 340 → 288 | 1396 → **596** | 347 → 244 |
| Product (Xylla) | 144 → **83** | 412 → 396 | 1356 → **600** | 347 → 244 |
| Product (Tapo) | 139 → **82** | 504 → 372 | 1332 → **568** | 347 → 244 |
| Product (Philips) | 139 → **81** | 436 → 260 | 1464 → **564** | 347 → 244 |
| Seller Intelligence | 282 → **149** | 568 → 500 | 568 → **500** | 224 → 224 |
| Market Pulse | 913 → **87** | 1232 → 276 | 1232 → **672** | 207 → 207 |
| Scanner | 135 → **113** | 456 → 364 | 456 → **364** | 219 → 219 |
| Watchlist | 539 → **250** | 772 → 488 | 772 → **488** | 219 → 219 |
| AI Analyst | 143 → **86** | 516 → 324 | 516 → **324** | 225 → 224 |
| Multi-Agent | 143 → **80** | 472 → 332 | 472 → **332** | 233 → 233 |
| Bulk Listing Studio | 144 → **82** | 452 → 376 | 452 → **376** | 331 → 330 |
| Listing Studio | 230 → **154** | 544 → 544 | 544 → **544** | 276 → 275 |
| Data Inbox | 181 → **145** | 472 → 420 | 472 → **420** | 324 → 323 |
| Settings | 198 → **113** | 516 → 508 | 516 → **508** | 236 → 235 |

Targets:
- **Stored product, first meaningful content ≈1 s:** met — the main content appears in 0.56–0.60 s.
- **Warm navigation 0.5–1 s:** met — in-app navigation measured 145–584 ms.

**Queries per page load** (embedded PGlite, including link prefetches):

| Route | Before | After | Notes |
|---|---|---|---|
| Product pages | 56 (22 repeated) | 39 (1 repeated) | |
| Seller page | 25 (15 repeated) | 8 (0 repeated) | |
| Radar | 37 (12 repeated) | 34 (4 repeated) | |
| Command Center | 79 (39 repeated) | 68 (21 repeated) | The after figure now includes the streamed Radar, Market Pulse and recent research. |

### Bottlenecks found and what changed
- **Sequential round trips were the main cost on a remote database.** One page used to wait 5–8 database round trips, one after another.
  - **Layout:** settings and API connections are read together, alongside the unread-alert count.
  - **`getProductDetail`:** six queries now run as one round trip.
  - **`buildDossiers` and `getPulseItems`:** settings are read alongside the latest analyses.
  - **Imported evidence:** two round trips instead of four, with market history started straight away.
  - **Product market view:** the market reads now start before the decision is known; only the computation waits for it.
  - **Radar:** unlinked eBay rows load alongside the product case files.
  - **Command Center:** external sources and known sellers are read in parallel.
  - **Sellers:** the seller's evidence loads in parallel with known sellers.
  - **Discover:** scans and categories load in parallel with the Radar.
  - **Watchlist:** only the latest analysis per product, read in parallel with alerts and case metrics.
- **Duplicate reads within one render** are removed by `src/lib/services/request-cache.ts`:
  - React `cache` scope, never shared between requests or users.
  - `getUserContext`, settings, imported evidence and observations are each read once per render.
  - A shared value is reused only when the second caller's clock is within a minute of the first, so time windows never drift.
- **Unbounded reads** (Codex): the latest analysis per product uses `DISTINCT ON`, not every historical result's JSON. Watchlist now does the same.
- **Connection pool:** PostgreSQL pool raised from 5 to 10 (`DB_POOL_MAX`, capped at 30), so a page's ~12 parallel reads take one round of round trips, not three. Idle connections are kept for 60 s instead of 20 s, so returning readers don't pay the ~0.4 s TLS reconnect to Supabase.
- **Indexes:** none added. The query timeline showed time spent waiting between sequential round trips, not slow statements (each statement returned within one round trip at this data size). No migration in D, and RLS is unchanged.
- **Caching and revalidation:** no cross-request cache. Every page stays dynamic, and decisions are always computed from the stored evidence at request time, so nothing can show a stale verdict.

### Lazy loading and streaming
- **Command Center:** the first viewport renders from the stored case files. Today's opportunities (Radar), Market Pulse and recent research stream in their own Suspense boundaries, with fixed-height placeholders so there is no layout shift.
- **Analyse:** recent products stream below the form.
- **Market Pulse:** the body streams under the header.
- **Settings:** the optional local Obsidian health check streams, so it never blocks Settings.
- **Product page:** the saved external context streams (Codex). Recharts loads only when a chart scrolls into view (Codex) — this is the 347 → 244 KB JavaScript drop.
- **Images:** `src/lib/images.ts` requests Amazon and eBay images at the displayed size (2x). Other hosts are never rewritten. Images load lazily, except the first-viewport product picture, and have fixed width and height. Every marketplace image goes through `ProductImage`, which shows a placeholder instead of broken-image text.

### UX
- **Command Center — TODAY'S PRIORITIES.** It shows:
  - decision counts that match each product page's decision exactly;
  - today's opportunities: the top Radar finds, strongest first, each with a label and a why;
  - products needing attention: AVOID first with the reason, then RESEARCH REQUIRED with what is missing;
  - recent market changes;
  - listing actions: CREATE LISTING per SELL product, plus one bulk action that carries the product ids.
- **Risk panel:** titled "AVOID decisions only — not your whole portfolio", with a count line reading "n AVOID of N researched products".
- **Product page:** unchanged structure — decision, why, freshness and one primary action (GET EBAY MARKET DATA / REFRESH MARKET DATA / CREATE LISTING / the single blocking gap). CREATE LISTING opens Listing Studio with the product.
- **Listing handoff:** `/studio/bulk?product=<id>&product=<id>` offers "Create N drafts" for exactly those product ids. It never re-resolves a title or URL, and products already in the queue are not offered again.
- **Seller page (Codex):** username and FIND THIS SELLER'S WINNING PRODUCTS first; advanced filters and the live API lookup sit behind "Advanced filters and live listing lookup"; no API-limitation banner.

### Verification
- **Typecheck, lint and build:** pass.
- **vitest:** 990/990 across 68 files. New tests: `performance-read-models` (Codex) and `images`.
- **Browser flows:**
  - ui-flow 93/93
  - mobile-flow 28/28
  - a11y-audit: 46 page audits, 0 blocking, 0 advisory
  - opportunity-radar-flow 15/15, including the seller step and 390/393/430 phones
  - market-intelligence-flow 14/14
  - product-pipeline 40/40, with 24 accessibility audits clear
  - real-evidence-flow 65/65
- **Manual visual audit:** headless Chromium (Playwright) on the seeded account. 13 screens at 1440 and 390: Command Center, Radar, Analyse, STATUS and Philips products, Seller, Pulse, Watchlist, Listing Studio, Bulk handoff, AI Analyst, Data Inbox, Settings. Results:
  - no horizontal overflow, no broken images, no oversized images, no page errors;
  - every 404 was a deliberately blocked Amazon image showing its placeholder;
  - one defect found and fixed: the RESEARCH REQUIRED count spilled out of its tile at 390 px;
  - a scripted check confirmed the counts total the researched products and that the bulk handoff creates both drafts.
- **What wasn't checked:** the audit used Playwright in the cloud workspace, not the desktop app's browser. The live Supabase account was not opened in a browser in this checkpoint.

### Known limitations
- **Local embedded PGlite** can't overlap queries with rendering, so streaming gives no benefit there. The Command Center on PGlite now does slightly more work (it includes Today's opportunities): warm server response 477 → 575 ms. PostgreSQL/Supabase is where the gains above apply.
- **Market Pulse and the Command Center's Radar section** still compute each product's opportunity separately from the Command Center case files (duplicate CPU, off the first viewport). A shared per-render portfolio snapshot would remove it.
- **Pulse decisions** still wait for the pulse (sequential, inside the streamed body).


## Checkpoint C — Opportunity Radar / Product Hunter / Winning Product Finder

**Branch:** `milestone/live-market-research`.
- Commits so far: Checkpoint A `bb6a223` and `efc6329` (OpenCode: verdict calibration, missing seller identities never counted as one seller) → B `9ca732a` (OpenCode: seller winning products from public pages, API optional) → B fixes `6268c2f` → C `45cfaf7` (Opportunity Radar) → C2 (this commit: Amazon list capture).

### Checkpoint B fixes (`6268c2f`)
- **Stale Companion bundle.** The committed bundle still dropped `_ssn`/`_sasl` from captured URLs, so seller pages never reached Seller Intelligence. It has been rebuilt.
- **Exact seller matching.** Seller lookups used a substring match, so `clockhub_uk` also picked up `clockhub_uk2`. They now use the exact parsed seller filter (`src/lib/market/seller-scope.ts`).
- **Seller pages kept out of product markets.** A seller page was auto-linked to a product when its keyword matched, which made one seller's listings that product's whole market. Seller pages are now never linked to a product, in either the popup or the server.
- **Account deletion.** eBay account deletion now also removes the deleted seller's own captured search pages.
- **Test timeout.** vitest `hookTimeout` is now 60s. In-memory PGlite migrations exceeded the 10s default when every worker was busy — a slow machine, not a code defect.

### What the user gets
"I don't know what to sell" → **Opportunity Radar** (`/discover`, nav "Opportunity Radar"):
- **Input.** Arbitra reads only what the user has already captured or imported:
  - their products (with the same decision engine as the product page);
  - eBay searches captured with the Companion (rows grouped into products);
  - sellers' pages (one seller's sales, labelled as such);
  - supplier pages saved without making a product;
  - Product Research rows (search-level, never this exact product);
  - single eBay listings (asking price only).
- **Pipeline.** The same product seen in several places becomes ONE candidate:
  - matched by identity keys first, then by EXACT/STRONG peer identity;
  - never across variants, pack sizes or "for / replacement" parts;
  - two of your own products are never merged.
- **Labels.** STRONG OPPORTUNITY / PROMISING / WATCH / NEEDS RESEARCH / REJECTED map to SELL / WATCH / WATCH / RESEARCH REQUIRED / AVOID.
  - Only your researched products can be STRONG.
  - A candidate found only in a wider search or one seller's pages is at most PROMISING.
- **What gets rejected:**
  - user choice ("Not interested", reversible);
  - a product decision of AVOID;
  - a serious product risk (an unread brand is a check, not a rejection);
  - a loss, or profit below your minimums, but only when the buyers' postage is part of the sold price.
- **Hidden noise.** One-off eBay items (≤ 1 sale, ≤ 1 listing, no supplier) are counted, not shown.
- **Ranking:** label, then evidence scope, demand, recent sales, profit, freshness.
- **Explanations.** At most three plain reasons per card and ONE next step.
- **Each card shows:**
  - demand (with its scope);
  - typical SOLD price (never an asking price);
  - supplier price;
  - est. profit (fees from Settings; "before your postage" when postage isn't set);
  - where it was seen.
- **RESEARCH THIS PRODUCT.**
  - Creates a normal product from what Arbitra already knows: title, brand, model, GTIN and the captured supplier offer, which is linked to the new product.
  - Copies the wider eBay searches it was found in into the product's market history, re-matched to its identity. Seller pages are never copied.
  - The product page opens with market data already present.
  - With no supplier yet, the product starts as "Supplier not chosen yet". The next Companion capture of the SAME product's supplier page completes it instead of creating a duplicate.
- **"What should I sell?"**
  - The AI Analyst (TOP_OPPORTUNITIES) lists your qualifying products plus radar candidates, marked PROMISING · NOT RESEARCHED YET, with provenance and the next step.
  - It makes no "bestseller", "#1" or "guaranteed" claims.
- **Command Center.** The old product scatter is renamed "Your products map" and links to the radar. The official-API discover form moved to Advanced on the radar page.

### Code
- `src/lib/opportunity/cluster.ts` — blocked identity clustering (`clusterByIdentity`, `samePeer`). Seller grouping now uses it too.
- `src/lib/opportunity/radar.ts` — `buildRadar`, pure.
- `src/lib/opportunity/labels.ts` — client-safe vocabulary.
- `src/lib/services/opportunity/radar-service.ts`:
  - `loadRadarInput`, `getOpportunityRadar`, `promoteCandidate`, `rejectCandidate`, `restoreCandidate`;
  - evidence reuse via `adoptSnapshot`.
- `src/app/api/opportunities/route.ts` — GET and POST (promote / reject / restore).
- `src/components/opportunity/radar-view.tsx`.
- Analyst: new tool `getOpportunityRadar` (planner, catalogue, executor, agents' least-privilege map `radar`), plus `radarItem` in `compose-portfolio.ts`.
- `capture-service.ts`: a "Supplier not chosen yet" product is completed by the matching supplier capture.
- `seller-products.ts`: exports `groupObservedProducts`; products carry item ids, snapshot ids and identifiers.
- Migration `0014_opportunity_radar`, additive with RLS:
  - adds `opportunity_actions` (one row per candidate key: rejected / promoted, all identity keys, product id);
  - widens the `companion_captures` page-type check for C2's `source_list`.

### C2 — supply-side discovery: Amazon search and Best Sellers lists
- **New page type and adapter.** Page type `source_list` with adapter `amazon_list` (`src/lib/companion/adapters/amazon-list.ts`).
  - Pages: `/s?k=…` search, Best Sellers, New Releases, Movers & Shakers.
  - Each product tile gives: ASIN, title, price, stars, ratings count, list rank, badge, "bought in past month" text (kept as text), sponsored flag, image.
  - Never reads the header ("Deliver to …"), account or basket.
  - The guard keeps only `k`, `i`, `rh`, `page`, `s` on Amazon `/s` URLs (`crid`, `qid`, `ref`, `sprefix`, `tag` are dropped).
- **Popup.** Shows "N products (M with a price)" and a **SAVE N PRODUCTS TO RADAR** button, then **OPEN OPPORTUNITY RADAR**.
- **Server.** Each priced tile becomes a loose supplier offer (supplier observation with no product, stock "unknown"). No product is created. Tiles without a price are skipped and counted.
- **On the radar:**
  - A list item alone is NEEDS RESEARCH. Amazon's rank is shown as "#2 in Best Sellers in … — their own signal, not eBay sales" and only orders items with the same evidence.
  - When eBay demand for the same product is captured, the offer merges into that candidate and prices its profit.
  - A product-page capture (delivery, stock) is preferred over a later list tile for the same item.
- **Supplier delivery.** An unshown supplier delivery charge is left out of the profit estimate and stated ("before supplier delivery and your postage"). It is never treated as free.

### Verification (Checkpoint C code)
- Typecheck and lint clean.
- **vitest 985/985 across 66 files** (after C2). New suites:
  - `opportunity-radar` (14): classification, profit, supplier delivery, rejection, dedupe, ranking, blocked-matcher speed;
  - `amazon-list` (5 + reused capture suite): adapter, privacy, URL params, storage as loose offers, merge with eBay demand;
  - `opportunity-radar-db` (10): real capture storage, discover → dedupe → reject/restore → promote with reused sales and supplier link → supplier completes a no-supplier product → analyst "What should I sell?".
- Production build OK.
- **Playwright on production builds:**
  - new `opportunity-radar-flow.mjs` 13/13: empty state, captures, one PROMISING candidate, filters, reject/restore, analyst, Amazon Best Sellers via the popup, RESEARCH THIS PRODUCT, same decision on radar and page, dashboard link, 390/430 phones, axe clean;
  - extension-load 3/3
  - live-market-flow 15/15
  - market-intelligence-flow 14/14
  - real-evidence-flow 65/65
  - product-pipeline 40/40 + 24 axe audits
  - ui-flow 93/93
  - mobile-flow 28/28
  - a11y-audit: 46 page audits, 0 blocking
- **Database:** migration 0014 applied to the deployed Supabase database with `npm run db:migrate`. `scripts/verify-database.mjs` found 45 tables, 15 migrations and 0 issues; the draft and market ownership probes passed and were rolled back.
- **Secret scan:** 0 findings across 1,880 files and 1,367 history blobs; `.env.local` ignored.
- Not re-run in C: obsidian-flow (offline). Obsidian code is untouched.

### Known limitations
- The radar is only as wide as what the user captures. No background crawling until the robots checkpoint (I), and even then only permitted sources.
- Wider-search groups count only rows grouped as the same product. Their demand is "at least" when coverage is partial, and the sold price may exclude buyers' postage (shown, and then never used to reject).
- The Amazon list reader is checked against controlled fixtures. Amazon changes its markup often, so if a live page yields no tiles the popup says so and nothing is saved.

---

## Live Market Data + Product Research Experience, 17 October 2026 (never tagged — work continued in the checkpoint plan above)

**Branch:** `milestone/live-market-research`, cut from `arbitra-market-intelligence-v1` (`06e0ec5`). `main`, `arbitra-stable-v1` and `arbitra-market-intelligence-v1` untouched.
- Checkpoints: A `0be94c7` (Codex work recovered) → B `c4b436d` (evidence integrity + orchestrator) → C `a0d0ed1` (STATUS regression, guided journey, one decision in the Companion) → C2 `2a61a74` → C3 `48f9d2e` (ARBITRA CORE agrees with the page) → `0e66827` (dialog focus) → `bac9dbf` (guided capture survives eBay's sign-in redirect).
- Work started by Codex (research state, guided links, query builder, classification fix, adapter v2 fields) was recovered, completed and kept. Nothing was reset or reverted.

### What the user does now
Supplier product → **GET EBAY MARKET DATA** → open the eBay sold search → press the Companion → open the active search → press the Companion → back in Arbitra the result is complete: demand, momentum, competition, typical sold price, est. profit, market rank, SELL / WATCH / AVOID / RESEARCH REQUIRED, then the one next action (e.g. "Set your postage cost", CREATE LISTING). Providers, observations, imports and IDs stay out of sight; Product Research, Data Inbox and CSV imports are under Advanced details.

### What changed
- **STATUS classification:** "STATUS 4 Way Socket Extension Lead (4WS1M20)" was called a mains heating appliance because a bullet said it can power a heater.
  - `applianceFields()` in `product-risk.ts` now reads only the title, category leaf and type specs, cuts at "for / compatible with", and excludes extension leads, power strips, lamps, lint removers and heater covers.
  - Regression cases: extension lead, power strip, USB extension, electric heater, fan heater, kettle, lamp, lint remover.
- **Evidence integrity (bugs found by Codex):**
  - Unknown postage stays unknown. A row's total is only computed when postage is shown, and the median total is only used when at least half the rows show postage.
  - Unnamed sellers are never counted as extra sellers. Seller metrics need at least 3 named sellers and 60% coverage; otherwise competition comes from the listing count, with the text "at least N sellers".
  - Active listings older than 7 days (`CURRENT_ACTIVE_MAX_DAYS`) are history, not current competition. Gap `STALE_MARKET_DATA` → "STALE — REFRESH MARKET DATA".
  - Profit's sale price comes, in priority order, from: matched SOLD results → Product Research sold price → your target → unavailable. Active asking prices never price a sale. Missing own postage shows "before your postage".
- **One research orchestrator** (`src/lib/market/orchestrator.ts`, `orchestrateResearch`):
  - Returns state, query, freshness (LIVE this session / FRESH ≤24h / RECENT ≤7d / STALE), evidence present/missing, coverage (NONE / LIMITED / FAIR / GOOD), ONE next action and at most two follow-ups.
  - Product Research is offered only when Settings → Data sources says the user has it (`productResearchAvailable`, default off).
- **Guided capture:**
  - `market-research-dialog.tsx` has an editable generated query ("STATUS 4 way extension lead 1m white 4WS1M20") and links tagged `#arbitra_product=…&arbitra_step=sold|active`. It polls `GET /api/products/[id]/market-research?since=` only while open and ticks off each side.
  - The Companion links a page whose search is the generated query automatically (server and popup), offers OPEN ACTIVE SEARCH, then RETURN TO ARBITRA.
  - eBay now asks for sign-in before showing sold results (seen on the live site). Its redirect drops the URL fragment, so the popup infers the step from the page's own filters (`inferGuidedMarketContext`) and the dialog tells the user to sign in on eBay as usual. Sign-in pages are never captured.
- **Companion:**
  - On the Arbitra page it shows "CONNECTED TO ARBITRA — Open an Amazon or eBay page to capture it."
  - When disconnected or expired it shows one setup action.
  - After a save it shows Arbitra's own decision ("Arbitra's decision: WATCH · Moderate"), never a separate verdict.
- **Product page:**
  - The first screen has: image, title, source and cost; one verdict, score and evidence strength; market-data freshness; one primary action; six rows (Demand, Momentum, Competition, Typical sold price, Est. profit, Market rank); WHY in at most 3 lines; and "Then" follow-ups.
  - 6M / 1Y read "BUILDING HISTORY" until 80% of the window is covered. Rank reads "Building market benchmark" until there are 5 comparables.
  - Secondary actions sit in a More actions menu. Research evidence (coverage, ARBITRA OBSERVED SELL-THROUGH, limitations, imports) and the marketplace policy are in Advanced details, closed by default and remembered.
- **Same decision everywhere:**
  - The Evidence Auditor now accepts the matched-SOLD-median basis as sold evidence. This was the cause of ARBITRA CORE saying RESEARCH MORE while the page said WATCH.
  - The AI Analyst's key facts name matched sold results, competition, freshness and evidence strength, and say "observed public market data, not complete platform-wide sales".
- **Obsidian:** not rebuilt. Still user knowledge only; offline behaviour re-verified.

### Verification
- **Final code:**
  - Typecheck and lint clean.
  - **vitest 890/890 across 57 files**, run in four batches with `--maxWorkers=2`. New suites: live-market-identity, market-integrity (9), market-orchestrator (7), status-regression (7) and guided-market (2).
  - Companion bundle regenerated.
- **`0e66827` (production build):** new `live-market-flow.mjs` 15/15. It runs the STATUS journey through the real capture script and popup, on 390 / 393 / 430 phones, plus the dialog on a phone.
- **Checkpoints C2 / C3 (production builds, disposable accounts):**
  - market-intelligence-flow 14/14
  - ui-flow 93/93
  - mobile-flow 28/28
  - a11y-audit: 46 page audits, 0 blocking
  - real-evidence-flow 65/65
  - product-pipeline 40/40 + 24 axe audits
  - extension-load 3/3
  - obsidian-flow (offline): 19 checks + 15 axe audits
- **Cross-screen probe (STATUS):** Companion, product page, Command Center, Watchlist, History, Analyse, Market Pulse, Discover, Scanner, AI Analyst and Multi-Agent all show WATCH, before and after setting postage.
- **Database:** `scripts/verify-database.mjs` found 44 tables, 14 migrations, RLS on every table and 0 issues; the market ownership probe passed. No new migration in this milestone.
- **Secret scan:** 0 findings.

### Known limitations
- Public eBay sold results are a sample of roughly the last 90 days, visible only when signed in to eBay. 6M / 1Y build up from the user's repeated captures.
- "Observed sell-through" is Arbitra's ratio of observed sold to observed active, never an official eBay figure.
- Market rank needs at least 5 observed comparable products.
- eBay's official API is still unavailable and is not circumvented. Every capture is started by the user; there is no background crawling and no private Seller Hub pages.
- Momentum on a single, complete 90-day capture can read RISING FAST; it settles as captures repeat.
- The AI Analyst's JSON keeps an internal `basedOn.classification` field (e.g. INVESTIGATE). It is never shown; the visible verdict is the one decision.
- The user's real Obsidian vault runs on their Mac's localhost and couldn't be reached from the build session; offline mode was verified.
- The live eBay UK sold page for the STATUS search was checked by hand by the user: sold listings, sold dates, prices and sellers were all present. The build session's browser, not signed in to eBay, was redirected to sign-in, so the Companion's reader was not re-run on the live page from there. Fixtures cover both the `.s-item` and `.s-card` layouts.

---

## Market Intelligence Foundation, 17 October 2026 (tag `arbitra-market-intelligence-v1`)

**Branch:** `milestone/market-intelligence-foundation`, cut from `arbitra-stable-v1` (`074f1b4`). `main` untouched. Checkpoints `ffa1a92` → `00c5f86` → `04fe24c` → `e6dc053` → this commit.

### What it does
Answers "does this supplier product sell on eBay UK, and how well?" for 7D / 30D / 3M / 6M / 1Y. The answer comes only from public eBay results pages that the user captures with the Browser Companion. Nothing is fetched or estimated in their place.
- **Capture:** `ebay_search` adapter for `/sch/` pages: search, SOLD (`LH_Sold=1`) and COMPLETED (`LH_Complete=1`).
  - Reads every visible row: price, postage, condition, seller, sold/ended date, "N sold" (kept as text, never treated as dated sales), Best Offer, Sponsored and position.
  - Supports both the `.s-item` and `.s-card` layouts.
  - The popup's "Compare with your product" links a page to a product.
  - Companion `?product=…&market=1` gives eBay UK sold and active links built from the product's identity. The user opens them; Arbitra never fetches them.
- **Storage (migration `0013`, additive, RLS):**
  - `market_snapshots`: one row per captured page.
  - `market_observations`: one row per result, each with its identity match.
  - Captures are never overwritten. Identical same-day captures are recorded as duplicates.
- **Engine (`src/lib/market/*`, pure):**
  - Identity: EXACT / STRONG / POSSIBLE / WEAK / NOT A MATCH. Only EXACT and STRONG count as this product.
  - Data cleaning: duplicates, non-GBP, malformed/future/stale dates, hidden Best Offer prices.
  - Coverage-honest windows: a window is MEASURED, or "AT LEAST" when coverage is partial, or named as a gap (NEEDS MARKET DATA / NOT MEASURED YET / NO HISTORY YET). Never shown as zero.
  - Velocity and trend.
  - Price intelligence: median buyer-paid total, Tukey outlier removal, stability.
  - Competition: sellers, concentration, saturation, undercutting.
  - Seasonality: EVERGREEN / SEASONAL / EVENT-DRIVEN / TEMPORARY SPIKE / DECLINING, or "POSSIBLE …" on short history.
  - Evidence confidence: one capture day is never STRONG; copies are not independent.
  - **Arbitra Market Rank:** relative to at least 5 comparable products the user has observed ("Top 8% among …"). Never framed as an eBay-wide position.
- **One decision:** market evidence feeds the same case every surface uses.
  - Demand scope becomes "product" and the sold price is `observed_sold` (DIRECTLY OBSERVED).
  - Strength is capped unless market confidence is STRONG.
  - An unset postage cost still holds SELL at WATCH.
- **Product page (ADHD-first):**
  - Verdict, then a period selector (`?period=`, default 30D).
  - 8 tiles: source cost, market rank, demand, trend, competition, typical sold price, est. profit, confidence.
  - WHY (at most 4 lines), WHAT TO DO NEXT (at most 3 actions), and evidence progress (product facts / supplier / eBay market / price history / own sales).
  - Everything else is under a closed **Advanced details**: per-period market table, the full brief and every earlier section. It opens on `#section` links and remembers the choice in localStorage `arbitra.advanced`.
- **Policy UX:** the eBay retailer drop-shipping rule now appears once, as a small "Marketplace policy ⓘ" disclosure (product page and Settings). The inline warning paragraph is gone.
- **Wording:** the literal "UNKNOWN" is gone from normal UI. Certainty labels are CONFIRMED / USER SET / ESTIMATED / NEEDS EVIDENCE; missing values read NOT SHOWN / NOT MEASURED YET.

### Bugs found and fixed in this milestone
- Payload builder dropped results sections.
- Matcher capped identifier-matched titles at 50 (EXACT rows were lost).
- POSSIBLE-only sales were read as VERY LOW demand.
- Observed sold price was labelled "asking prices".
- Matched sold results weren't counted as sold data in the verdict's advice.
- "Competing sellers is unknown" appeared despite captured sellers.
- WEAK_MATCH concern fired for market-matched products.
- An Advanced details choice was lost when toggle events coalesced.
- product-pipeline e2e read the page before Advanced details opened.

### Verification (final code)
- Typecheck and lint clean.
- **vitest 832/832 (52 files)**, including new market-engine (22), market-capture (4), market-db (PGlite end to end, 10) and market-summary (7) suites.
- Production build OK.
- **Playwright (production builds, disposable accounts):**
  - ui-flow 93/93 (demo server)
  - mobile-flow 28/28
  - a11y-audit: 46 page audits, 0 blocking
  - real-evidence-flow 65/65
  - product-pipeline 40/40 + 24 axe audits
  - extension-load 3/3; companion build check up to date
  - obsidian-flow (offline): 19 checks + 15 axe audits
  - **new `market-intelligence-flow.mjs` 14/14**: fixture eBay pages at eBay URLs read by the real capture script; popup linking; two capture days; period switching never changes the decision; WATCH → SELL after setting postage, agreeing with the AI Analyst; Advanced details default/remember/hash; 390/393/430 with no overflow, ≥ 44px taps and axe clean.
- **Supabase:** migration 0013 applied. `scripts/verify-database.mjs`: 44 tables, 14 migrations, RLS on every table, 0 issues. The new market ownership probe passed (each user sees only their own market rows; client writes refused; rolled back).
- **Secret scan** (`scripts/secret-scan.mjs`, Mac): 0 findings across 1,813 files and 1,183 history blobs; `.env.local` ignored; no unsafe public variable names.

### Known limitations
- Coverage depends on what the user captures. eBay shows about 90 days of sold results, so 6M/1Y build up over time and show "AT LEAST" or NO HISTORY YET until then.
- A single results page is never treated as the whole market.
- Market Rank needs at least 5 observed comparable products before it ranks.
- eBay's official API is still unavailable and is not circumvented. No background monitoring, no private Seller Hub pages.
- The cross-route crawl (37 routes × 4 sizes) was not re-run in this milestone; every route the suites above visit was checked for overflow and errors.

---

## FINAL — Complete Application Overhaul, 14 October 2026 (tag `arbitra-stable-v1`)

**Branch:** `milestone/final-product-hardening` (cut from tag `obsidian-knowledge-vault-v1` = `4343391`). `main` untouched. Finished and tagged `arbitra-stable-v1` after every check below passed. This section supersedes everything below for decision, confidence, profit and product-page behaviour.

### Baseline before any change (4343391)
Typecheck, lint, build clean; vitest 766/766; ui-flow 93/93 (**needs `DATA_MODE=demo` + `ALLOW_DEMO_DATA=true`** on the server — with only `ALLOW_DEMO_DATA=true` it fails 28 steps); mobile-flow 28/28; a11y 46 audits / 0 violations; product-pipeline 40/40 (+24 axe); real-evidence-flow 65/65. A crawl of all 37 routes at 1440 and 390 (real-evidence account with URL-only, Companion-captured and manually-entered products) found no 5xx, console errors, overflow or raw errors — the problems below were found by **visual review**, not by the suites.

### Audit log (FOUND · SEVERITY · AREA — CAUSE → FIX · STATUS)
| ID | Sev | Area | Found | Cause → fix | Status |
|---|---|---|---|---|---|
| F1 | CRITICAL | Product page | Header said SELL/68 with "88 VERY HIGH" confidence while the Product Opportunity panel said INSUFFICIENT DATA · 37% LOW; two different risk scores (56 vs 42) | Page rendered the classic eBay-API analysis panel beside Commerce Intelligence → product page rebuilt around ONE decision brief from the analyst case; classic panels only appear (in a "Marketplace" section) when marketplace listings exist; scores card no longer shows its own verdict | FIXED (unit + visual) |
| F2 | CRITICAL | Intelligence maths | VERY HIGH / HIGH confidence and STRONG SELL from one user-typed, query-level Product Research row ("only 5 supporting data points" labelled VERY HIGH; "5 independent sources") | No evidence-scope caps → new evidence strength (Strong/Moderate/Weak/Research required) in `src/lib/analyst/decision.ts`; analyst confidence capped by strength (`capByStrength` in case.ts); intelligence confidence capped (query-level research → MEDIUM ≤69, estimates → LOW ≤49, no exact match → MEDIUM) in `opportunity.ts`/`evidence.ts`/`core.ts` (`capConfidence`, `SCOPE_CAP_*`); STRONG SELL only on product-level evidence (own sales / matched sold data) | FIXED (unit) |
| F3 | HIGH | Coherence | Same product: STRONG SELL (Command Center), SELL/INVESTIGATE (product), INSUFFICIENT DATA (Analyse/History/Watchlist), SELL (agents) | Three engines/vocabularies → one decision vocabulary SELL / WATCH / AVOID / RESEARCH REQUIRED everywhere (`decisionFromVerdict`, `decisionFromAnyVerdict`, `DecisionChip`, `decisionWord`); `VERDICT_LABELS` now "SELL · STRONG EVIDENCE", "RESEARCH REQUIRED", "AVOID · SERIOUS CONCERNS"; Command Center, radar, agents, analyst, watchlist, history, analyse, dashboard cards, discover use the canonical case (`src/lib/services/analyst/product-case-service.ts`: `getProductCase`, `getProductDecisions`) | FIXED (unit + visual) |
| F4 | HIGH | Companion / Amazon | Star distribution accepted without validation (identical %, sums ≠ 100) and shown as DIRECTLY OBSERVED | `distribution()` → row-by-row `starRow` (text / aria-label / filterByStar link / meter) + `validateStarDistribution` (≥3 levels, sum ~100, no duplicates, identical-% rejected); rejected → `unavailable` + adapter note shown in the popup; extension rebuilt | FIXED (unit) |
| F5 | HIGH | Companion parser | "FREE delivery Thursday, 8 October" captured 13 Oct → 360 days, +6 "slow delivery" risk | `deliveryDays` rolled any past date into next year → only across the year boundary, >60 days = unknown; ingestion `parseDeliveryDays` also fixed ("11 days" was read as 1 day); legacy stored values >60 ignored in `supplierRowToEvidence`; capture view says "not reliable" | FIXED (unit) |
| F6 | HIGH | Profit | Product page assumed £0 own postage; Bulk said UNAVAILABLE; calculators ignored the imported avg sold price; blank calculator showed invented example prices (£10 / £22.99) | New setting `fees.postageCostPerOrder` (null = not set → profit is an ESTIMATE that EXCLUDES postage, never silently free); used in analysis/opportunity/dossier maths, Bulk draft defaults, calculators; calculators prefill from the canonical case with the sale-price basis shown; blank calculator starts empty; profit line-by-line with KNOWN / USER ASSUMPTION / ESTIMATE / UNKNOWN in the brief | FIXED (typecheck + unit + e2e) |
| F7 | HIGH | Policy | "Usually 0 when dropshipping" for Amazon items; eBay UK forbids buying from another retailer to ship to your buyer (verified on ebay.co.uk drop-shipping policy) | Compliance note in the brief for retailer-sourced products + Settings fee section; unset postage holds SELL at WATCH | FIXED |
| F8 | MEDIUM | Autopsy | Demand/competition UNKNOWN despite imported Product Research | `AutopsyInput.research` (query-level; never LIKELY on its own) + page loads it | FIXED (unit) |
| F9 | MEDIUM | Demand panel | "Import CSV in Settings" guidance | Points to Data Inbox | FIXED |
| F10 | MEDIUM | Source product card | Badges overlapped; broken image spilled alt text; Category row twice | 2-col grid, truncating badges, client `ProductImage` with pre-hydration failure check, spec dedupe, "Supplier price" label for non-Amazon | FIXED (visual) |
| F11 | MEDIUM | Lists | One row per analysis, classic verdicts, "– → – median" noise | Analyse shows one row per product with the current decision; History marks older rows "earlier snapshot"; readable known-values line | FIXED (visual) |
| F12 | MEDIUM | Capture detail | 24.99 without £, raw `low_stock`, 12483, 1★→5★ | Field-aware formatting | FIXED (not yet re-screenshotted) |
| F13 | MEDIUM | Listing Studio | Titles kept "Safe" but dropped "Dishwasher" ("Pump Safe"), brand recased | Comma segments / compound phrases kept intact; single-word brand styling preserved | FIXED (manual check) — scoring still rates such titles 100 (see outstanding) |
| F14 | MEDIUM | Discover / Scanner | "Observed sold / day" for query-level research; 39.17%; weak evidence ranked like strong | Ranked by evidence strength → decision → opportunity; "≈ Sold / 30 days (search)"; whole-% margins; decision + strength chips; missing match no longer "Risk flagged" | FIXED (visual) |
| F15 | LOW | Sidebar | Active item hidden below the fold at 900px | Scroll active item into view; compact footer | FIXED (re-done in F24) |
| F16 | LOW | Agents | Agent names truncated | Names wrap; chip on second line | FIXED (not yet re-screenshotted) |
| F17 | LOW | Price history | Same-day points charted with duplicate labels | Chart needs ≥2 distinct days | FIXED |
| F18 | LOW | Copy | "0 days ago" | "today / yesterday" | FIXED |
| F19 | MEDIUM | UX (ADHD) | Product page 6,200px / 11,900px phone, walls of "Data unavailable" | Decision first: WHAT ARBITRA KNOWS / THINKS / WHAT IS MISSING / WHAT TO DO NEXT + 10 questions + profit line by line; unconfigured external connectors collapsed to one line | PARTLY — first screen fixed; page still long below the brief |
| F20 | LOW | URL-only product | Duplicate capture actions, self-link | Numbered 3-step guide; no self-link | FIXED |
| F21 | LOW | Competitors | "Analyse a product first" when products exist | Honest empty state (no eBay API, never scraped) with Import / Companion actions | FIXED |
| F22 | HIGH | Data Inbox | A row with an unquoted thousands comma ("Widget,1,234.50,…") was imported SHIFTED (price £1, later columns wrong) with no warning | `processTable` now skips any row with more non-empty values than the header and records a `COLUMN_MISMATCH` error naming the row and the likely cause; semicolon/EU-decimal, TSV and quoted-comma files still import correctly (2 new tests) | FIXED (unit) |
| F23 | MEDIUM | Bulk Listing Studio | Product page showed an estimated profit while the same draft in Bulk said UNAVAILABLE until every cost was typed; fee estimate silently UNAVAILABLE when postage charged was blank | `assessDraft` returns `estimate` (same maths, unentered costs named in `excludes`) and assumes free postage for the fee estimate (labelled); queue card, detail panel and what-if show "ESTIMATE — excl. …"; confirmed `profit` and CSV export unchanged (still need every cost) | FIXED (unit + real-evidence e2e) |
| F24 | MEDIUM | Accessibility | Skip link no longer the first tab stop (F15's `scrollIntoView` moved the sequential-focus start) | Sidebar scrolls its own container (`scrollTop`) instead | FIXED (a11y 46 audits / 0 blocking) |
| F25 | LOW | History e2e | Test clicked the first product link, which is now the current analysis | Test targets `?analysis=` snapshot links | FIXED |
| F26 | HIGH | AI Analyst / agents / Pulse | A second verdict vocabulary leaked into "one decision" surfaces: analyst reasons "Classified SELL/INVESTIGATE …", headline "Why X is SELL — strong candidate — and why the analyst says WATCH", compare table "Classification", Market Pulse badges "INVESTIGATE / SELL — strong candidate", agent findings "classified …", raw "RESEARCH MORE" item badges | Reasons reworded ("The scores support selling: …", "The scores need a closer look: …"); one shared `reasonSubstance()` strips them; explain headline uses the decision; compare table shows Decision + Evidence strength; Pulse rows show the product's canonical decision + strength (`getProductDecisions`); section texts no longer name classifications; analyst list items use `DecisionChip` | FIXED (unit + visual) |
| F27 | MEDIUM | Agents | Headline blamed "MARKET ANALYST MIXED carry …" when the real hold was the unset postage cost; specialist confidence (73) above the evidence cap (69) | Headline cites the analyst's own blocker when the verdict is below SELL; singular/plural fixed; specialist confidence capped by the same evidence-strength cap | FIXED (unit + visual) |
| F28 | MEDIUM | Analyst | "1 product deserve more research — promising but not proven" for a product with no data; WATCH products with only search-level evidence omitted | Needs-research list = undecided products with gaps, contradictions or non-STRONG evidence, reasons from the strength gaps; grammar fixed | FIXED (unit) |
| F29 | MEDIUM | Formatting | Estimates with false precision (39.2%, 20.4%), ISO dates (2026-10-15), "12483 reviews", "£7.5" alert thresholds, raw TOO_LATE | Whole-% estimates (analyst `pct`, classification, opportunity summaries, Pulse), UK dates via new `formatDay` (analyst, seasonal, signals, agents, brief), thousands separators, £x.xx thresholds, readable late-entry labels | FIXED (unit + visual) |
| F30 | MEDIUM | Seasonal | No explicit timing call / WHY NOW / lead time / evergreen list (spec) | `timingCall()` → TOO EARLY / RESEARCH NOW / LIST NOW / LATE ENTRY / TOO LATE with a calendar-only WHY NOW; cards show Lead time (+ list-by date when reachable) and Peak window; page lists EVERGREEN products (no UK event in the next year) | FIXED (unit + visual) |
| F31 | HIGH | Scanner / Sellers | A seller scan without eBay data ended "No results matched your filters — try a lower minimum…" (blamed the filters); "Processed 0 / …" | Honest empty state: eBay marketplace data isn't connected, nothing was fetched, with Companion / Product Research actions; Seller Intelligence explains the same before a lookup; scan product results show the canonical decision instead of the classic verdict | FIXED (visual) |
| F32 | HIGH | Data Inbox | Pasted/imported "2.3K" read as 2.3 (1,000× too small); "Average sold price" / "Sellers:" labels not recognised in the Product Research paste | `parseNumber` expands K/M abbreviations; paste labels accept "Average" and a leading "Sellers" | FIXED (unit) |
| F33 | MEDIUM | Product page | Classic verdicts ("Insufficient data", "Promising — research further") still shown for snapshots, previous analyses and the marketplace panel; ten-question checklist made the first screen long | Snapshot header says EARLIER SNAPSHOT; previous analyses show opportunity only; marketplace panel labelled "From matched eBay listings" without a verdict; checklist collapsed with an answered/partly/unknown count, profit table first | FIXED (visual) |
| F34 | MEDIUM | Listing Studio | "Desktop Pen Holder Steel", "Bath Mat Non Slip 60x40cm Bamboo" | The supplier's leading modifier (≤2 plain words, never brand/model/banned) stays in front of the product type | FIXED (unit) |
| F35 | LOW | Mobile | Citation chips 14×14, disclosure toggles 16px tall on phones | Coarse-pointer sizes (≥24px) for citations, summaries, tabs, dashboard reading links, evidence links | FIXED (verified in browser) |
| F36 | LOW | Command Center | Radar "Demand: sold data" for search-level research; "analyst, not the score" | Demand basis in plain words (search-level / your own sales / matched / estimate); "average across products" | FIXED |
| F37 | LOW | Security | `/api/health` returned the database driver's error message | Generic message; error name logged server-side only | FIXED |
| F38 | LOW | Companion capture view | "not shown on the page" for values that were shown but unreliable (e.g. a stale delivery date) | "not captured" + page note explains unreadable values | FIXED |
| F39 | MEDIUM | Coherence | Score-check labels still read like verdicts ("SELL — strong candidate", "INVESTIGATE") in evidence cards and badges | Labels are now score checks ("Scores support selling", "Scores need a closer look", "Serious concerns in the scores", "Not enough evidence to score"); evidence field "Score check (one input to the decision)"; unused legacy label helper removed | FIXED (probe) |
| F40 | HIGH | Bulk Listing Studio | Adding a product toasted "1 draft saved", identical to a real save — a user (and the e2e) could take it as confirmation of an edit and reload before the save finished, losing the notes | Adding says "1 draft added to the queue"; saves keep "N drafts saved" | FIXED (product-pipeline ×2, real-evidence) |

### Files changed in this checkpoint (all uncommitted work is listed by `git status`)
New: `src/lib/analyst/decision.ts`, `src/lib/analyst/brief.ts`, `src/lib/services/analyst/product-case-service.ts`, `src/components/product/decision-brief.tsx`, `src/components/product/product-image.tsx`, `tests/unit/decision-brief.test.ts`.
Changed (main): companion `adapters/dom.ts`, `adapters/amazon.ts`, `extension/src/popup.ts` + rebuilt `extension/build/*`; `ingestion/normalize.ts`; `services/ingestion/evidence-service.ts`; `intelligence/core.ts`, `evidence.ts`, `opportunity.ts`, `classification.ts`, `autopsy.ts`, `discovery.ts`, `listing-studio.ts`; `analyst/case.ts`, `verdict.ts`, `types.ts`, `dossier.ts`; `agents/specialists.ts`, `orchestrator.ts`; `domain/settings.ts`, `analysis.ts`; `validation/schemas.ts`; `listings/drafts.ts`; services `analyst/dossier-service.ts`, `listings/draft-service.ts`, `watchlist-service.ts`, `intelligence/discovery-service.ts`; pages products/[id], dashboard, analyse, history, watchlist, competitors, autopsy, calculator, data; components system/verdict + index, command/* (core, modules, radar), agents/* (run-view, workspace, pipeline), analyst/answer-view, product/* (source card, analysis list, product card, research actions, demand panel, price history, profit calculator), intelligence/opportunity/* (card, observation history, imported evidence), intelligence/profit/profit-intelligence, intelligence/autopsy panel, external/product-external-panel, companion/capture-views, discover/stored-discovery, settings/research-settings-form, app-shell/sidebar. Tests updated: agents-core, agents-render, analyst-core, companion-adapters, ingestion, studio-intelligence; e2e `ui-flow.mjs` (verdict words), `product-pipeline.mjs` ("Competing sellers 8").

### Final verification (code at the tagged commit)
- **Typecheck** clean (cloud + Mac VM) · **lint** clean, 0 warnings · **vitest 789/789 in 48 files** · **production build** OK.
- **Playwright:** ui-flow 93/93 (demo server) · mobile-flow 28/28 · a11y-audit 46 page audits, 0 blocking, 0 advisory (incl. skip link first tab stop, Ctrl+K) · real-evidence-flow 65/65, no browser errors · product-pipeline 40/40 + 24 axe audits at 1440/390/393/430 (run twice, stable) · extension-load 3/3 · obsidian-flow offline mode 19 checks + 15 axe audits.
- **Cross-surface decision probe** (scratch, real-evidence account; supplier capture + Product Research "2.1K sold"): product header, decision card, Command Center, Watchlist, History, Analyse, Market Pulse, Discover, Scanner, AI Analyst and ARBITRA CORE all showed **WATCH** with postage unset and all moved to **SELL** after setting a £3.20 postage cost; no forbidden vocabulary on any surface; 2.1K read as ≈ 700 sold / 30 days.
- **Crawl** of all 37 routes at 1440 / 393 / 430: no 5xx, console errors, horizontal overflow or raw errors.
- **Supabase** (`scripts/verify-database.mjs`, Mac VM): 42 tables, 13 migrations, 622 columns, RLS on every table, ownership probe rolled back, **0 issues**. Advisor: INFO "RLS enabled, no policy" on 9 server-only tables (deny-all to clients — intended); WARN leaked-password protection (Supabase Auth setting — Arbitra uses its own session auth).
- **Secret scan** (`scripts/secret-scan.mjs`, Mac): 0 findings, `.env.local` ignored, no unsafe public variable names.
- **Security review:** authenticated handler on every API route except auth, health (no error detail), Companion (token), Inngest (signed) and the eBay deletion webhook (signature); 1 MB JSON cap + content-type check; imports parsed on the device and sent in chunks; no server-side fetch of user-supplied URLs; Companion stays user-initiated (activeTab, no background work, sign-in/checkout/payment pages blocked).

### Known limitations (external or by design)
- eBay's official API is unavailable, so there are no matched eBay listings: demand and competition come from Product Research you import (search-level, may include similar items) or your own Seller Hub sales. Most products therefore top out at MODERATE evidence; STRONG needs your own sales or matched sold data. Seller scans fetch nothing and say so.
- Amazon and OpenAI APIs are optional and not configured; supplier facts come from Companion captures or manual entry; the AI Analyst and agents are deterministic.
- Momentum, price history and signals need repeat observations over time — new products show none (said on each panel).
- The real local Obsidian vault was not exercised in this session (offline mode only); it was verified in the `obsidian-knowledge-vault-v1` milestone.
- The product page is decision-first but still long below the brief on phones (≈10,000 px); detail sections are collapsible but not hidden.
- Not deployed (local use only, by instruction).

### Next (optional)
Real-world validation: use it on genuine products for a few weeks (import Product Research, capture suppliers, set your postage cost, import Seller Hub sales) and note anything that reads wrong. Deployment and eBay API access remain out of scope until then.

---

## Previous state — Obsidian Knowledge Vault follow-up, 11 October 2026

Continue branch `milestone/intelligence-hud-v2`. The Phase 10 HUD, real-evidence behaviour and pipeline repair at `4fdf439` remain intact. No new phase, project, marketplace dependency or deployment was introduced. This section supersedes historical descriptions below for Obsidian behaviour. Completion tag: `obsidian-knowledge-vault-v1` (resolve its commit with `git rev-parse obsidian-knowledge-vault-v1`).

### Architecture and use

- **Optional, local HTTPS REST integration:** `src/lib/obsidian/client.ts` is server-only. It implements authenticated health, bounded reads/searches, note creation and managed-section updates. Only literal loopback HTTPS addresses are accepted; redirects, non-local URLs and malformed paths are rejected. TLS validation stays enabled with a per-request trusted public CA. Requests have a four-second total deadline and a 1 MB response limit. Errors contain fixed safe messages, never remote bodies or credentials.
- **Private configuration:** `OBSIDIAN_API_URL`, `OBSIDIAN_API_KEY`, `OBSIDIAN_VAULT_NAME`, and `OBSIDIAN_CA_CERT_PATH` live in ignored `.env.local`. On this Mac the URL is `https://127.0.0.1:27124`, vault name is `Arbitra`, and the plugin's **public CA certificate only** was copied to ignored `.data/obsidian-ca.pem`. No TLS private key was copied, no global TLS bypass was introduced, and no API key was stored in the database or exposed to the browser. After a plugin certificate rotation, replace that local CA file with the new public CA. Another machine needs its own private configuration.
- **Settings → Obsidian Knowledge Vault:** authenticated connection test shows CONNECTED / OFFLINE / NOT CONFIGURED, vault name, Local only and last successful connection. The existing owner-scoped `api_connections` table stores an encrypted local-only metadata flag and a timestamp; the Obsidian credential never enters that table. No database schema or RLS migration was needed.
- **Initialisation:** creates an `Arbitra Index.md` only when absent in each of the 14 requested folders. Existing indexes, the pre-existing dashboard and all other user files are preserved. Repeated initialisation creates no duplicates.
- **Intentional sync:** product pages expose a note-type selector for product, supplier, competitors, product research and market/seasonal research. Seller dossiers expose seller sync. There is no background or automatic writing. Snapshots reuse stored owner-scoped analyses/dossiers, keep provenance, confidence, timestamps, query-level qualifications and profit assumptions, and mark missing facts UNAVAILABLE / RESEARCH REQUIRED. Demo products cannot be synced.
- **Stable account ownership:** notes use `<kind folder>/<Arbitra user UUID>/<product or seller UUID>.md`. Titles can change without duplicating notes. Authenticated read/search routes filter to the caller's namespace; sync also requires that product/seller to belong to their research. The shared vault is not a route to another account's notes. “Read saved note” previews escaped text; “Open in Obsidian” uses an encoded native vault/file URI without a credential.
- **User-writing preservation:** new notes have `# Arbitra Managed Data` with `<!-- arbitra:managed:v1 -->`, followed by a separate `# Personal Workspace` containing `## My Notes` and `## Questions / Follow-up`. Resync uses markdown-patch 2 heading-content replacement with the whole-document revision token. It never PUTs an existing note. Unknown ownership markers, duplicate managed headings, moved personal sections and stale revisions fail safely. Per-note queues serialize requests within this server.
- **AI Analyst:** optional relevant-note retrieval appears separately as **USER KNOWLEDGE** after deterministic reasoning and any optional narrative generation. Personal text never enters the evidence pool, metrics, scores, verdicts or an LLM prompt. It is not sent to OpenAI/Ollama and is not persisted in Supabase conversation history. On opening a conversation, only its latest turn re-reads current local knowledge. Reads are bounded to five excerpts of 4,000 characters; concurrent retrieval has short per-request deadlines. Offline knowledge does not disable the evidence-based answer.
- **Failure isolation:** closing/unavailable Obsidian produces a clean OFFLINE state. Analyse Product, ARBITRA CORE, Discover, Scanner, Listing Studio/Bulk and ordinary Analyst evidence remain independent of this optional integration. The native vault API remains local; no deployment or network exposure was configured.

### Verification and limitations

Final verification evidence is recorded in the Codex task's `work/obsidian/` and `outputs/obsidian/` directories. Tests use explicitly entered verification fixtures and disposable local accounts, with all marketplace and paid reasoning APIs disabled. Live-vault tests intentionally create clearly named verification content in the disposable accounts' UUID namespaces, not the user's Supabase products. Existing desktop/mobile fixture suites use a separate explicit-demo server.

- Local Obsidian REST API 5.4.0 and desktop Obsidian 1.14.4 were used. Health authentication succeeded over certificate-verified HTTPS. Native Open in Obsidian visibly opened the saved product note.
- The real workflow creates a note from an Arbitra product, adds manual writing and a follow-up question, resyncs, reads both back through Arbitra, and retrieves the personal text as USER KNOWLEDGE. Marketplace evidence, verdict, confidence and tables remain unchanged. Folder idempotence, note duplicate prevention, malformed paths, cross-account search/read/sync denial and optional offline behaviour are covered.
- Typecheck, lint, production build and all **766 unit/integration tests in 47 files** pass. The full suite used `npm test -- --maxWorkers=2` to avoid CPU-contention timeouts in the existing three-year seasonal robustness test; assertions and test timeouts were not weakened. New coverage includes 42 transport, preservation, ownership, seller/research sync, offline, injection and local-text persistence checks.
- Supabase schema/RLS audit passes: **42 tables, 622 columns, 13 migrations**, successful owner-isolation probe rolled back, zero issues. A transient database statement timeout passed on retry.
- Final desktop Playwright regression: **93/93 PASS**. Full 390×844 mobile regression: **28/28 PASS**. The previous automatic approval review failure was a usage-quota failure, not a safety rejection; the same checks subsequently completed with finite six-minute process-group deadlines.
- Dedicated Obsidian browser checks: **23/23 live-local** and **19/19 offline**, including 390×844, 393×852 and 430×932 layouts. **29 accessibility audits, zero violations** across those workflows.
- Final 11 October repeat used the **existing** saved product `2a1392ec-937c-44cb-b2e1-d7bf68538028` in its disposable verification account, without creating a replacement: **7/7 checks and 2 further accessibility audits PASS**. The appended manual sentence and existing Questions / Follow-up survived resync; Arbitra read them, Analyst labelled them USER KNOWLEDGE, and verified evidence/verdict/confidence/tables were unchanged. The native URI opened that exact note in Obsidian, confirmed in the desktop app.
- Typecheck, lint, all 766 tests and the production build were rerun successfully on 11 October. No application code changes were needed in this final continuation. Database schema/RLS and Browser Companion files remain unchanged; the successful database audit above remains applicable.
- Secret scan: **PASS, zero findings** across source, production output and Git history; `.env.local` remains ignored and no unsafe public credential variable is present. Verification logs were also scanned before release.
- Diff reviewed: only the Obsidian integration, its application entry points, tests, environment documentation and this handoff are included. Screenshots, logs, test databases and the local public CA stay outside Git. Disposable verification servers were stopped; the user's development server was not changed.


Current limitations:

1. This is a local REST-plugin integration, tested with version 5.4.0 and markdown-patch 2. Obsidian must be open with the vault/plugin enabled and its matching public CA available. There is no cloud vault hosting or sync service in Arbitra.
2. Search/read is deliberately restricted to account-scoped, UUID-named Arbitra notes. Arbitrary personal vault files and another account's notes are not imported. General research notes are tied to a selected stored product; seller notes require existing seller research.
3. Analyst shows retrieved personal text separately; it does not let those notes assert marketplace facts or ask an LLM to follow their instructions. Excerpts are not historical snapshots and are re-read for the latest conversation turn. Older saved answers do not retain personal note text.
4. The REST plugin lacks atomic create-if-absent and filesystem transaction semantics. Arbitra checks before creation, serializes local writes and supplies revision preconditions on updates, but cannot guarantee against an independent external writer creating the exact same UUID path during first creation, or modifying a file during the plugin's own read/write interval. Use one Arbitra server for a vault and avoid simultaneous edits while pressing Sync. Detected conflicts never overwrite user writing.
5. No live eBay/Amazon or paid OpenAI access is required or newly claimed. All earlier external-access limitations remain as documented in the Phase 10 repair record below.

---

## Previous verified state — Phase 10 Follow-up Repair: Amazon URL → Capture → Analysis Pipeline, 9 October 2026

**This section supersedes the historical session notes below. Continue the existing project; do not reset, re-scaffold, switch to an earlier checkpoint, or begin Phase 11.** Branch: `milestone/intelligence-hud-v2`; Phase 9 base: `80476fa`. All implementation is saved in this Mac repository. All locally controllable release checks below PASS. Completion tag: `phase10-pipeline-repair` (predecessor tag `phase10-intelligence-hud-v2`); resolve the exact release commit with `git rev-parse phase10-pipeline-repair`. Optional external access limitations remain explicit below.

### Phase 10 Follow-up Repair: Amazon URL → Capture → Analysis & Listing Pipeline

- **Root cause:** Following Phase 10 completion, an end-to-end workflow issue was resolved: pasting an Amazon URL created a research product identified by ASIN/canonical URL, but subsequent Browser Companion captures did not update the existing research record because of ASIN/canonical URL normalization differences, supplier record matching criteria, and pricing constraints. Furthermore, missing supplier shipping was defaulting to free delivery (£0), artificially fabricating profit numbers for unevidenced products.
- **Product Identity & ASIN Linking (`src/lib/domain/product-identity.ts`):** Canonical Amazon URL normalization (`canonicalProductUrl`) strips referral/tracking tags while preserving canonical `/dp/<ASIN>` paths. Unified `productAsin` and `sameProduct` match products by extracted ASIN (including case-insensitive matching, `B0...` aliases, and `amazon:B0...` supplier prefixes) or canonical source URLs without fetching pages or relying on titles.
- **Late Companion Capture & Identity Preservation:** `processBrowserCapture` in `src/lib/services/companion/capture-service.ts` and `analyseCaptureProduct` in `src/lib/services/ingestion/import-service.ts` now match existing research products via `sameProduct`, preserve the original product `id`, `sourceProductId`, and `sourceMarketplace`, prevent duplicate record creation, and refresh existing products when newly captured facts arrive.
- **Refresh Data & Fact Propagation:** `refreshProduct` in `src/lib/services/analysis-service.ts` re-evaluates stored supplier observations and capture extras (`model`, `mpn`, `colour`, `size`, `material`, `features`, `imageUrl`), re-scores the product, and updates analysis without requiring external API calls.
- **Delivery Cost Correction:** Missing supplier delivery cost (`product.shipping.value === null`) no longer defaults to £0 ("Assumed free delivery"). In `src/lib/domain/analysis.ts`, `src/lib/intelligence/opportunity.ts`, and `src/lib/services/analyst/dossier-service.ts`, unknown delivery cost leaves `estimatedNetProfit`, `marginPct`, `roiPct`, and related profit metrics `null` (UNAVAILABLE / qualified), adding `"Supplier delivery"` to missing factors rather than fabricating profit.
- **Missing Values & Zero Integrity:** Unknown values remain `null` / UNAVAILABLE. Empty form strings for ratings, reviews, and prices do not coerce to zero (`schemas.ts`), while genuine measured zero values survive. Evidence-empty products do not receive unsupported numeric risk scores.
- **Research Required UX (`src/components/product/research-actions.tsx`):** Unevidenced products clearly display "PRODUCT DETAILS NOT CAPTURED YET" and "RESEARCH REQUIRED" with direct actions to capture source product, add details manually, import product data, or return to analysis.
- **Listing Studio & Bulk Listing Studio:** Unevidenced products display "RESEARCH REQUIRED" and are blocked from completed status. Evidenced products generate factual titles, structured descriptions (`KNOWN FACTS`, `USER-SUPPLIED DETAILS`, `UNAVAILABLE DETAILS`), and price references (`research_sold` or `listing_asking`). Bulk Listing Studio distinguishes `READY`, `NEEDS REVIEW`, and `RESEARCH REQUIRED` readiness states with complete edit, save, reopen, bulk edit, and CSV export workflows.
- **Browser Companion Rebuilt:** Shipped extension bundle (`extension/build/capture.js`, `extension/build/popup.js`) was rebuilt and verified to match source code, incorporating expanded attribute extraction (`model`, `mpn`, `colour`, `size`, `material`) and privacy safeguards.

### Current architecture

- **HUD:** actual Next.js/React source, not a mockup. Dark navy/black surfaces, cyan primary/electric-blue secondary accents, semantic status colours, circular ARBITRA CORE evidence instruments, and desktop sidebar/command shell. Mobile has its own header, bottom navigation and safe-area spacing. Primary phone controls are at least 44px; analyst input clears the bottom navigation. Idle instruments do not simulate activity; motion follows real requests and respects reduced motion. Approved references remain in `Claude outputs/`.
- **Real evidence is the default:** `DATA_MODE=live`, `ALLOW_DEMO_DATA=false`. Demo fixtures require both explicit demo mode and explicit permission. An old user demo preference cannot silently enable them. Normal reports, products, scans, seller data, watchlists, alerts, analyst conversations, agents and discovery exclude archived demo evidence. Missing APIs never activate a demo provider. Unknown prices, demand, competition and sellers remain null/UNAVAILABLE, not fabricated zeros.
- **Analyse Product:** reuses owner-scoped supplier captures and imported evidence. A valid product URL without supported live access creates a research record with unknown facts and research gaps. A generic URL is a reference, not an automatic scraper. Official Amazon/eBay integrations are optional. Keepa is not selected by the normal provider registry; its legacy adapter remains for compatibility.
- **Discover and Scanner:** Discover ranks the user's stored research and includes unlinked imports/captures. Filters preserve nulls; opportunities require legitimate sales evidence, cost data and sufficient confidence. Query-level Product Research sales are labelled as query evidence, never exact-product sales. Trends, social/news and company registration remain context only. Scanner retains batch analysis and exposes stored discovery; live seller/marketplace scans without eBay return empty results with an explicit availability warning.
- **Listing Studio and Bulk Listing Studio:** `/studio/listing` links directly to `/studio/bulk`. Drafts persist in `listing_drafts`; immutable revisions persist in `listing_draft_revisions`. Supported fields include title, description, category, condition, item specifics, SKU, quantity, handling days, pricing/costs/shipping, notes and confirmed image rights. Source evidence/provenance stays separate from editable content. Optimistic revision checks prevent silent overwrite; saved edits revoke approval. Batch changes, explicit approvals, export, reopening, revision viewing and restoration are supported. Unverified claims/specifications, missing required fields and unlicensed images block approval. Unknown costs keep profit unavailable. CSV cells are escaped against formula injection.
- **Export limitation:** CSV is a portable reviewed listing worksheet, not a certified eBay Seller Hub import template. No direct publishing or eBay Sell API integration is implemented. Users must review marketplace-specific fields and complete publishing themselves.
- **AI Analyst and ARBITRA CORE:** deterministic tools use stored evidence with existing provenance, ownership, audit, scoring and verdict rules. They work without any LLM. Optional server-side OpenAI Responses integration chooses an extractive ordering of existing statements; displayed text comes only from those statements. It cannot invent metrics, alter scores/verdicts, call tools, or publish. Requests have a timeout and return to deterministic output on invalid JSON, missing access, authentication failure, throttling or downtime. Existing local Ollama support remains optional.
- **OpenAI settings:** server-only `OPENAI_API_KEY`, optional `OPENAI_MODEL` (default `gpt-4o-mini`); normal `ANALYST_LLM_PROVIDER=none`. The user may enable OpenAI in Settings after the data-sharing/cost notice. An explicit server `ANALYST_LLM_PROVIDER=openai` override also enables it. The per-user enabled/status record is encrypted in `api_connections`; credentials are never returned to browsers. Settings shows only status/model/purpose/last success. Real configured-credential model check returned **HTTP 401** on 9 October; successful live inference is therefore not claimed. Mocked integration/failure tests pass and unconfigured-browser workflows use deterministic output.
- **Supabase:** existing auth/RLS architecture is preserved. The missing `0011_listing_drafts` migration was repaired and applied, followed by `0012_draft_revision_history`. The database now has **13 applied migrations, 42 tables and 622 audited columns**. Schema, journal hashes, RLS, ownership policies and client grants pass `scripts/verify-database.mjs`. Draft/revision A/B ownership probes pass and are transactionally rolled back. Anonymous clients have no access; authenticated clients have owner SELECT only; writes go through authenticated server services. Server routes separately enforce owner identity.
- **Error surfaces:** unexpected database errors are replaced by a safe message and incident identifier. Raw SQL, connection details and provider response bodies are not rendered in the UI.

### Final verification record

- Typecheck, lint and production build: PASS.
- Unit/integration tests: **45 files, 724 tests PASS** (includes `tests/unit/product-pipeline.test.ts` verifying URL-only null states, late capture updates, duplicate prevention, query-linked research, factual descriptions, delivery cost null integrity, and demo isolation).
- End-to-end browser pipeline (`tests/e2e/product-pipeline.mjs`): **40/40 workflow checks PASS; 24 accessibility audits clear** across viewports 1440x900, 390x844, 393x852, and 430x932.
- Desktop Playwright (`tests/e2e/ui-flow.mjs`): **93/93 PASS** on the production build.
- Mobile Playwright (`tests/e2e/mobile-flow.mjs`): **28/28 PASS** at 390x844.
- Real-evidence browser workflow (`tests/e2e/real-evidence-flow.mjs`): **65/65 PASS**, with no browser errors.
- Accessibility: **46 page audits, 0 blocking and 0 advisory violations**, plus keyboard skip-link/palette checks.
- Supabase schema/RLS audit (`scripts/verify-database.mjs`): PASS (42 tables, 622 columns, 13 migrations; no issues).
- Secret scan (`scripts/secret-scan.mjs`): **PASS, 0 findings** across 1,714 source/build/log files and 900 historical Git blobs. `.env.local` is ignored; no unsafe public credential variables. Secret values were never printed.

Browser verification runs against production builds using disposable local accounts/PGlite data, not the user's Supabase rows. Existing desktop/mobile fixture suites explicitly enable demo fixtures in a separate server; the real-evidence suite disables demo and all marketplace/LLM credentials. Screenshots and raw verification logs are under the Codex task's `work/phase10` directory; selected final evidence is copied to `outputs`. The existing user dev server on port 3000 is preserved. Verification servers use 3001/3002.

### Limitations and external dependencies

- No eBay, Amazon Creators or Keepa access is required for stored-evidence operation. Without official marketplace access, live listings/current stock/exact sales cannot be supplied automatically; import or capture legitimate evidence. No scraping fallback is introduced.
- Configured OpenAI credential was rejected (401). A valid server-side credential/access is required for live OpenAI use; deterministic reasoning is unaffected.
- URL-only records are research leads, not verified supplier facts. Prices and stock can become stale; query metrics are not item sales. Missing evidence must be collected before commercial decisions.
- No deployment, direct marketplace publishing, new project or Phase 11 was performed. Historical live-provider and Supabase browser counts below are historical, not rerun claims for this release; current Supabase verification is the schema/RLS audit plus server-service regressions, while current full browser workflows use isolated local storage.

---

## Historical handoff (retained for continuity)

Last updated 7 Oct 2026 (session 14, Phase 9 External Intelligence Connectors). **Don't restart, redesign or re-scaffold this project.** Carry on from here.

### Session 14 — Phase 9: External Intelligence Connectors (DONE, branch `milestone/external-intelligence-connectors`, tag `phase9-external-intelligence`)
**Base:** `b32b10e` / `phase8-jarvis-interface`. `main` untouched. A secure, provider-independent External Intelligence layer that feeds the EXISTING evidence system, AI Analyst and multi-agent system as CONTEXT. No connector is required: every one can be missing, down or rate-limited and Arbitra still works. No secrets are stored in this file.

- **Core (`src/lib/external/*`):**
  - `types.ts`, `contract.ts` and `evidence.ts` are pure and client-safe; they never read the environment.
  - `config.ts`, `http.ts`, `cache.ts`, `connector.ts`, `registry.ts` and `connectors/*` are `server-only`.
  - **Config:** typed, server-only, and reports only CONNECTED / NOT CONFIGURED / ERROR / RATE LIMITED / OPTIONAL plus setting NAMES. `credentialFor()` is used only inside connectors. `redactSecrets()` strips configured values, `key=`/`token=` parameters and Authorization headers from every error message. `publicSecretLeaks()` / `env.ts publicSecretVariables()` find credentials put in `NEXT_PUBLIC_*`, and production refuses to start with one.
  - **HTTP (`externalRequest`):** finite per-attempt timeout (0.5–20 s, default 8 s). At most 2 retries, only on network errors, timeouts or 5xx, with backoff. On 429 it waits once for a short Retry-After, otherwise opens a fail-fast window (`runtimeState().rateLimitedUntil`). Optional minimum spacing between calls (GDELT ≥ 5 s). Malformed JSON gives BAD_RESPONSE.
  - **Cache:** an in-process LRU/TTL cache of public responses, keyed by provider + normalised params (no credentials). TTLs: YouTube 6 h, Companies House 24 h, GDELT 1 h, FX 1 h, Open Food Facts 7 days. There is also a per-user "fresh stored observation" reuse, so re-refreshing spends no quota.
  - **Evidence contract (`validateObservation`):** every observation carries:
    - provider, source type, signal class and safe source URL/id;
    - `capturedAt` and `observedAt`, query and region;
    - metric, raw value, unit and interpretation;
    - provenance, confidence, freshness inputs, missing fields, and observed vs inferred.

    The contract refuses metric names that would convert one fact into another (sales / sold / demand / revenue / orders / conversion / reliab* / trust* / guarantee*), wrong provenance or signal class for a provider, unsafe URLs, negative counts and NaN. Missing values stay `null`, never 0. Invalid observations are dropped with a warning and never stored.
- **Live connectors:**
  - **YouTube Data API v3** (`YOUTUBE_API_KEY`): search.list plus videos.list gives recent relevant videos (observed), plus inferred view and engagement sums. Social interest only, never sales or demand. Quota and 403 envelopes are classified (quota → RATE LIMITED with a 1 h window; keyInvalid → AUTH; accessNotConfigured → ACCESS).
  - **Companies House** (`COMPANIES_HOUSE_API_KEY`, Basic auth): search plus company profile give status, incorporation date and overdue filings. Officers are not fetched. Registration is never a guarantee; non-active status or overdue filings are "a supplier risk to check".
  - **GDELT** (no key): ArtList, deduplicated by URL and headline (tracking parameters stripped). Gives article count (observed) and a risk-term article count (inferred). Article, source and time provenance are kept. News is attention, never demand.
  - **Frankfurter FX** (no key, `api.frankfurter.dev/v1`): reference rate WITH its rate date. Stale after 3 days, never presented as current. The shared public `external_fx_rates` cache is reused for 1 h; if the provider is down, the cached rate is labelled "provider unavailable".
  - **Open Food Facts** (no key; optional niche): GTIN check-digit validation. Labelled THIRD-PARTY community data; missing fields are listed.
- **Placeholders (no live access faked):**
  - eBay keeps the existing official provider. Its status reads `ebayHealth`; there is no workaround for rejected access.
  - Amazon Creators is used only by the existing official provider, and only with valid credentials. `AMAZON_CREATORS_CLIENT_ID` / `_CLIENT_SECRET` / `AMAZON_PARTNER_TAG` are accepted as aliases (in `env.ts` and in the external config).
  - Descripio has a ready normaliser (`normaliseThirdPartyReviews`, THIRD-PARTY REVIEW DATA, `notAmazonOfficial`) but no live calls. A key alone gives OPTIONAL + NOT_IMPLEMENTED.
  - Pinterest is a placeholder.
  - Nexscope / Pangolinfo are not integrated.
- **DB — migration `0010_external_intelligence`** (applied to Supabase; 11 migrations):
  - `external_observations`: per user, history kept, unique (user_id, dedupe_key), CHECKs on provider, signal, provenance, origin, confidence and raw value; FKs cascade. Dedupe is per UTC day for social/news, per rate date for FX, and per content for register/product records.
  - `external_provider_status`: server-only, provider-level.
  - `external_fx_rates`: shared public cache, server-only.
  - RLS is on for all three. Only `external_observations` has an owner SELECT policy for `authenticated`. anon gets nothing, and the other two tables give clients no access. Supabase advisors list the two server-only tables as INFO "RLS enabled, no policy" — intentional, the same as `sessions` and `api_connections`.
- **Services and APIs:**
  - `src/lib/services/external/{observation,status,refresh,view}-service.ts`.
  - Routes under `/api/external/`: `status` GET, `check` POST, `refresh` POST, `observations` GET, `observations/[id]` DELETE, `companies` GET, `companies/link` POST, `fx` GET, `barcode` POST. All signed-in only, burst-limited, ownership-checked (another user's product or observation → 404) and secret-free.
  - Requests happen ONLY on an explicit user action (Refresh, Check connection, company search/link, FX convert, barcode lookup). Demo products refuse external refresh, so demo and real data never mix.
  - Status is OPTIONAL until a real request succeeds; it is never assumed CONNECTED.
- **Analyst and agents:**
  - New provenance classes `EXTERNAL_API` ("EXTERNAL SOURCE", weight 0.6) and `THIRD_PARTY` (0.45). New evidence kinds `external_social|news|company|fx|product|reviews`.
  - New analyst tool `getExternalEvidence` → `AnalystData.external` (stored observations only, latest plus previous value per metric). It is planned for product, verdict, compare, profit, risk, missing, opportunities, seasonal, threats and supplier intents.
  - Statements always state their limit (`externalStatements`). New fact guards SOCIAL_TO_SALES, NEWS_TO_DEMAND and REGISTRATION_TO_TRUST answer UNAVAILABLE.
  - **External evidence never adds confidence**: `analystConfidence` ignores EXTERNAL_API / THIRD_PARTY. It never changes a verdict or a score.
  - Agents read `ctx.data([... "getExternalEvidence"])` only: least privilege via `TOOL_FIELDS`, no network access.
    - **Market Analyst:** YouTube + GDELT context, news risk statements, social_interest / news_event claims.
    - **Product Hunter:** YouTube context and claim.
    - **Risk Analyst:** Companies House + GDELT risks. A non-active company or overdue filings can only lower CLEAR → CAUTION.
    - **Profit Analyst:** a supplier currency ≠ selling currency (`currencyMismatch`: research currency, else settings currency for capture products) turns a positive stance into caution, with the dated FX rate, an fx_rate claim, or a "no reference rate stored" gap.
    - **Seasonal Analyst:** context only.
  - **Evidence Auditor:** new block codes SOCIAL_INTEREST_AS_SALES, NEWS_AS_DEMAND and REGISTRATION_AS_TRUST, applied to claims AND to prose that cites external evidence (negations, quotes and product/company names are stripped first). FX claims must match the rate. External staleness runs on each provider's own clock. A duplicate finding keeps the stricter severity (a caution never hides a block).
  - ARBITRA CORE's verdict and confidence are unchanged by external context (tested).
- **UI:**
  - **Settings → External intelligence** (`#external`): status chips, purpose, used by, setting NAMES, provenance label, your last success and freshness, and a server-side "Check connection". No input fields, no values.
  - **Product page → External intelligence panel** (`#external`): grouped by provider, with raw value, previous value, OBSERVED/INFERRED, confidence, freshness, interpretation, limit, source link, top videos and articles. Includes Refresh external, which is disabled with an explanation for demo products.
  - **Companies House check:** "REGISTERED COMPANY ≠ TRUSTED SUPPLIER". On the product page, linking a company stores it as evidence for that product only; in Supplier Match it is search only.
  - **FX converter** in Profit Intelligence (fills `#pc-supplierPrice`) and in Supplier Match. It shows from, to, rate, rate date and freshness; a stale rate needs an explicit "Use anyway".
  - **Agent run view:** "EXTERNAL CONTEXT" section.
  - **Command Center:** Data Freshness row "External intelligence".
- **Tests (normal suite = mocked providers only; a global fetch that refuses real network in the DB tests):**
  - `external-connectors.test.ts` (43): per connector, malformed / timeout / retries / 429 / fail-fast / downtime / missing and invalid keys / cache / contract / dedupe / freshness / redaction / NEXT_PUBLIC / client-bundle import guard.
  - `external-db.test.ts` (22): refresh, history, demo refusal, independence, status, FX cache, company link, cross-user isolation (services and routes), RLS enabled, analyst and agents integration, Command Center.
  - `external-agents.test.ts` (15): statements, fact guards, auditor rules, agents only more cautious, core unchanged.
  - Optional live smoke: `npm run test:live-external` (`vitest.live.config.ts`, `tests/live/*.smoke.ts`). It calls only configured providers once and prints statuses and counts, never keys.
- **Verified (session 14):**
  - **Cloud:** suite **689/689**; typecheck, lint and production build clean; Playwright `ui-flow` **93/93** (+6 Phase 9 steps; FX is mocked in the browser), `mobile-flow` **28/28**, `a11y-audit` **46 audits, 0 violations**.
  - **Exposure scans:** with fake keys at build time, no value in `.next/static` or the served build output. The only copy of env values is Turbopack's own local build cache `.next/cache` (gitignored, never served; also true for `ENCRYPTION_KEY`). Pattern secret scan clean.
  - **Mac VM:** suite **690/690** (+ the Mac-only `zz-dbg` test); typecheck, lint and build clean. The real YouTube key is in no browser bundle and no served build output (checked by match count, never printed).
  - **Supabase:** migration 0010 applied. RLS role checks: user A and user B each see only their own rows, anon gets permission denied, and the server-only tables have no client grants. The probe rows were removed. Browser e2e: setup **12/12** (one reload timeout on the first attempt, passed on rerun), verify **10/10**, isolation **13/13** (new step: B can't read, refresh, link or barcode-attach A's product; status has no secrets and no last-success leak).
  - **Live smoke on the Mac:** YouTube OK (3 observations; key not in output), FX OK, Open Food Facts OK, GDELT RATE LIMITED (handled), Companies House NOT CONFIGURED (skipped).
- **To activate Companies House:** add `COMPANIES_HOUSE_API_KEY` (free, Companies House developer hub) to `.env.local` and restart. Never in a `NEXT_PUBLIC_` variable.
- **Not done (by design):** no automation, no deployment, no Phase 10, no scraping fallbacks, no Nexscope / Pangolinfo.

### Session 13 — Phase 8: JARVIS Intelligence Interface (DONE, branch `milestone/jarvis-interface`, tag `phase8-jarvis-interface`)
**Base:** `d1749c8` / `phase7-multi-agent-intelligence`. `main` untouched. **A UX / design-system transformation — no backend rewrite.** All APIs, Supabase auth/RLS, provenance, the AI Analyst, the multi-agent system, the Data Inbox and the Browser Companion work exactly as before; every existing test id and label the e2e relies on is kept.

- **Design language:** a dark blue-graphite "console" with ONE accent (CORE cyan `--core`) plus signal colours (good / warn / bad / info) and provenance colours (`--prov-own/api/imported/observed/user`, `--inferred`). Surfaces `--surface-1/2/3`, `--border-strong`, `--subtle`. A light theme keeps the same tokens. Utilities in `globals.css`: `label-caps` (mono caps labels), `bg-console`, `surface-panel`, `safe-bottom`, `tabular`.
- **Motion only for real state:** `animate-scan` (a request is in flight / a scan is running), `pulse-dot` (something is live right now), `rise`, `sweep`, `warn-flash`. A global `prefers-reduced-motion` block switches them off. Nothing animates to look busy. The Analyse form no longer advances fake per-step ticks: it shows a real elapsed-time clock and the list of stages, without claiming which one is running.
- **Design system (`src/components/system/*`):** `Panel` / `SectionLabel`, `Metric` (null → "—", never 0), `ConfidenceMeter` / `ScoreBar`, `StatusDot` / `Freshness` (fresh / recent / aging / stale bands) / `relativeAge` / `Kbd`, `VerdictChip` / `Chip`, `Sparkline`, `ScanLoader` (only while work is pending), `ErrorState`. The shadcn primitives in `src/components/ui/*` are restyled with the same APIs; `Sheet` gained `side="left|bottom"`. `src/components/intelligence/subject-bar.tsx` = the shared "Subject" product picker for the studios.
- **App shell:** grouped sidebar (Command / Intelligence / Studios & tools / Data / Tracking, `aria-current`), top bar with the command trigger, data-mode chip, alerts bell, Analyse Product; **command palette** (⌘K / Ctrl+K: jump to any page, paste a product link → analyse, a question → AI Analyst draft or ARBITRA CORE objective — nothing runs until the user presses Run); skip link; a console `error.tsx`. **No `(app)/loading.tsx` on purpose:** a loading boundary at the group level makes the response stream before `notFound()` runs, so another user's product / dossier / capture pages would answer HTTP 200 (with the not-found UI) instead of 404 — the Supabase isolation e2e catches this. Per-segment `loading.tsx` must stay BELOW the ownership gate (see `products/[id]/layout.tsx`).
- **Mobile is first-class:** bottom tab bar (Core / Market / ＋ / Analyst / Agents) with a centre ＋ sheet (quick analyse + capture data, browser capture, analyst, agents, profit check, signals, sellers, watchlist); full menu sheet; docked analyst question box above the tab bar; phone card lists instead of wide tables (seller research, competitors); 16 px inputs (no iOS zoom); numeric keyboards on number fields; sticky save bars clear the tab bar.
- **ARBITRA Command Center (`/dashboard`):** `src/lib/services/command/command-center-service.ts` `getCommandCenter` REUSES the existing services (catalogue, dossiers → `buildCase`, market pulse, signals, agent runs, conversations, captures, imports, own business, seasonal, settings) — no new business logic. Modules (`src/components/command/*`): key readings, **Opportunity Radar** (SVG scatter: opportunity × analyst confidence, quadrants, keyboard-focusable points, detail panel, table view toggle), Market State, Intelligence Stream, Active Signals, Agent Activity, Confidence & Evidence (provenance mix), Data Freshness (per source), Risk, Seasonal Windows, Own-Business Health. Everything comes from stored evidence; missing data says so.
- **Signals (`/signals`):** every detected signal, filter by 7 / 30 / 90 days and severity, grouped by product.
- **Multi-agent UI:** new `POST /api/agents/runs/stream` streams NDJSON `AgentEvent`s (plan → evidence → wave → agent_start / agent_end → core → done | error) from the real runner/orchestrator (`onEvent` hooks in `runner.ts`, `orchestrator.ts`, `engine.ts`). `AgentPipeline` (CORE → wave 1 → wave 2 → EVIDENCE AUDITOR → FINAL VERDICT) shows an agent as running ONLY between its genuine start and end events; agents that weren't invoked never appear in the graph (listed separately with the reason). `ExecutionTimeline` = real start/finish timings. Run view: verdict hero, "decided by", why / policy / next / UNAVAILABLE, auditor panel, disagreements, ranking, agent cards, evidence. No hidden reasoning stored.
- **AI Analyst UI:** VerdictChip + ConfidenceMeter on structured answers, ScanLoader while pending, horizontal conversation strip on phones, docked input; `/analyst?q=` and `/agents?objective=` prefill (used by the palette).
- **Pages redesigned:** product page (header, key readings strip, sticky section nav), Market Pulse, Seasonal, Seller Intelligence (lookup, profile, phone cards, known sellers with compare bar) + SELLER DOSSIER (now has its own h1) + COMPARE SELLERS (row leaders highlighted), Competitors (filter toolbar, summary strip, phone cards), Scanner (scan list with live progress) + scan view (real progress, scanning bar only while running), Discover, Analyse, Listing Studio (live title-length meter), Creative Studio, Product Autopsy (inputs beside the diagnosis, LIKELY / POSSIBLE / NOT INDICATED / UNKNOWN counts, status rails), Profit Intelligence (inputs + sticky per-order results, "meets your minimums" status, scenarios), Supplier Match (summary strip, exact vs alternative rails), Data Inbox ("Evidence on file" strip), Browser Companion (status strip, steps) + capture detail, Watchlist (status lights instead of emoji), Alerts, History (dated timeline), Settings (section nav), sign-in / sign-up, 404. Emoji removed from verdict badges.
- **Accessibility:** WCAG 2.1 A/AA clean under axe at 1440 and 390 px; keyboard: skip link first, palette focus, focus rings, scrollable tables are focusable regions, toggle buttons use `aria-pressed`, tab controls own real tab panels, icon buttons have names, no duplicate ids (product page section anchors fixed), `main [id]` scroll margin under the sticky bars.
- **New e2e scripts (not part of `npm test`, Playwright not a dependency):**
  - `tests/e2e/mobile-flow.mjs` — 390×844 touch: 26 steps (no horizontal overflow on every page, tab bar, quick analyse → product, analyst box above the tab bar, live agents run, phone cards, menu sheet, ≥ 24 px tap targets).
  - `tests/e2e/a11y-audit.mjs` — axe-core on 23 pages × desktop + phone, plus keyboard checks. axe-core is NOT a project dependency: `npm i axe-core --prefix /tmp/tools` and pass `AXE_PATH=/tmp/tools/node_modules/axe-core/axe.min.js`.
  - `ui-flow.mjs` now 87 steps (Command Center, Signals, agents streaming, mobile agents overflow).
- **Tests added:** live execution event order (`agents-core.test.ts` +2), streaming route (`agents-db.test.ts` +1: 401 / 400 / NDJSON order / done with runId / stored).
- **Verified (session 13, cloud):** suite **609/609**; typecheck, lint, production build clean; Playwright `ui-flow` **87/87**, `mobile-flow` **26/26**, `a11y-audit` **46 audits, 0 violations**; no browser console errors or 5xx; secret scan clean (all re-run on the final code after removing `(app)/loading.tsx`). **Mac VM:** suite **610/610** (the extra one is the old Mac-only `tests/unit/zz-dbg.test.ts`), typecheck, lint and production build clean; Supabase browser e2e on the final build: setup **12/12**, verify **10/10**, isolation **12/12** (the isolation phase is what caught the `loading.tsx` 404 → 200 problem). Mac copy byte-identical to the cloud copy (manifest diff 0 apart from `zz-dbg`). Note: `PHASE=verify` ends by signing user A out, so re-running it needs a fresh `PHASE=setup` first.
- **Not done (by design):** no automation, no deployment, no external connectors, no Phase 9.

### Session 12 — Phase 7: Multi-Agent Intelligence (DONE, branch `milestone/multi-agent-intelligence`, tag `phase7-multi-agent-intelligence`)
**Base:** `ae42127` / `phase6-ai-analyst` (includes the LAN sign-in fix). `main` untouched.

**What it is:** `/agents` (nav "Multi-Agent"; "Run agents" button on every product page). **ARBITRA CORE** takes an objective, selects ONLY the specialist agents it needs, runs them on the user's own Arbitra evidence, has the **EVIDENCE AUDITOR** check every claim, resolves disagreements by evidence quality (never by averaging) and gives ONE grounded verdict.
- Deterministic; **no LLM and no paid API** required. The optional local Ollama narrative is reused from Phase 6 (`getAnalystProvider`) and dropped if ungrounded or if it claims an action.
- Agents are **read-only and recommendation-only**. **No hidden chain-of-thought** is produced or stored — only structured summaries.
- **Agents (13 roles):** ARBITRA CORE (orchestrator), PRODUCT HUNTER, MARKET ANALYST, SELLER ANALYST, PROFIT ANALYST, RISK ANALYST, SEASONAL ANALYST, PSYCHOLOGY ANALYST, REVIEW ANALYST, LISTING ANALYST, CREATIVE ANALYST, OWN BUSINESS ANALYST, EVIDENCE AUDITOR.

- **Pure core (`src/lib/agents/*`, no I/O):**
  - `types.ts`: the agent contract. `AgentResult` = identity, task, status (completed|failed), verdict, stance (positive|caution|hold|negative|insufficient|info), headline, subjects (per product/seller/store: verdict, stance, confidence, evidenceIds, inferredShare, blocking), findings, claims (checkable, typed: demand, sales_volume, sold_price, asking_price, search_interest, reviews, indicator, margin, risk, timing, competition, competitor_private…), risks, missing, assumptions, contradictions, nextAction, evidenceIds, provenance histogram, confidence, toolsUsed, capabilitiesUsed, shortlist, timings, error. Plus `AuditReport`, `Disagreement`, `PolicyStep`, `CoreVerdict`, `MultiAgentRunResult`.
  - `permissions.ts`: allowed = analyse, compare, calculate, read_evidence, read_own_store, recommend, draft. FORBIDDEN (can never be granted): purchase, submit_order, modify_listing, message_customer, read_credentials, read_payment, bypass_auth, bypass_marketplace_restrictions, solve_captcha, external_request. APPROVAL-REQUIRED future capabilities (add_to_watchlist, create_alert, export_report) are listed but never granted. `validatePolicy`, `authorize`, `authorizeTool`, `requestAction` (always refuses), `checkRecommendation` (rejects "I bought / ordered / updated your listing / messaged…").
  - `context.ts`: `AgentContext` — each agent gets its OWN evidence pool and sees the (deep-frozen) data only through permission-checked accessors; every read is checked against its declared tools and recorded (`toolsUsed` / `capabilitiesUsed`). `data(tools)` returns a view containing only those tools' slices.
  - `specialists.ts`: the 11 specialists. They REUSE Phase 6 — product case files (`buildCase`, `keyFacts`, cross-analysis, confidence), `productAnswer` (PROFIT_ANALYSIS / RISK_ANALYSIS), `listingAnswer`, `sellerAnswer` / `compareSellersAnswer` / `sellerVsMeAnswer`, `ownBusinessAnswer`, `portfolioAnswer` (lead-agent shortlists = the same list the analyst gives). Verdicts: Hunter STRONG SELL/SELL/WATCH/RESEARCH MORE/AVOID (demo never SELL); Market FAVOURABLE/MIXED/UNFAVOURABLE/UNKNOWN; Profit STRONG/ADEQUATE/WEAK/UNKNOWN (asking-price basis → caution); Risk CLEAR/CAUTION/HOLD (supplier low/out of stock, stock-out or supplier price-rise signal)/BLOCK (HIGH RISK or a severity-3 safety/IP/compliance check)/UNKNOWN; Seasonal GOOD TIMING/IN SEASON/LATE/EVERGREEN (timing, never demand); Review POSITIVE/MIXED/NEGATIVE/NOT CAPTURED (review count never sales); Listing & Psychology STRONG/NEEDS WORK/WEAK (drafts only); Creative READY; Own Business PROVEN/UNDERPERFORMING/NO OWN SALES DATA + store VERIFIED/STALE/NO DATA; Seller HIGH/MODERATE/LOW THREAT, STRENGTHENING (threats).
  - `auditor.ts`: `auditRun` re-checks every claim against the merged evidence itself. BLOCK: asking price as sold (ASKING_PRICE_AS_SOLD), review count / Google Trends / page indicator as sales or demand (REVIEWS_AS_SALES, TRENDS_AS_SALES, INDICATOR_EXAGGERATED — indicators must match the exact text seen), competitor private figures (COMPETITOR_REVENUE_UNAVAILABLE), sales volume not backed by research totals / own orders or not matching them (UNSUPPORTED_SALES_VOLUME), critical claims citing nothing / non-existent evidence / numbers not in their evidence (UNGROUNDED_CLAIM), positive calls without sold-data demand (DEMAND_EVIDENCE_INCOMPLETE). CAUTION: stale evidence (research 30 d, supplier 7 d, trends 45 d), low-confidence or ≥ 70%-inferred positive calls, case contradictions, demo data, dangling citations in findings, failed agents. Penalty = min(30, 10 × cautions) + 25 if any block. Product titles / queries count as context (a "12.5 Inch" title isn't an invented figure).
  - `registry.ts`: `defineRegistry` validates every policy (forbidden / approval-required / unknown capabilities and unregistered tools are rejected; duplicates, role mismatch and ARBITRA_CORE as an agent too). `CORE_POLICY`.
  - `routing.ts`: `planRoute` (objective via the Phase 6 planner → kind: product / compare / domain (profit or risk only) / portfolio / seller / listing / store / facts / clarify / help) + `confirmCandidates` (optional agents run only when their evidence exists — captured reviews, a seasonal fit, linked own-store data, a listing analysis — unless the objective asks for that angle). Every non-selected agent gets a reason. Portfolio objectives run in waves: lead shortlists (≤ 5) → wave 2 vets the shortlist → wave 3 auditor. The data load uses only the candidate agents' declared tools.
  - `runner.ts`: bounded concurrency (default 4), per-agent timeout (10 s), failure isolation (throws, timeouts, malformed output, permission denials, autonomous-action claims → FAILED with the reason — never retried silently, never shown as run), output validation, and an evidence ceiling: an agent can't claim more confidence than its own cited evidence supports.
  - `orchestrator.ts`: `orchestrate` (route → waves → auditor → synthesis) and `resolveSubject`. Per product: baseline = Phase 6 analyst verdict (never exceeded); Risk BLOCK → AVOID; critical agent (Hunter/Profit/Risk) failed → RESEARCH MORE; auditor missing or BLOCK → RESEARCH MORE; Risk HOLD → WATCH; profit unknown → RESEARCH MORE; disagreements weighed by evidence weight = confidence × share of non-inferred evidence (negative prevails at ≥ 0.6 × positive average → WATCH, otherwise no STRONG SELL; caution prevails at ≥ 0.8 → no STRONG SELL); auditor CAUTION → no STRONG SELL. Confidence = Phase 6 analyst confidence − audit penalty − 10 per failed critical agent (demo stays ≤ 35). Requested unknowable facts go through the Phase 6 `answerFactRequests` guard into `core.unavailable`. Optional narrative via `withCoreNarrative` (`acceptGroundedText` + `checkRecommendation`).
  - Phase 6 changes (reuse only, no behaviour change): exported `listingIds`, `sellerEvidence`/`SellerIds`, `acceptGroundedText` (used by `acceptNarrative`), and `Cites`/`StatementList`/`Section` in `answer-view.tsx`.
- **Server (`src/lib/services/agents/*`):** `engine.ts` `runMultiAgent` (validate → own-conversation check → catalogue → plan (analyst + previous runs as references) → route → ONE `gatherAnalystData` with the route's tools → `orchestrate` → `saveRun`). `run-service.ts` (`saveRun` transaction: run + one row per INVOKED agent; `listRuns`, `getRun`, `deleteRun`, `recentRunTurns`; all scoped by user).
- **API:** `GET /api/agents` (catalogue: agents, capabilities, tools, forbidden actions, approval-required = not granted); `POST /api/agents/runs` `{ objective, productIds?, sellerKeys?, conversationId? }` → `{ runId, result }` (rate limited); `GET /api/agents/runs`; `GET/DELETE /api/agents/runs/:id` (another user's id → 404).
- **Database — migration `0009_multi_agent_runs.sql`, APPLIED to Supabase (10 migrations):** `agent_runs` (objective, intent, status, verdict, label, headline, confidence, audit status, agents invoked/failed, disagreements, product_ids, seller_keys, optional `analyst_conversation_id` → analyst_conversations ON DELETE SET NULL, provider, structured `result` jsonb, timings) and `agent_results` (run_id cascade, role, wave, status, verdict, stance, headline, confidence, evidence_ids, provenance, structured `result`, error, timings; unique (run_id, role)). RLS on both: owner-select policy, anon nothing, authenticated SELECT only. Advisors: nothing new (only "unused index" on the brand-new tables).
- **UI:** `src/components/agents/agents-workspace.tsx` (objective box, examples, product context, previous runs with delete) and `run-view.tsx` (ARBITRA CORE verdict + "How ARBITRA CORE decided" policy steps + next actions + UNAVAILABLE; ranking; agents that ran by wave with why-selected, status, timing, findings, claims, risks, missing, contradictions, tools/capabilities used, errors; NOT INVOKED list with reasons; disagreements with weights; Evidence Auditor issues; evidence cards with provenance). Functional only — the JARVIS redesign is Phase 8.
- **Tests:** `tests/unit/agents-core.test.ts` (32: routing, optional agents, tool scoping, waves, clarify/help, result contract, the RESEARCH MORE example, contradictions, conflict resolution without averaging, risk hard stop, never-above-baseline, missing data, determinism, every auditor rule incl. adversarial claims, permission boundaries, frozen data, throw/timeout/malformed agents, concurrency limit, narrative gate, drafts), `agents-db.test.ts` (15, PGlite: product / PETLIBRO capture / demo / clarify / portfolio / seller / store / listing / adversarial objectives, failed and rogue agents, provider gate, conversation link, cross-user isolation, routes), `agents-render.test.ts` (3), `agents-fixtures.ts`. `ui-flow.mjs` +4 agents steps (+ sidebar page) → 85/85. `supabase-persistence.mjs` + run persist (setup), run survives restart (verify), B can't see/open/delete/link (isolation).
  - `ui-flow.mjs` now has 86 steps (incl. a 390px mobile overflow check on a run).
- **Verified (session 12):** cloud suite **606/606**; Mac VM suite **607/607** (the extra one is the old tracked `tests/unit/zz-dbg.test.ts` debug test from Phase 4, Mac-only — harmless, left alone). Typecheck, lint, production build clean (cloud + Mac VM). Playwright `ui-flow` **86/86**, no browser problems. Supabase browser e2e: setup **12/12**, verify **10/10**, isolation **12/12**. RLS with real role + JWT claims: B sees 0 of A's `agent_runs` / `agent_results`, A sees only their own (1 run, 5 agent rows), owner mismatch between run and result rows 0; anon has no privileges; authenticated has SELECT only. Secret scan clean. Mac copy byte-identical to the cloud copy (manifest diff 0, apart from `zz-dbg`).
- **Sync note:** `~/vm-sync.sh` now extracts with `tar --overwrite` (the Mac folder can't unlink files without delete permission) and empties the incoming tarball instead of deleting it. Background processes started from one `device_bash` call die when it returns — run `next build` in the foreground (it takes ~20 s in the VM).
- **Not done (by design):** no JARVIS redesign (Phase 8), no automation, no deployment. Approval-required capabilities exist only as a declared, never-granted list.

### Session 11 — Phase 6: AI Analyst (DONE, branch `milestone/ai-analyst`, tag `phase6-ai-analyst`)
**Base:** `043fc9c` (phase5) → fast-forwarded onto the LAN sign-in fix `19e2fb2` (session 10) → Phase 6 commit.

**What it is:** an evidence-grounded commerce analyst at **`/analyst`** (nav "AI Analyst"; "Ask the analyst" button on every product page).
- It reasons only over the user's own Arbitra data. It is deterministic and needs **no LLM and no paid API**.
- Every statement cites evidence ids. Every evidence item carries provenance: DIRECTLY OBSERVED / USER SUPPLIED / IMPORTED / OWN STORE VERIFIED DATA / MARKETPLACE API / INFERRED / DEMO / UNAVAILABLE.
- Unknown facts are stated as UNAVAILABLE and never filled in.
- **No hidden chain-of-thought is generated or stored.** Only a structured, user-visible reasoning summary (factors + evidence ids) is kept.

- **Pure core (`src/lib/analyst/*`, no I/O, client-safe):**
  - `types.ts`: modes (AUTO + PRODUCT, SELLER, MARKET, SEASONAL, PROFIT, RISK, LISTING_PSYCHOLOGY, REVIEW, COMPETITOR, OWN_BUSINESS), 30 intents, provenance classes, evidence refs, verdicts, the answer shape.
  - `provenance.ts`: source → provenance mapping (never upgraded), freshness, formatting, and `EvidencePool` (a null value is always UNAVAILABLE, never 0).
  - `planner.ts`: rule-based classification; tool routing (`INTENT_TOOLS`, only the relevant tools run); product/ASIN/id/seller/seasonal-event resolution.
    - Conversation references: "why?", "this product", "the product we analysed yesterday" (across conversations, 14 days), "the seller I compared earlier" (asks which one if several were compared), "my Halloween products".
    - Follow-ups continue the current subject, but a newly named unknown product is never replaced by the previous one.
    - `detectFactRequests` feeds the guards: exact sales, forecasts, competitor private data, review→sales, Trends→sales, Amazon "bought" volume, sold prices, live data, search volume.
  - `dossier.ts`: ProductDossier (the case file) → citable evidence with provenance.
    - Scores and calculations are INFERRED. Research, supplier sheets and Trends are IMPORTED. Captures are DIRECTLY OBSERVED. Seller Hub data is OWN STORE VERIFIED. Asking prices are labelled as asking, never sold.
  - `cross.ts`: 16 cross-analyses, e.g. Demand×Competition, Demand×Margin, Demand×Seasonality, Demand×Reviews, Competition×Seller strength, Supplier×Sale price, Delivery×Trust, Ratings×Recurring complaints, Momentum×Calendar, Own sales×Research, Signals×Opportunity, Price×Delivery, Risk×Profit, Profit×Confidence.
    - Search interest × store conversion is a **contradiction, never "strong demand"**.
    - Contradictions are explicit, each with a stated resolution.
  - `confidence.ts`: analyst confidence, deliberately independent of the opportunity score.
    - Inputs: source quality, independent sources, observations over time, freshness, own-store verification, imported research, contradictions (−10 each), missing critical data (−5 each), reliance on inference.
    - Demo data is capped at 35 (LOW). Calendar dates count as reliable and timeless.
  - `verdict.ts`: STRONG SELL / SELL / WATCH / RESEARCH MORE / AVOID / STRONG AVOID, starting from the Sell/Avoid classification, never one metric.
    - STRONG SELL needs a SELL classification, opportunity ≥ 75, analyst confidence ≥ 70, sold-data demand, 2+ independent sources and no contradictions or key warnings.
    - A contradiction caps SELL at WATCH. Confidence < 50 → RESEARCH MORE. Supplier out of stock → WATCH. Demo is never above WATCH.
    - Upgrade and downgrade conditions are listed ("what would change my mind").
  - `guards.ts`: `answerFactRequests` answers only from evidence or says UNAVAILABLE (e.g. "1K+ bought in past month" is quoted as text, never a number). `ungroundedNumbers` lists numbers that don't appear in the grounded sources.
  - `case.ts` / `compose*.ts`: the deterministic answer writer (VERDICT / WHY / EVIDENCE / CONFIDENCE / RISKS / OPPORTUNITY / MISSING DATA / NEXT BEST ACTION when a decision is involved, a headline + list/table otherwise). `finalize` drops unknown ids and marks inferred-only statements. `answer.demo` = all / some / none.
  - `provider.ts`: language-provider interface.
    - Default `DETERMINISTIC_PROVIDER` (no narrative).
    - `acceptNarrative` rejects model text with numbers not in the grounded answer, or with forbidden claims ("guaranteed", "risk-free", "official API data").
- **Server (`src/lib/services/analyst/*`):**
  - `dossier-service.ts`: `buildDossiers` **reuses** analyseOpportunity (scores, classification, seasonal, product checks), Profit Intelligence, explainScoreChange and the evidence loaders, plus the own Seller Hub listing linked by product id / custom label. Shaping only — no business logic duplicated.
  - `tools.ts`: the 19 tools (getProductIntelligence, compareProducts, getSellerIntelligence, compareSellers, getMarketPulse, getSeasonalOpportunities, getProfitAnalysis, getProductRisks, getReviewIntelligence, getListingPsychology, getCreativeRecommendations, getOwnBusinessPerformance, getHistoricalChanges, getBrowserEvidence, getImportedEvidence, getWatchlist, searchProducts, searchSellers, getSignals).
    - `gatherAnalystData` runs only the plan's tools and records timings. Portfolio questions read the 60 most recent products.
    - Listing psychology uses the user's Seller Hub title when linked (OWN STORE VERIFIED). Otherwise it uses the listing generated from product facts, and says so.
  - `engine.ts`: `askAnalyst`: validate → own-conversation check → catalogue → plan → tools → compose → optional narrative → `saveExchange`.
  - `conversation-service.ts`: per-user conversations; turns used as references; question → answer order kept.
  - `providers.ts`: `ANALYST_LLM_PROVIDER` = `none` (default) | `ollama` (free local model, `OLLAMA_URL`/`OLLAMA_MODEL`, localhost only). The narrative is still validated.
  - `intelligence/analyst-service.ts`: `sellerSeries` is now exported (used for "sellers getting stronger").
- **API (session-auth'd, per-user, rate limited):**
  - `POST /api/analyst/ask` `{ question, mode?, conversationId?, productIds?, sellerKeys? }` → `{ conversationId, messageId, answer, plan }`.
  - `GET /api/analyst/conversations`, `GET/DELETE /api/analyst/conversations/:id` (another user's id → 404).
  - `GET/POST /api/analyst` keeps the 8 original tools and adds the new ones (a name in both resolves to the original).
- **Database — migration `0008_ai_analyst.sql`, APPLIED to Supabase (9 migrations):**
  - `analyst_conversations`: title, mode, message count.
  - `analyst_messages`: role user|analyst, content, intent, mode, structured `answer` jsonb, verdict, confidence score/level at the time, product_ids, seller_keys, evidence_ids, provider.
  - RLS on both: owner-select policy; anon has nothing; authenticated has SELECT only.
  - Verified with real role + JWT claims: B sees 0 of A's rows, A sees only their own. Advisors: nothing new.
- **UI (`src/components/analyst/*`):**
  - `analyst-workspace.tsx`: conversations, mode picker, examples, question box, follow-up chips, delete.
  - `answer-view.tsx`:
    - Verdict badge with "Holding it back".
    - Numbered citations → evidence cards (source, field/value, provenance badge, freshness, record confidence, Inspect link). INFERRED items are dashed.
    - Contradictions box, "Not available — Arbitra won't guess", confidence factors, cross-analysis, "How Arbitra reached this", tools used.
- **Tests:**
  - New unit/integration tests: `analyst-planner` (56), `analyst-core` (29), `analyst-db` (27 — PGlite end to end incl. adversarial questions, persistence, references, route auth, isolation), `analyst-render` (3).
  - Totals: **556 in the cloud copy; 557 on the Mac** (plus `zz-dbg`).
  - `ui-flow.mjs`: **80/80**, no browser problems. 9 analyst steps: page, portfolio, product page → verdict/confidence/evidence cards, follow-up + reload, sales-figure refusal, SEASONAL mode, tools API + a second user gets 404, mobile overflow, sidebar.
  - Supabase e2e: **setup 11/11, verify 9/9, isolation 11/11** (conversation persists across restart; B gets 404 on A's conversation, can't continue or delete it, A's product ids are ignored, nothing of A's leaks into B's answers).
  - typecheck, lint and build pass (cloud + Cowork VM). Secret scan clean.
- **Not started (by instruction):** JARVIS redesign, deployment, PostHog, Inngest automation, paid AI providers. Phase 7 (multi-agent orchestration) builds on these analyst modules next.

### Session 10 — Bugfix: sign-in from a phone on the LAN (DONE, branch `bugfix/mobile-lan-auth` from `043fc9c`)
**Symptom:** on an iPhone opening the Mac's dev server at its LAN address (`http://192.168.x.y:3000`), pages rendered but Supabase sign-in failed. The same account worked on the Mac at `localhost`.
- **Root cause (reproduced with a before/after test):**
  - Next.js 16's dev server only accepts its HMR websocket (`/_next/hmr`) from `localhost`.
  - From any other host the HTML loads but the client **never hydrates**.
  - Supabase sign-in runs in the browser (`auth-form.tsx` → `signInWithPassword`), so nothing happened.
  - Worse: the form fell back to a native GET submit, which put the **email and password into the URL** and the dev log.
- **Not the cause:** cookies, the proxy, the auth callback and env URLs were all fine.
  - `@supabase/ssr` 0.12 cookies are path `/`, SameSite Lax, not Secure, host-only. They work over `http://<lan-ip>`.
  - `src/proxy.ts` reads the session on any host.
  - `/auth/callback` is unaffected.
  - There are no hard-coded localhost URLs in the auth flow.
  - `next start` (production) never had the restriction.
- **Fix:**
  1. `next.config.ts` sets `allowedDevOrigins: lanDevOrigins()`, from `src/lib/security/dev-origins.ts`.
     - It allows only **this machine's own private (RFC 1918) IPv4 addresses**, its own `.local` name, and hostnames listed in the optional `DEV_ALLOWED_ORIGINS`.
     - No wildcards and no public addresses. It's dev-only.
     - Every other origin is still refused, which is tested.
  2. The sign-in/up form has `method="post"`. If JavaScript hasn't loaded, a native submit never puts credentials in a URL or server log.
  - Auth logic, cookies, RLS and Supabase settings are unchanged.
- **Tests:**
  - `tests/unit/dev-origins.test.ts` (4 tests). Totals: 442 in the cloud copy; 443 on the Mac.
  - New `tests/e2e/lan-login.mjs`, run against **`next dev`**:
    - Covers localhost and LAN-host sign-in, the session cookie, the server reading the session after reload, the password never appearing in a URL, the no-JS POST, LAN HMR accepted, and an unlisted host refused.
    - Cloud (local auth, mapped host `arbitra-lan.test`): 14/14.
    - Same run without the fix: the 5 LAN steps fail, as expected.
    - Cowork VM (**real Supabase auth**, the VM's real private IP `172.16.10.3` detected automatically): 13/13.
  - `ui-flow.mjs`: 71/71. Supabase e2e: setup 10/10, verify 8/8, isolation 10/10. typecheck, lint and build pass.
  - Harness note: export `e2e-env.sh` **before** `with-server.sh`, so the server also gets `ALLOW_DEMO_DATA`. Without it, "analyse" returns 503.
- **On the iPhone:** restart `npm run dev` on the Mac, then open `http://<Mac LAN IP>:3000` (shown as "Network:" in the terminal).
  - If the Mac's address changes (a new Wi-Fi network), restart `npm run dev`. The allow-list is computed at start-up.
  - **Sign-up confirmation emails** opened on the phone: Supabase only redirects to allow-listed URLs. Otherwise it falls back to the Site URL (`localhost`), which the phone can't open.
  - To confirm accounts from the phone, add `http://<Mac LAN IP>:3000/**` under Supabase → Authentication → URL Configuration → Redirect URLs. This is a dashboard setting, not changed here. Password sign-in doesn't need it.
- **Phase 6 (AI Analyst):** was in progress when this fix was made; completed in session 11, above. The work-in-progress archive `_transfer/phase6-wip.tgz` is no longer needed and is safe to delete.

### Session 9 — Browser Companion (DONE, branch `milestone/browser-companion` from `078ba00`, tag `phase5-browser-companion`)
**What it is:** a user-initiated, browser-assisted research workflow. The user clicks the Arbitra button on a page they're viewing, reviews and edits what was detected, and sends ONE capture to their own Arbitra.
- **What it never does:** bypass auth, anti-bot protections, rate limits or marketplace restrictions; scrape in stealth or in bulk; solve CAPTCHAs; buy anything; impersonate an API.
- **Labelling:** browser data is labelled **DIRECTLY OBSERVED** and never shown as marketplace API data.
- **Unchanged:** the official eBay provider.

- **Contract** (`src/lib/companion/contract.ts` zod v1; zod-free helpers in `fields.ts`):
  - Sections: product / listing / reviews / supplier / trend.
  - Required for every capture: `userInitiated: true`, client `captureId` (idempotency), `capturedAt`, `captureMethod`, `adapter`, `pageType`, `source` (url/domain/title), per-field `fieldOrigins` (observed / user_supplied / inferred), `unavailable` fields and `confidence` (core-field completeness). Options: productId, createProduct, addToWatchlist.
  - Provenance categories used in the UI: DIRECTLY OBSERVED / USER SUPPLIED / IMPORTED / INFERRED / OWN STORE VERIFIED DATA.
- **Privacy guard** (`guard.ts`, runs in the page AND on the server; `filter.ts` server-side):
  - Refuses checkout, basket, sign-in, account, orders, payment and address pages, and private/local hosts.
  - Canonical URLs: Amazon `/dp/ASIN`, eBay `/itm/<id>`; tracking, session and credential parts are dropped.
  - Strips "Deliver to …", postcodes, emails and phone numbers.
  - Unknown keys are dropped by zod.
- **Adapters** (`src/lib/companion/adapters/*`, pure DOM, tested with linkedom fixtures in `tests/fixtures/companion/`):
  - **Amazon product pages:** title, ASIN, brand, category, price/RRP, availability (+ inferred stock state), delivery (+ inferred days), inferred shipping, seller, rating, review count, star distribution, variation, bullets, and the "bought in past month" indicator (text only).
    - Opt-in review excerpts, without reviewer names.
    - Never reads the delivery-location widget, account menu, basket, form fields or reviewer names.
  - **Generic:** schema.org JSON-LD (incl. `@graph`), OpenGraph/product meta and microdata, plus the user's selected text. Survives malformed JSON-LD.
  - **eBay listing (light):** only what's visible; "X sold" only when shown.
  - **Google Trends:** term, region and period from the URL; values pasted by the user.
- **Server** (migration **`0007_browser_companion.sql`, APPLIED to Supabase**, 8 migrations total):
  - `companion_tokens`: SHA-256 hash only. RLS on with **no client access at all**.
  - `companion_captures`: capture history, unique `(user_id, capture_id)`, dedupe key, payload, field origins, unavailable, confidence, status saved|duplicate.
  - `review_observations` and `listing_observations`.
  - `product_observations.review_rating` / `review_count`.
  - Owner-select RLS on captures and observations.
  - `services/companion/token-service.ts`: `arbc_` tokens, capture scope only, 180-day expiry, max 10 active, revocable, `lastUsedAt` tracked.
  - `services/companion/capture-service.ts` → `processBrowserCapture`, in order:
    1. Validate, filter for privacy, check capture time (≤10 min in the future, ≤30 days old).
    2. Idempotency by capture id; content duplicate (same page + values + day) → logged as a duplicate, no new observation.
    3. Find the product (explicit → ASIN → GTIN → URL → SKU → trend query) or create a real non-demo product (`SUPPLIER_CAPTURE`).
    4. Save the capture row, then the supplier observation through the import pipeline (`sourceType companion`), review observation (themes INFERRED from excerpts via `reviews.ts` when not supplied), listing observation and trend observation.
    5. Refresh: capture-product re-analysis (`analyseCaptureProduct`, keeps image/category/rating via `services/companion/extras.ts`) or `recordImportObservation` → a NEW observation + signals.
    6. Optional watchlist. Demo products are never blended.
  - `src/lib/api/companion-handler.ts`: Bearer token OR session. An invalid bearer never falls back to cookies, and no CORS headers are set.
  - Routes:
    - `POST /api/companion/capture` (rate limited per user + token).
    - `GET /api/companion/session` (masked email, for "Test connection").
    - `GET/POST /api/companion/tokens` and `DELETE /api/companion/tokens/:id` (session only).
    - `GET /api/companion/captures`.
    - `src/proxy.ts` lists the two token routes as public; the routes authenticate themselves.
  - eBay account-deletion handler also scrubs browser-observed seller names (`listing_observations.seller`, capture payloads).
- **Intelligence** (`opportunity.ts`, `classification.ts`, `evidence.ts`, `evidence-service.ts`):
  - Reviews → RISK only (weak rating, few reviews, recurring problems) plus a "Recurring problems in reviews" RETURN_RISK concern.
  - Viewed listings → fallback selling price (labelled asking prices, not sold) and a competition reason. They're too small a sample to score competition.
  - Visible indicators ("1K+ bought", "47 sold") → neutral demand notes, **never** demand scores.
  - Confidence points; DIRECTLY OBSERVED badge (new `EvidenceBadge` and `DataSource` `browser_observed`, reliability 0.75).
- **Duplicate key fix** (previous milestone's ingestion): Product Research and Trends dedupe keys now include the linked product (only when one is linked). Re-importing the same file stays a duplicate; the same figures deliberately linked to another product are kept. Found because the Supabase e2e re-ran the same research capture twice in one day.
- **Extension** (`extension/`, Chrome/Chromium MV3; README has install steps and the permissions table):
  - Permissions: `activeTab`, `scripting`, `storage`, plus host access to `http://localhost:3000` / `127.0.0.1:3000` only. Other Arbitra origins are requested at runtime.
  - No background script, no content scripts.
  - Popup "CAPTURE TO ARBITRA": editable fields with OBSERVED / INFERRED / YOU chips, a missing-fields list, opt-in review excerpts, and generic / "use selected text" fallbacks. Buttons: SAVE OBSERVATION / ANALYSE IN ARBITRA / ADD TO WATCHLIST / COMPARE / CANCEL.
  - Token-only requests (`credentials: "omit"`).
  - Sources in `extension/src/*.ts` (bundled with esbuild by `npm run companion:build` → `extension/build/*.js`, **committed**; `.gitignore` now ignores only the root `/build/`). The injected `capture.js` has no network code and never reads form fields (tested).
- **Arbitra UI:**
  - `/companion` (nav "Browser Companion"): connect + token manager, GENERIC CAPTURE form (USER SUPPLIED), capture history.
  - `/companion/captures/[id]`: field-by-field provenance and a COMPARE table against earlier captures.
  - Product page "Your imported data": captured reviews, listings and indicators. Provenance legend.
- **Tests:**
  - Unit/integration (cloud): `companion-adapters` (16), `companion-db` (15, incl. route auth with real NextRequest + bearer, isolation), `companion-extension` (9), `companion-render`, plus the dedupe test. Totals: **438 in the cloud copy; 439 on the Mac** (plus `zz-dbg`).
  - Playwright `ui-flow.mjs`: **71/71** (8 companion steps: token, Amazon adapter on a routed fixture page, token-only API, popup UI with a chrome.* stand-in, history/details, product evidence, generic capture, revoked token = 401).
  - `tests/e2e/extension-load.mjs`: loads the unpacked extension into real headless Chromium (`channel: "chromium"`; the headless shell can't run extensions); 3/3.
  - Supabase e2e: companion persistence, restart and isolation steps added.
- **Dev dependencies added:** `linkedom` (adapter tests), `esbuild` pinned (already present transitively). **Run `npm install` on the Mac once.**
- **Not started (by instruction):** PostHog, Inngest automation, final JARVIS redesign, deployment, Chrome Web Store publishing. Also not built: extension adapters beyond Amazon / eBay-listing / Google Trends / generic, and in-extension product search/linking (link from the web form or by identifier).

### Session 8 — Real Data Ingestion layer (DONE, branch `milestone/real-data-ingestion` from `6f8fc7e`, tag `phase4-real-data-ingestion`)
**Why:** the eBay Developers Program registration was rejected, so Arbitra must work on data the user legitimately owns or can see. The official eBay provider stays intact as a dormant optional provider (with its mocked tests). Arbitra does not scrape, does not touch private eBay APIs and does not automate retail-to-eBay fulfilment.

- **Pipeline** (`src/lib/ingestion/*`, pure, runs in the browser):
  - Parsing: CSV/TSV/semicolon (`text.ts`), a zero-dependency XLSX reader (`xlsx.ts`), JSON and pasted text.
  - Detection (`detect.ts`) recognises Seller Hub orders/transactions, listings, traffic and Promoted Listings reports, Product Research, supplier sheets and Google Trends.
  - Privacy (`privacy.ts`): buyer name/username/email/phone/address/postcode, notes, tracking and payment refs are DROPPED on the device before upload.
  - Normalisers (`normalize.ts`, `trends.ts`) feed `pipeline.ts`, which handles validation, in-file dedupe, majority currency, staleness and the summary (ROWS IMPORTED / SKIPPED / DUPLICATES / WARNINGS / DATA CONFIDENCE).
  - Every record carries provenance: source, source type, import date, observation date, confidence, raw ref, `historical: true`.
- **Server side:**
  - `schemas.ts` re-validates every record with zod: unknown keys are dropped, free text is redacted (emails, +/0-prefixed phone numbers), identifiers are kept verbatim, unsafe links and future dates are rejected. The server also rebuilds provenance.
  - `services/ingestion/import-service.ts`:
    - Chunked flow: `beginImport` → `appendImportRecords` (≤1 MB chunks, DB dedupe on `(user_id, dedupe_key)`, product linking) → `finishImport` (refresh).
    - Also: `captureRecord`, `listImports`, `deleteImport`, `getOwnBusiness`, `listImportedRecords`, `listProductOptions`.
  - `evidence-service.ts` loads the latest research/supplier/trend evidence plus own sales per product.
- **Product linking:**
  - Explicit product id first.
  - Then supplier ref/URL ↔ product ASIN/id/URL.
  - Research/trends match by query only when every query word (2+ words) is in exactly one product title.
  - Own sales link when the Seller Hub custom label (SKU) = the product's ASIN/id.
- **Provider-independent products** (`capture-product.ts`): a supplier capture with no matching product becomes a NON-demo product (`source_marketplace = SUPPLIER_CAPTURE`). Its analysis has no marketplace candidates (none invented), and new captures re-analyse it.
- **Intelligence:**
  - `intelligence/evidence.ts` defines the badges and research/own-sales demand.
  - `opportunity.ts` takes `evidence` and applies it to NON-demo analyses only:
    - Demand: verified own sales > Product Research (cap 85; opportunity capped at 80 for query-level research).
    - Competition: from the research seller count when there are no matched listings.
    - Profit: from captured supplier price + research average sold price.
    - Risk: stock-out, low stock, slow delivery and stale captures.
    - Momentum: Google Trends and the research trend (labelled "never sales").
    - Confidence rises with verified research values.
  - Demo products show imported data but never combine it (`importedEvidence.note`).
  - `classification.ts` adds evidence-aware concerns (query-level match = severity 1, low sell-through, research seller count, captured stock-out).
  - New signals: SELL_THROUGH_RISE/DROP, SEARCH_INTEREST_RISE/DROP, STOCK_OUT, BACK_IN_STOCK (`signals.ts`, Market Pulse).
  - After an import, every affected non-demo product gets a NEW observation (`trigger = 'import'`, never overwriting) plus signals (`recordImportObservation`).
  - AI Analyst tools: `importedEvidence`, `ownStorePerformance`.
- **Own Business Intelligence** (`own-business.ts`, labelled OWN STORE VERIFIED DATA):
  - Revenue, units, ASP, fees.
  - Profit only where unit costs are known (from the user's supplier captures).
  - Conversion and CTR, ACoS/ROAS, velocity (30 days to the last sale in the data — historical), repeat products, monthly and category figures.
- **Database — migration `0006_real_data_ingestion.sql`, APPLIED to Supabase:**
  - New tables: `data_imports`, `own_sales`, `own_listing_snapshots`, `own_ad_stats`, `market_research_observations` (provenance label `EBAY_PRODUCT_RESEARCH_USER_SUPPLIED`), `supplier_observations`, `trend_observations`.
  - New `product_observations` columns: `sell_through_pct`, `research_seller_count`, `research_avg_sold_price`, `search_interest`, `stock_status`, `evidence_sources`, `trigger`, `import_id`.
  - Updated CHECKs for signal types and sales evidence (`own_sales`, `research`).
  - RLS on all 7 tables with an owner-select policy (no anon access, no client writes).
  - No buyer columns exist anywhere. User deletion cascades to every table; none stores eBay usernames, so the eBay account-deletion handler is unaffected.
- **API** (all session-auth'd, per-user, rate limited):
  - `GET/POST /api/imports`, `POST /api/imports/:id/records`, `POST /api/imports/:id/finish`, `DELETE /api/imports/:id`.
  - `POST /api/ingest/capture`: browser-companion contract v1 (`src/lib/ingestion/companion.ts`), `userInitiated: true` required, one record per request. No extension or crawler exists.
  - `GET /api/own-business`.
- **UI — `/data` "Data Inbox"** (nav item), tabs IMPORT DATA / SELLER HUB / PRODUCT RESEARCH / SUPPLIER DATA / TREND DATA / IMPORT HISTORY:
  - Flow: drag/drop/file/paste → detect (with override) → preview → validate → privacy note → warnings → import in chunks → result.
  - Product Research fast-capture form (with paste-to-fill), supplier capture form, Own Business view, research/supplier/trend lists, history with a two-step delete.
  - Provenance badges (`components/intelligence/evidence-badge.tsx`) on the opportunity card, reason lists (inline source tags) and Market Pulse.
  - Product page "Your imported data" card.
  - Tab list lives in `components/data-inbox/tabs-config.ts`: a plain module, because a server page can't read arrays exported from a "use client" file.
- **Tests:**
  - Unit/integration: `ingestion`, `ingestion-server`, `imported-evidence`, `imports-db` (PGlite end to end), `data-inbox-render`. Totals: 395 in the cloud copy; 396 on the Mac (plus `zz-dbg.test.ts`, see below).
  - UI e2e: `ui-flow.mjs`, 62/62 (7 new Data Inbox steps).
  - Supabase e2e: setup 9/9, verify 7/7, isolation 9/9 (import persistence + cross-user isolation added).
- **Leftover to clean up:** `tests/unit/zz-dbg.test.ts` is a debug script committed by mistake in `6f8fc7e`. It's harmless (no assertions, writes /tmp/dbg.json). Delete it in a later session.
- **Not started (by instruction, session 8):** browser companion extension (built in session 9), PostHog, Inngest automation, deployment, final JARVIS redesign.

### Session 7 — Commerce Intelligence layer (DONE, committed on branch `milestone/commerce-intelligence`, tag `phase3-commerce-intelligence`)
**eBay status: the user's eBay Developers Program registration was REJECTED.** Live eBay API access is an external blocker only. Don't bypass it, don't create other developer accounts and don't scrape. The official eBay provider and its mocked tests (Milestone B) stay exactly as they are. Everything below is provider-independent and works on demo data or on any future official data source.

- **Where it lives:**
  - `src/lib/intelligence/*`: pure, no I/O, safe in client components.
  - `src/lib/services/intelligence/*`: database and read models.
  - `src/components/intelligence/*`: UI.
  - Shared base `core.ts`:
    - Confidence levels VERY HIGH / HIGH / MEDIUM / LOW / INSUFFICIENT DATA (`computeConfidence`: freshness, amount of data, match quality, observations, provider reliability, conflicting signals; estimates and demo are capped).
    - `ExplainedScore` (every score has reasons + confidence), plus ProductFacts / ListingDraft / MarketContext.
- **Opportunity engine** (`opportunity.ts`): six explainable scores plus OPPORTUNITY 0–100.
  - The six scores: DEMAND, COMPETITION, PROFITABILITY, RISK, MOMENTUM, DATA CONFIDENCE.
  - OPPORTUNITY = settings weights + momentum + seasonal timing; every point is shown as weight × score.
  - No sold data → demand null, "HISTORICAL SALES DATA UNAVAILABLE", opportunity capped at 60 and confidence at MEDIUM. LOW confidence caps it at 70.
- **Sell / Avoid** (`classification.ts`): SELL / INVESTIGATE vs AVOID / HIGH RISK / INSUFFICIENT DATA.
  - Never from one metric.
  - AVOID needs independent concerns from 2+ dimensions, at least one of them a market or economics concern. Concerns with the same evidence id count once.
  - HIGH RISK needs a serious compliance/IP concern plus corroboration.
  - SELL needs real demand evidence, MEDIUM+ confidence and 3+ supports across 2+ dimensions.
  - Product checks (`product-risk.ts`): safety/compliance, IP/VeRO, returns, shipping, differentiation. These are heuristics, not legal advice.
- **Seasonal Intelligence** (`seasonal.ts`, `/seasonal`):
  - 17 UK events and periods with computed dates (Easter computus, Mothering Sunday, Father's Day, Black Friday…).
  - Research windows open before selling windows.
  - Late-entry risk uses a 12-day lead time.
  - Views NOW / NEXT 30 / 60 / 90 days.
  - No demand figures.
- **Seller Intelligence** (`seller-intel.ts`; `/sellers` "Sellers in your research", `/sellers/[sellerKey]` SELLER DOSSIER, `/sellers/compare?ids=`):
  - Dossier: strength, threat, pricing aggressiveness, categories, positioning, postage, activity.
  - Comparison of 2–6 sellers.
  - BEST/WEAKEST OBSERVED PRODUCTS only with reported sold history; otherwise STRONGEST/WEAKEST OBSERVED LISTINGS (observed counters or a labelled estimate); otherwise HISTORICAL SALES DATA UNAVAILABLE.
  - Additions/removals need 2+ seller-research observations.
  - Scoped to the user's own research.
- **Market Pulse** (`market-pulse.ts`, `/pulse`):
  - Sections: EMERGING / HIGH OPPORTUNITY / MOMENTUM / COMPETITION COOLING / MARGIN EXPANSION / WATCH / THREAT. Each entry says why it's there.
  - Filters are URL params: category, supplier cost, marketplace, margin, competition, confidence, opportunity, season, freshness. A missing value fails a filter instead of counting as zero.
- **Profit Intelligence** (`profit-intel.ts`, `/calculator`):
  - Outputs: gross / net / risk-adjusted profit, margin, ROI, break-even, minimum viable price.
  - Inputs: ad rate, packaging, payment %, return reserve, supplier change %.
  - Scenarios for 1/3/5/10/custom sales per day, and sensitivity for supplier +5/10/15%, sale −5/−10%, return rate and ad rate. All labelled "What-if scenario, not a forecast".
  - Keeps the Playwright ids (`#pc-*`, `#profit`); the £14.75 check still passes.
- **Product Autopsy** (`autopsy.ts`, `/autopsy`): LOW DEMAND / LISTING / PRICING / COMPETITION / TIMING / SUPPLIER / INSUFFICIENT DATA, each LIKELY / POSSIBLE / NOT INDICATED / UNKNOWN with evidence and what to check. It never calls missing sold data "low demand" and never claims causation. Optional user-supplied listing stats.
- **Listing Studio** (`listing-studio.ts` + `uk-trust.ts`, `/studio/listing`):
  - Generates balanced / search / conversion titles (≤80 chars), description with placeholders, bullets, item specifics plus missing ones, pricing, postage and returns guidance.
  - Scores: TITLE / COMPLETENESS / SEARCH RELEVANCE / READABILITY.
  - Built only from product facts. Competitor titles are used only for term popularity, never copied.
  - Tabs: Listing, UK trust (never implies UK dispatch; flags misleading claims and typed-in badges), Psychology, Reviews.
- **Behavioural commerce** (`behavioural.ts`):
  - CONVERSION PSYCHOLOGY SCORE with 13 sub-scores, kept separate from SEARCH VISIBILITY. The disclaimer says psychology doesn't guarantee ranking.
  - `ETHICAL_GUARDRAILS` / `violatesGuardrails` block fake scarcity/urgency, fake reviews or badges, misleading location claims and deceptive pricing.
  - Dark patterns in the seller's own text are detected.
- **Reviews + cross-analysis** (`reviews.ts`, `cross-analysis.ts`):
  - Analyses pasted reviews in the browser (nothing uploaded or stored), with mandatory provenance.
  - Sections: love / complaints / objections / return risk / unmet needs / opportunities, each with verbatim snippets and confidence.
  - UNMET BUYER INFORMATION NEED only when complaints recur AND fewer than 50% of matched competitors show that information.
- **Creative Studio** (`creative.ts`, `/studio/creative`):
  - 6 shot prompts built from facts. The negative prompt always excludes text, logos, badges, flags and borders.
  - IMAGE QUALITY SCORE from metrics measured locally in the browser (`measure-image.ts`) plus the user's tri-state checklist. Unknown answers are never assumed. eBay's 500px minimum and 1600px recommendation are stated.
- **Historical observation model** (migration `0005_intelligence_observations_and_signals`, applied to Supabase):
  - `product_observations`: one per analysis; re-scoring updates it in place. Stores seller UUIDs, never usernames.
  - `seller_observations`: per user's seller research; cascades with the seller.
  - `intelligence_signals`: idempotent per (user, key).
  - RLS on all three with owner-only SELECT policies; anon has nothing.
  - Recorded automatically in `persistAnalysis` / `rescoreProduct` (best effort, never breaks an analysis) and in seller research (which now also stores the listings it saw).
  - **History starts from Arbitra's first observation (5 Oct 2026); nothing is back-filled.**
  - eBay account deletion also removes the seller's ids from observations; seller observations cascade.
- **Signal engine** (`signals.ts`): COMPETITION DROP/SPIKE, SUPPLIER PRICE DROP/INCREASE, MARGIN EXPANSION/COMPRESSION, PRICE ANOMALY, MATCH CONFIDENCE DROP, SEASONAL WINDOW OPENING/CLOSING.
  - Only from two stored observations of the same product (plus the calendar).
  - Never compares demo with real data, and never treats null as 0.
  - Shown on product pages ("Signals & observation history") and in Market Pulse.
- **AI Analyst foundation** (`analyst.ts` + `analyst-service.ts`, `GET/POST /api/analyst`):
  - 6 tools with Zod schemas and a JSON-schema catalogue: explainScoreChange, researchThisMonth, compareProducts, sellersBecomingStronger, productsNeedingAttention, findProducts.
  - Each returns structured data + evidence + confidence + caveats. **No LLM and no generated answers yet.**
- **Product page:** new "Commerce intelligence" card (collapsed details, links to the studios) and "Signals & observation history" card.
- **Navigation:**
  - Main: Market Pulse, Seller Intelligence (was Seller Research), Seasonal Intelligence.
  - Tools: Listing Studio, Creative Studio, Product Autopsy, Profit Intelligence (was Profit Calculator), Supplier Match.
- **Verified (session 7):**
  - typecheck, lint, **334/334 unit tests** (23 files, incl. PGlite DB integration and a server-render check of every new component), `next build` (cloud + Cowork VM).
  - UI e2e **54/54** (local PGlite production server; adds intelligence card, dossier, compare, pulse filter, seasonal, Listing Studio tabs incl. reviews, Creative, Autopsy, Profit Intelligence, analyst API).
  - Supabase e2e **22/22** (setup 8, verify 6, isolation 8; B gets 404 on A's dossier, an empty pulse and nothing from the analyst).
  - Supabase advisors: nothing new.
- **Not built (later milestones):** final JARVIS visual redesign, browser extension, PostHog SDK, Inngest automation, deployment, live eBay work, LLM answers for the AI Analyst, persistent review storage.

### Session 6 — Milestone B: eBay UK integration, built and mock-tested (NOT live-tested)
**Update (session 7): the eBay developer registration was rejected** — see Session 7; the steps below apply only if official access is ever granted. Originally: the user's eBay Developers Program account was pending approval, so nothing has called eBay. Everything that doesn't need credentials is built and tested against mocked responses shaped like eBay's official OpenAPI contracts (Browse v1.20.4, OAuth, Notification API). **Don't claim live eBay works until the steps under "After eBay approval" pass.** No scraping, no approval workarounds, and seller data stays (the user chose the Marketplace Account Deletion route, option b).

- **Provider architecture** (`src/lib/providers/ebay/`):
  - `config.ts`: production/sandbox hosts (`api.ebay.com` / `api.sandbox.ebay.com`), marketplace table (EBAY_GB = GBP, en-GB, ebay.co.uk; plus US/DE/FR/IT/ES/CA/AU), `X-EBAY-C-ENDUSERCTX` builder, Browse limits (limit ≤200, offset ≤9999, ≤10,000 results, getItems ≤20 ids).
  - `oauth.ts`: client-credentials app token. Cached per environment + client id + scope, refreshed 5 min before expiry, concurrent callers share one request, `invalidateEbayToken` on 401. Refuses to call eBay without keys (`NOT_CONFIGURED`).
  - `http.ts`: one fetch wrapper for every eBay call. Timeouts, retries on network/500/502/503/504 with jittered backoff, a short `Retry-After` wait on 429 (otherwise `RATE_LIMITED` plus a fail-fast window), error mapping (400/401/403/404, OAuth `invalid_client`/`invalid_scope`) keeping eBay's `errorId`. Secrets never appear in messages.
  - `client.ts`: adds the Bearer token, `X-EBAY-C-MARKETPLACE-ID`, `X-EBAY-C-ENDUSERCTX` (country=GB, optional postcode) and `Accept-Language`. Retries once with a new token after a 401.
  - `parse.ts`: summary/detail → `MarketplaceListing`. Price and the cheapest stated shipping (null when unknown, never 0), condition ids, GTINs (item, product, EAN/UPC/ISBN aspects), MPN, brand, colour, size, material, images, category path, item location, ePID, seller username/feedback/userId, `estimatedSoldQuantity` (lifetime counter only). "Does not apply"/"N/A" become null; "Unbranded" is kept so the matcher can cap it.
  - `browseProvider.ts` (`EbayProvider`): keyword search, GTIN search (checksum-validated; never combined with `q`), filters (new, fixed price, deliveryCountry GB, price range + currency, sellers, item location), pagination (`searchPages`), `getListing`, batched `getListings` (20 per call), Taxonomy categories, seller search, health. Caches: search 10 min, item 30 min, categories 24 h.
  - `health.ts`: per-environment status (ok/degraded/rate_limited/auth_error/access_denied/down), calls today, token requests today. `GET /api/providers/health` (signed-in only) reports it without secrets; Settings → Data sources shows a "Status:" line.
  - Registry/env: `EBAY_ENVIRONMENT` switches sandbox ↔ production; new optional `EBAY_DELIVERY_POSTCODE`.
- **Matching** (`src/lib/domain/matcher.ts`): any shared GTIN ⇒ EXACT; explicit material conflict caps at 65, explicit apparel-size conflict caps at 50; tiers unchanged (EXACT ≥90, HIGH 75–89, LIKELY 60–74, SIMILAR 40–59, LOW <40). `productMatcher.ts` enriches top candidates with one batched getItems call.
- **Sold-data rules:**
  - Every number is labelled REAL / OBSERVED / ESTIMATED / DEMO / UNAVAILABLE (`dataKind()` in `domain/types.ts`; shown in the source-badge tooltip).
  - Only Marketplace Insights or CSV imports count as historical sales (`SOLD_HISTORY_SOURCES`). Otherwise the demand panel shows **HISTORICAL SALES DATA UNAVAILABLE** and explains OBSERVED vs ESTIMATED.
  - Snapshots no longer invent a last-sold timestamp; Insights rows without a numeric quantity are dropped, never zero. Live mode never falls back to demo data.
- **Marketplace Account Deletion compliance:**
  - Route `src/app/api/ebay/account-deletion/route.ts` (public in `src/proxy.ts`):
    - GET answers `challenge_code` with `{"challengeResponse": sha256(code + token + endpoint)}`; 503 until `EBAY_DELETION_VERIFICATION_TOKEN` and `EBAY_DELETION_ENDPOINT_URL` are set.
    - POST verifies `X-EBAY-SIGNATURE` (ECDSA, key from the Notification API `public_key/{kid}`, cached 1 h) → 412 if missing/invalid; 64 KB body limit; 204 on success or duplicate, 500 on failure so eBay retries.
  - `src/lib/services/ebay-account-deletion-service.ts`: in one transaction, deletes the seller (matched by username or immutable userId) and their listings (snapshots/matches cascade), and replaces the username with `[deleted eBay user]` in saved analyses, scans and scan results. Idempotent per notification id; failures are recorded and retried. Logs contain no personal data.
  - Migration `drizzle/0004_ebay_seller_ids_and_deletion_log.sql`: `sellers.ebay_user_id` + index, and the `ebay_account_deletions` log (no user identifiers stored; RLS on, no anon/authenticated access).
- **Tests:** 139 unit tests (50 earlier + 89 new): `ebay-oauth-http`, `ebay-provider`, `ebay-matching`, `ebay-notifications`, `ebay-account-deletion`, `ebay-account-deletion-route`, `sold-data-rules`, `live-pipeline-offline`. Synthetic fixtures are in `tests/fixtures/ebay/` and helpers in `tests/helpers/` (mock fetch router, ECDSA notification signer, in-memory PGlite with migrations).
- **Verified (session 6, Cowork VM against Supabase, mocked eBay only):**
  - Checks: typecheck, lint, **139/139 unit tests**, `next build`.
  - Migration 0004 applied to Supabase: 5 migrations recorded, `sellers.ebay_user_id` exists, `ebay_account_deletions` has RLS on and no anon/authenticated access. The advisors show nothing new beyond the expected "RLS enabled, no policy" INFO on server-only tables.
  - Supabase persistence e2e still **20/20** (setup 7, verify after restart 6, isolation 7). The setup "add to watchlist" step is now idempotent when the test user already watches the product.
  - Running server: `/api/ebay/account-deletion` gives GET 503 (unconfigured) and POST 412 (unsigned); `/api/providers/health` gives 401 when signed out.
  - **Live eBay: NOT tested; developer account pending approval.**
- **The "hanging" command in session 6:** a HANDOFF.md edit that the user interrupted before it ran. Nothing was stuck; the turn was simply long. Later steps are kept short.

#### After eBay approval — exactly what remains
1. **Sandbox keys** (developer.ebay.com → Hi <name> → Application Keys → Sandbox → Create a keyset). Put them in `~/Desktop/arbitra/.env.local` (never in chat):
   - `EBAY_CLIENT_ID=` App ID (Client ID)
   - `EBAY_CLIENT_SECRET=` Cert ID (Client Secret)
   - `EBAY_ENVIRONMENT=sandbox`

   Sandbox needs no deletion endpoint. Then, from the Cowork VM: token, keyword search, GTIN search, getItem/getItems, pagination, error handling. Fix any field-mapping gaps in `parse.ts` (sandbox data is sparse and synthetic).
2. **Production keys** need the deletion endpoint first, which needs a public HTTPS deployment (not started; deployment is a later milestone). On the deployed server set:
   - `EBAY_DELETION_VERIFICATION_TOKEN`: 32–80 characters, `A–Z a–z 0–9 _ -`
   - `EBAY_DELETION_ENDPOINT_URL`: `https://<domain>/api/ebay/account-deletion`, exactly as entered in eBay

   Then, in the portal, go to Alerts & Notifications → Marketplace Account Deletion: enter an email, the endpoint and the token, Save (eBay sends the challenge GET), then "Send Test Notification" (expect 204 in the server log).
3. Production keyset into `.env.local`/the host with `EBAY_ENVIRONMENT=production`. Optionally set `EBAY_DELIVERY_POSTCODE`. Run migration 0004 on any new database.
4. **Real EBAY_GB test:** analyse a real amazon.co.uk product. Check prices/shipping in GBP, seller data, GTIN/keyword matches, the HISTORICAL SALES DATA UNAVAILABLE banner, `/api/providers/health`. Then commit **"Real eBay UK marketplace integration"**.
5. Optional: apply for Marketplace Insights (Limited Release) for real sold history. Its field names are unverified and the contract isn't public; set `EBAY_MARKETPLACE_INSIGHTS_ENABLED=true` only if eBay grants it.
6. Remove the e2e test users from Supabase when testing is finished (see Milestone A notes).

### Session 5 — Milestone A: production Supabase persistence + auth (DONE, committed)
Commit **"Production Supabase persistence and auth"** on top of tag `phase1-mvp-baseline`. Milestone B (eBay UK) follows in session 6, above.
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
   - eBay Browse API + OAuth + account-deletion endpoint (`src/lib/providers/ebay/*`). Mock-tested only; developer account pending approval (session 6).
   - Amazon Creators API and Keepa adapters
   - eBay Marketplace Insights adapter. eBay's docs pages for it couldn't be read, so its field names (`itemSales[].itemId`, `lastSoldDate`, `totalSoldQuantity`) come from prior knowledge and are marked "verify" in the code.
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
- [ ] Live eBay test: blocked — the eBay developer registration was rejected (external blocker; no workarounds). The integration is built and mock-tested (session 6); follow "After eBay approval" at the top of this file.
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
npm test              # vitest run (334 tests, incl. mocked eBay + Commerce Intelligence)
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
  - eBay: `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `EBAY_ENVIRONMENT` (sandbox/production). These can be entered in Settings instead; they're stored encrypted. Optional `EBAY_DELIVERY_POSTCODE`.
  - eBay production compliance: `EBAY_DELETION_VERIFICATION_TOKEN`, `EBAY_DELETION_ENDPOINT_URL` (see Milestone B).
- **Optional:**
  - Amazon: `AMAZON_CREATORS_CREDENTIAL_ID`, `_SECRET`, `_VERSION` (3.2 for UK/EU) and `AMAZON_ASSOCIATE_TAG`, **or** `KEEPA_API_KEY`. Without either, the user enters Amazon details manually, labelled "User supplied".
  - eBay sold data: `EBAY_MARKETPLACE_INSIGHTS_ENABLED=true`, only if eBay approves the app.
  - Supabase: `DATABASE_URL`, `AUTH_MODE=supabase`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
  - Inngest: `JOB_RUNNER=inngest`, `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`.
  - AI: `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` (default `claude-sonnet-5-5`).
  - Other: `DATA_MODE` (auto/demo/live), `ALLOW_DEMO_DATA`, `RATE_LIMIT_ANALYSES_PER_HOUR`, `RATE_LIMIT_SCANS_PER_HOUR`.
  - Dev only: `DEV_ALLOWED_ORIGINS`, extra hostnames that may open `npm run dev` (this Mac's own LAN address is allowed automatically; see session 10).
  - AI Analyst narrative (optional): `ANALYST_LLM_PROVIDER` (`none` default | `ollama`), `OLLAMA_URL` (default `http://127.0.0.1:11434`, localhost only), `OLLAMA_MODEL` (default `llama3.1`). The analyst is complete without any of them.
  - External Intelligence (Phase 9, all optional, server-side only, never `NEXT_PUBLIC_`): `YOUTUBE_API_KEY`, `COMPANIES_HOUSE_API_KEY`, `DESCRIPIO_API_KEY` (placeholder), `PINTEREST_APP_ID` / `PINTEREST_APP_SECRET` / `PINTEREST_REFRESH_TOKEN` (placeholder), `EBAY_MARKETPLACE_ID` (informational). Amazon aliases: `AMAZON_CREATORS_CLIENT_ID`, `AMAZON_CREATORS_CLIENT_SECRET`, `AMAZON_PARTNER_TAG`. GDELT, Frankfurter and Open Food Facts need no key.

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
