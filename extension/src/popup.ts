import { guidedActiveSearchUrl, inferGuidedMarketContext, isArbitraPage, parseGuidedMarketContext, type GuidedMarketContext } from "@/lib/companion/guided-market";
import type { CaptureDraft, ExtractResult } from "@/lib/companion/adapters/types";
import { sellerScopeOf } from "@/lib/market/seller-scope";
import { FIELD_LABELS, PROVENANCE_CATEGORY_LABELS, type FieldOrigin, type ProvenanceCategory } from "@/lib/companion/fields";
import { applyEdits, buildPayload, parseTrendValues, type EditValue } from "@/lib/companion/payload";

/**
 * Arbitra Companion popup. Runs only when the user clicks the toolbar button:
 *  1. reads the CURRENT tab with the matching page adapter (activeTab — nothing else),
 *  2. shows what was detected, what was inferred and what is missing, all editable,
 *  3. sends ONE capture to the user's own Arbitra app with their personal capture token.
 * No background monitoring, no cookies sent, no other pages touched.
 */

const DEFAULT_APP = "http://localhost:3000";

interface Settings {
  appUrl: string;
  token: string | null;
}
interface Outcome {
  status: "saved" | "duplicate";
  captureRowId: string;
  provenanceCategory: ProvenanceCategory;
  product: { id: string; title: string; isDemo: boolean; created: boolean } | null;
  refreshed: boolean;
  watchlisted: boolean;
  opportunity: { score: number | null; classification: string; confidence: string; headline: string } | null;
  /** The product's ONE decision (the same word every Arbitra screen shows). */
  decision?: { code: string; label: string; strength: string } | null;
  market?: { rows: number; matched: number; possible: number } | null;
  missing: string[];
  warnings: string[];
  links: { product: string | null; compare: string; history: string };
}

const state: {
  settings: Settings;
  tabId: number | null;
  tabUrl: string | null;
  draft: CaptureDraft | null;
  edits: Record<string, EditValue>;
  includeExcerpts: boolean;
  createProduct: boolean;
  /** Your products (from the session check) and the one a results / listing page is compared with. */
  products: Array<{ id: string; title: string; query?: string }>;
  productId: string | null;
  guided: GuidedMarketContext | null;
  connection: "connected" | "offline" | "unauthenticated";
  outcome: Outcome | null;
  busy: boolean;
  message: { kind: "error" | "info"; text: string } | null;
} = { settings: { appUrl: DEFAULT_APP, token: null }, tabId: null, tabUrl: null, draft: null, edits: {}, includeExcerpts: false, createProduct: true, products: [], productId: null, guided: null, connection: "offline", outcome: null, busy: false, message: null };

const root = () => document.getElementById("app") as HTMLElement;

type Child = Node | string | null | undefined | false;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | boolean | ((e: Event) => void)> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === "function") n.addEventListener(k.replace(/^on/, ""), v as EventListener);
    else if (v === true) n.setAttribute(k, "");
    else if (v !== false) n.setAttribute(k, v);
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) n.append(typeof c === "string" ? document.createTextNode(c) : c);
  return n;
}

const ORIGIN_LABEL: Record<FieldOrigin, string> = { observed: "OBSERVED", inferred: "INFERRED", user_supplied: "YOU" };

const GROUPS: Record<string, string[]> = {
  product: ["product.title", "product.price", "product.currency", "product.previousPrice", "product.availability", "product.deliveryEstimate", "product.shippingCost", "product.seller", "product.starRating", "product.reviewCount", "product.asin", "product.sku", "product.brand", "product.model", "product.mpn", "product.gtin", "product.colour", "product.size", "product.material", "product.category", "product.variation", "supplier.name"],
  listing: ["listing.title", "listing.price", "listing.postage", "listing.currency", "listing.condition", "listing.seller", "listing.sellerFeedbackPct", "listing.listingId", "listing.soldIndicator"],
  trend: ["trend.query", "trend.region", "trend.period"],
  results: ["results.query", "results.totalResults"],
};
const EXTRA_LABELS: Record<string, string> = { "product.sku": "SKU / product ID", "supplier.name": "Supplier", "listing.sellerFeedbackPct": "Seller feedback %", "listing.soldIndicator": "Sold indicator (as shown)" };

function groupFor(d: CaptureDraft): string[] {
  if (d.pageType === "source_list") return [];
  if (d.pageType === "listing") return GROUPS.listing;
  if (d.pageType === "trend") return GROUPS.trend;
  if (d.pageType === "search_results") return GROUPS.results;
  return GROUPS.product;
}

function current(): CaptureDraft | null {
  return state.draft ? applyEdits(state.draft, state.edits) : null;
}

function valueOf(d: CaptureDraft, path: string): string {
  const [s, f] = path.split(".");
  const v = (d as unknown as Record<string, Record<string, unknown> | null>)[s]?.[f];
  return v === null || v === undefined ? "" : String(v);
}

// ---------------------------------------------------------------------------
// Storage, network
// ---------------------------------------------------------------------------

async function loadSettings(): Promise<Settings> {
  const s = await chrome.storage.local.get(["appUrl", "token"]);
  return { appUrl: typeof s.appUrl === "string" && s.appUrl ? s.appUrl : DEFAULT_APP, token: typeof s.token === "string" && s.token ? s.token : null };
}

const normQuery = (q: string) => q.toLowerCase().replace(/[^a-z0-9/]+/g, " ").trim();

class ConnectionError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

async function api<T>(path: string, init: { method?: string; body?: unknown; token?: string | null; appUrl?: string } = {}): Promise<T> {
  const base = (init.appUrl ?? state.settings.appUrl).replace(/\/+$/, "");
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method: init.method ?? "GET",
      credentials: "omit",
      signal: AbortSignal.timeout(10_000),
      headers: { ...(init.body ? { "content-type": "application/json" } : {}), authorization: `Bearer ${init.token ?? state.settings.token ?? ""}` },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new Error(`Can't reach Arbitra at ${base} — is it running?`);
  }
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } } & T;
  if (!res.ok) throw new ConnectionError(json.error?.message ?? `Arbitra answered ${res.status}`, res.status);
  return json;
}

function openInArbitra(path: string) {
  void chrome.tabs.create({ url: `${state.settings.appUrl.replace(/\/+$/, "")}${path}` });
}

// ---------------------------------------------------------------------------
// Capture
// ---------------------------------------------------------------------------

async function readPage(opts: { useSelection?: boolean; forceGeneric?: boolean } = {}) {
  state.message = null;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  state.tabId = tab?.id ?? null;
  state.tabUrl = tab?.url ?? null;
  if (tab?.url && isArbitraPage(tab.url, state.settings.appUrl)) {
    state.draft = null;
    state.message = { kind: "info", text: state.connection === "connected" ? "Open an Amazon or eBay page to capture it." : "Arbitra is offline. Start the app, then test the connection in Settings." };
    return render();
  }
  if (state.guided && !state.products.some((p) => p.id === state.guided?.productId)) {
    state.draft = null;
    state.message = { kind: "error", text: state.connection === "offline" ? "Reconnect to Arbitra to verify this product before capturing." : "This research link is not available in your connected account. Open GET EBAY MARKET DATA from your product in Arbitra." };
    return render();
  }
  if (!tab?.id || !tab.url || !/^https?:/i.test(tab.url)) {
    state.draft = null;
    state.message = { kind: "info", text: "Open a product, listing, supplier or Google Trends page, then click the Arbitra button." };
    return render();
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["build/capture.js"] });
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (o: { includeReviewExcerpts: boolean; useSelection: boolean; forceGeneric: boolean }) => (window as unknown as { __arbitraCapture?: (x: typeof o) => unknown }).__arbitraCapture?.(o) ?? null,
      args: [{ includeReviewExcerpts: state.includeExcerpts, useSelection: Boolean(opts.useSelection), forceGeneric: Boolean(opts.forceGeneric) }],
    });
    const out = (res?.result ?? null) as ExtractResult | null;
    if (!out) throw new Error("The page didn't answer — reload it and try again.");
    if (!out.ok) {
      state.draft = null;
      state.message = { kind: out.blocked ? "info" : "error", text: out.reason };
    } else {
      state.draft = out.draft;
      state.edits = {};
      state.outcome = null;
      // a results page whose search is the one Arbitra generated for a product links to it automatically
      // (never one seller's page: that is Seller Intelligence evidence, not a product's market)
      const q = out.draft.results?.query && !sellerScopeOf(state.tabUrl).scoped ? normQuery(out.draft.results.query) : null;
      if (!state.productId && q) {
        const hits = state.products.filter((p) => p.query && normQuery(p.query) === q);
        if (hits.length === 1) {
          state.productId = hits[0].id;
          // after eBay's sign-in redirect the guided link's fragment is gone — keep guiding from the filters
          if (!state.guided && state.tabUrl) state.guided = inferGuidedMarketContext(state.tabUrl, hits[0].id);
        }
      }
    }
  } catch (err) {
    state.draft = null;
    state.message = { kind: "error", text: err instanceof Error ? err.message : "This page can't be read (browser pages and the Chrome Web Store are off limits)." };
  }
  render();
}

async function send(opts: { addToWatchlist?: boolean } = {}): Promise<Outcome | null> {
  const d = current();
  if (!d || state.busy) return null;
  state.busy = true;
  state.message = null;
  render();
  try {
    const payload = buildPayload(d, { createProduct: state.createProduct, addToWatchlist: opts.addToWatchlist, productId: state.productId });
    const out = await api<Outcome>("/api/companion/capture", { method: "POST", body: payload });
    state.outcome = out;
    return out;
  } catch (err) {
    if (err instanceof ConnectionError && err.status === 401) state.connection = "unauthenticated";
    state.message = { kind: "error", text: err instanceof Error ? err.message : "Couldn't save the capture." };
    return null;
  } finally {
    state.busy = false;
    render();
  }
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

function header(): HTMLElement {
  const d = state.draft;
  return el(
    "header",
    {},
    el("div", { class: "brand" }, el("span", { class: "logo" }, "A"), el("strong", {}, state.tabUrl && isArbitraPage(state.tabUrl, state.settings.appUrl) && state.connection === "connected" ? "CONNECTED TO ARBITRA" : "CAPTURE TO ARBITRA")),
    el("button", { class: "icon", title: "Connection settings", "aria-label": "Settings", "data-testid": "open-settings", onclick: () => renderSetup() }, "⚙"),
    d ? el("p", { class: "sub" }, `${d.adapter.label} · ${d.source.domain}`) : null,
  );
}

function fieldRow(d: CaptureDraft, path: string): HTMLElement {
  const label = EXTRA_LABELS[path] ?? FIELD_LABELS[path] ?? path.split(".")[1];
  const origin = d.fieldOrigins[path] as FieldOrigin | undefined;
  const value = valueOf(d, path);
  const input =
    path === "product.availability"
      ? el(
          "select",
          { "data-path": path, onchange: (e) => edit(path, (e.target as HTMLSelectElement).value || null) },
          ...["", "in_stock", "low_stock", "out_of_stock", "unknown"].map((o) => {
            const opt = el("option", { value: o }, o ? o.replace(/_/g, " ") : "— not shown —");
            if (o === value) opt.selected = true;
            return opt;
          }),
        )
      : el("input", { "data-path": path, value, placeholder: "not shown on page", onchange: (e) => edit(path, (e.target as HTMLInputElement).value) });
  return el(
    "label",
    { class: `row${value ? "" : " missing"}` },
    el("span", { class: "k" }, label),
    input,
    el("span", { class: `chip ${origin ?? "none"}`, title: origin === "inferred" ? "Derived by the adapter from what the page shows" : origin === "user_supplied" ? "Entered or edited by you" : origin ? "Seen on the page" : "Not on the page" }, origin ? ORIGIN_LABEL[origin] : "MISSING"),
  );
}

function edit(path: string, raw: EditValue) {
  state.edits[path] = raw;
  state.outcome = null;
  render();
}

function renderCapture(): HTMLElement[] {
  const d = current();
  if (!d) return [];
  const payload = buildPayload(d);
  const missing = payload.unavailable ?? [];
  const parts: HTMLElement[] = [];
  if (state.guided) parts.push(el("p", { class: "msg info", "data-testid": "guided-step" }, `${state.guided.step === "sold" ? "1 of 2 · SOLD MARKET" : "2 of 2 · ACTIVE MARKET"} · ${state.products.find((p) => p.id === state.productId)?.title ?? "Your product"}`));
  parts.push(el("section", { class: "fields", "data-testid": "fields" }, ...groupFor(d).map((p) => fieldRow(d, p))));
  if (d.pageType === "trend") {
    parts.push(
      el(
        "label",
        { class: "block" },
        el("span", { class: "k" }, "Trend values (paste “date,value” lines from the Google Trends CSV)"),
        el("textarea", {
          rows: "3",
          "data-testid": "trend-values",
          onchange: (e) => {
            const values = parseTrendValues((e.target as HTMLTextAreaElement).value);
            if (state.draft) {
              state.draft = { ...state.draft, trend: { ...(state.draft.trend ?? {}), values }, fieldOrigins: { ...state.draft.fieldOrigins, "trend.values": "user_supplied" } };
              render();
            }
          },
        }),
      ),
    );
  }
  if (d.reviews && (d.reviews.averageRating != null || d.reviews.reviewCount != null)) {
    const dist = d.reviews.distribution ? Object.entries(d.reviews.distribution).sort((a, b) => Number(b[0]) - Number(a[0])).map(([k, v]) => `${k}★ ${v}%`).join(" · ") : null;
    parts.push(el("p", { class: "note" }, `Reviews: ${d.reviews.averageRating ?? "—"}★ from ${d.reviews.reviewCount?.toLocaleString("en-GB") ?? "—"} ratings${dist ? ` (${dist})` : ""}${d.reviews.excerpts?.length ? ` · ${d.reviews.excerpts.length} excerpt(s)` : ""}`));
  }
  if (d.pageType === "search_results" && d.results) {
    const items = d.results.items;
    const dated = items.filter((i) => i.endedAt).length;
    const sponsored = items.filter((i) => i.promoted).length;
    parts.push(el("p", { class: "note", "data-testid": "results-summary" }, `${d.results.kind === "sold" ? "SOLD results" : d.results.kind === "completed" ? "COMPLETED results" : "Active listings"} · ${items.length} row${items.length === 1 ? "" : "s"}${d.results.kind !== "search" ? ` (${dated} with a sold/ended date)` : ""}${sponsored ? ` · ${sponsored} sponsored` : ""}. Arbitra matches each row to your product — similar items never count as its sales.`));
  }
  if (d.pageType === "source_list" && d.sourceList) {
    const items = d.sourceList.items;
    const priced = items.filter((i) => i.price !== null).length;
    const sponsored = items.filter((i) => i.sponsored).length;
    parts.push(el("p", { class: "note", "data-testid": "list-summary" }, `${d.sourceList.listName ?? d.sourceList.store ?? "Supplier list"} · ${items.length} product${items.length === 1 ? "" : "s"} (${priced} with a price)${sponsored ? ` · ${sponsored} sponsored` : ""}. They go to your Opportunity Radar, where Arbitra matches them to eBay demand it has seen — the supplier's ranking is never counted as eBay sales.`));
  }
  if (d.pageType === "search_results" || d.pageType === "listing") {
    parts.push(
      el(
        "label",
        { class: "block" },
        el("span", { class: "k" }, "Compare with your product"),
        el(
          "select",
          { "data-testid": "link-product", onchange: (e) => { state.productId = (e.target as HTMLSelectElement).value || null; state.guided = null; state.outcome = null; render(); } },
          ...[{ id: "", title: "Match automatically (by the search term)" }, ...state.products].map((p) => {
            const opt = el("option", { value: p.id }, p.title);
            if ((state.productId ?? "") === p.id) opt.selected = true;
            return opt;
          }),
        ),
      ),
    );
  }
  if (d.notes) parts.push(el("p", { class: "note", "data-testid": "adapter-note" }, d.notes));
  if (d.product?.salesIndicator) parts.push(el("p", { class: "note" }, `Visible indicator: “${d.product.salesIndicator}” — saved as text, never treated as sales.`));
  if (d.pageType !== "source_list") parts.push(
    el(
      "div",
      { class: "opts" },
      el("label", {}, el("input", { type: "checkbox", checked: state.includeExcerpts, onchange: (e) => { state.includeExcerpts = (e.target as HTMLInputElement).checked; void readPage(); } }), " Include visible review excerpts (no reviewer names)"),
      el("label", {}, el("input", { type: "checkbox", checked: state.createProduct, onchange: (e) => { state.createProduct = (e.target as HTMLInputElement).checked; } }), " Create the product in Arbitra if it's new"),
      d.adapter.id !== "generic" ? el("button", { class: "link", onclick: () => void readPage({ forceGeneric: true }) }, "Use generic capture instead") : el("button", { class: "link", onclick: () => void readPage({ useSelection: true }) }, "Use the text I selected on the page"),
    ),
  );
  parts.push(
    missing.length
      ? el("p", { class: "missing-list", "data-testid": "missing" }, `Missing (${missing.length}): ${missing.map((m) => EXTRA_LABELS[m] ?? FIELD_LABELS[m] ?? m).join(", ")} — fill in what you know; nothing is guessed.`)
      : el("p", { class: "missing-list ok" }, "All core fields found."),
  );
  return parts;
}

function renderOutcome(o: Outcome): HTMLElement {
  return el(
    "section",
    { class: "outcome", "data-testid": "outcome" },
    el("p", { class: "ok" }, o.status === "saved" ? "Saved to Arbitra" : "Already captured — saved in your history"),
    o.product ? el("p", {}, `${o.product.created ? "New product: " : "Product: "}${o.product.title}${o.product.isDemo ? " (demo — not combined)" : ""}`) : el("p", {}, "Not linked to a product."),
    o.market ? el("p", { class: "note" }, `${o.market.rows} row${o.market.rows === 1 ? "" : "s"} saved to market history · ${o.market.matched} matched this product${o.market.possible ? ` · ${o.market.possible} only similar (not counted)` : ""}`) : null,
    el("p", { class: "tags" }, el("span", { class: "chip observed" }, PROVENANCE_CATEGORY_LABELS[o.provenanceCategory]), o.refreshed ? el("span", { class: "chip ok" }, "INTELLIGENCE UPDATED") : null, o.watchlisted ? el("span", { class: "chip ok" }, "ON WATCHLIST") : null),
    o.decision
      ? el("p", { "data-testid": "outcome-decision" }, `Arbitra's decision: ${o.decision.label} · ${o.decision.strength.toLowerCase()}`)
      : o.opportunity
      ? o.opportunity.score === null
        ? el("p", { class: "note" }, "More matched sold and active evidence is needed before Arbitra can score this product.")
        : el("p", {}, `Opportunity ${o.opportunity.score}/100 · open Arbitra for the decision`)
      : null,
    ...o.warnings.map((w) => el("p", { class: "warn" }, w)),
  );
}

function actions(): HTMLElement {
  if (state.guided) {
    const saved = state.outcome;
    const nextActive = state.tabUrl && state.productId ? guidedActiveSearchUrl(state.tabUrl, state.productId) : null;
    return el("footer", {},
      saved && state.guided.step === "sold" && nextActive
        ? el("button", { class: "primary", "data-testid": "next-active", onclick: () => void chrome.tabs.create({ url: nextActive }) }, "OPEN ACTIVE SEARCH")
        : saved && saved.links.product
          ? el("button", { class: "primary", "data-testid": "return-product", onclick: () => openInArbitra(saved.links.product!) }, "RETURN TO ARBITRA")
          : el("button", { class: "primary", disabled: state.busy || !state.draft, "data-testid": "save", onclick: () => void send() }, state.busy ? "Saving…" : `SAVE ${state.guided.step === "sold" ? "SOLD" : "ACTIVE"} MARKET`),
      saved?.links.product && state.guided.step === "sold" ? el("button", { "data-testid": "return-product", onclick: () => openInArbitra(saved.links.product!) }, "RETURN TO PRODUCT") : null,
      el("button", { class: "ghost", onclick: () => window.close() }, "CLOSE"));
  }
  const disabled = state.busy || !state.draft;
  if (state.draft?.pageType === "source_list") {
    const n = state.draft.sourceList?.items.filter((i) => i.price !== null).length ?? 0;
    return el(
      "footer",
      {},
      state.outcome
        ? el("button", { class: "primary", "data-testid": "open-radar", onclick: () => openInArbitra("/discover") }, "OPEN OPPORTUNITY RADAR")
        : el("button", { class: "primary", disabled: disabled || n === 0, "data-testid": "save", onclick: () => void send() }, state.busy ? "Saving…" : `SAVE ${n} PRODUCT${n === 1 ? "" : "S"} TO RADAR`),
      el("button", { class: "ghost", "data-testid": "cancel", onclick: () => window.close() }, state.outcome ? "CLOSE" : "CANCEL"),
    );
  }
  return el(
    "footer",
    {},
    el("button", { class: "primary", disabled, "data-testid": "save", onclick: () => void send() }, state.busy ? "Saving…" : "SAVE OBSERVATION"),
    el("button", { disabled, "data-testid": "analyse", onclick: async () => { const o = state.outcome ?? (await send()); if (o) openInArbitra(o.links.product ?? o.links.history); } }, "ANALYSE IN ARBITRA"),
    el("button", { disabled, "data-testid": "watch", onclick: () => void send({ addToWatchlist: true }) }, "ADD TO WATCHLIST"),
    el("button", { disabled, "data-testid": "compare", onclick: async () => { const o = state.outcome ?? (await send()); if (o) openInArbitra(o.links.compare); } }, "COMPARE"),
    el("button", { class: "ghost", "data-testid": "cancel", onclick: () => window.close() }, "CANCEL"),
  );
}

function render() {
  const r = root();
  r.replaceChildren();
  if (!state.settings.token || state.connection === "unauthenticated") return renderSetup(state.message?.text);
  r.append(header());
  if (state.message) r.append(el("p", { class: `msg ${state.message.kind}`, role: "status", "data-testid": "message" }, state.message.text));
  r.append(...renderCapture());
  if (state.outcome) r.append(renderOutcome(state.outcome));
  if (state.draft) r.append(actions());
}

function renderSetup(reason?: string) {
  const r = root();
  r.replaceChildren();
  const url = el("input", { id: "app-url", value: state.settings.appUrl, placeholder: DEFAULT_APP });
  const token = el("input", { id: "token", type: "password", value: state.settings.token ?? "", placeholder: "arbc_…", autocomplete: "off" });
  const status = el("p", { class: "msg info", "data-testid": "setup-status" }, reason ?? "Connect once, then capture from public product or eBay search pages. Open Arbitra setup to create a capture token and paste it below.");
  const appUrl = () => (url.value.trim() || DEFAULT_APP).replace(/\/+$/, "");
  r.append(
    el("header", {}, el("div", { class: "brand" }, el("span", { class: "logo" }, "A"), el("strong", {}, "CONNECT TO ARBITRA"))),
    el("button", { class: "primary", "data-testid": "open-setup", onclick: () => void chrome.tabs.create({ url: `${appUrl()}/companion` }) }, "OPEN ARBITRA SETUP"),
    el("label", { class: "block" }, el("span", { class: "k" }, "Arbitra address"), url),
    el("label", { class: "block" }, el("span", { class: "k" }, "Capture token"), token),
    status,
    el(
      "footer",
      {},
      el("button", {
        class: "primary",
        "data-testid": "connect",
        onclick: async () => {
          const base = appUrl();
          try {
            const target = new URL(base);
            if (!["http:", "https:"].includes(target.protocol) || target.username || target.password || target.search || target.hash || target.pathname !== "/") throw new Error("Enter only your Arbitra app address, such as http://localhost:3000.");
            const origin = target.origin;
            if (!/^http:\/\/(localhost|127\.0\.0\.1):3000$/.test(origin) && !(await chrome.permissions.contains({ origins: [`${origin}/*`] }))) {
              if (!(await chrome.permissions.request({ origins: [`${origin}/*`] }))) throw new Error("Permission to contact that Arbitra address was declined.");
            }
            const s = await api<{ account: string }>("/api/companion/session", { appUrl: base, token: token.value.trim() });
            await chrome.storage.local.set({ appUrl: base, token: token.value.trim() });
            state.settings = { appUrl: base, token: token.value.trim() };
            status.textContent = `Connected as ${s.account}.`;
            await main();
          } catch (err) {
            status.className = "msg error";
            status.textContent = err instanceof Error ? err.message : "Couldn't connect.";
          }
        },
      }, "TEST & SAVE"),

      state.settings.token ? el("button", { class: "ghost", onclick: async () => { await chrome.storage.local.remove(["token"]); state.settings.token = null; renderSetup(); } }, "DISCONNECT") : null,
      state.settings.token ? el("button", { class: "ghost", onclick: () => render() }, "BACK") : null,
    ),
  );
}

async function main() {
  state.settings = await loadSettings();
  if (!state.settings.token) return renderSetup();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  state.guided = tab?.url ? parseGuidedMarketContext(tab.url) : null;
  try {
    const requested = state.guided ? `?productId=${encodeURIComponent(state.guided.productId)}` : "";
    const s = await api<{ products?: Array<{ id: string; title: string; query?: string }> }>(`/api/companion/session${requested}`);
    state.connection = "connected";
    state.products = Array.isArray(s.products) ? s.products.slice(0, 51) : [];
    state.productId = state.guided && state.products.some((p) => p.id === state.guided?.productId) ? state.guided.productId : null;
  } catch (err) {
    state.products = [];
    state.productId = null;
    if (err instanceof ConnectionError && err.status === 401) {
      state.connection = "unauthenticated";
      return renderSetup("Your connection has expired or was revoked. Open Arbitra setup to create a new capture token.");
    }
    state.connection = "offline";
  }
  await readPage();
}

void main();
