// Milestone A browser check: Supabase Auth + Postgres persistence + per-user isolation.
// Run against a server configured with AUTH_MODE=supabase and DATABASE_URL (Supabase), in three phases:
//   PHASE=setup      user A signs in, analyses a product, saves it to the watchlist, changes a setting, reloads
//   (restart the server here)
//   PHASE=verify     reuses A's browser session: still signed in? product, watchlist, setting and history still there?
//   PHASE=isolation  user B signs in and tries to reach A's data through pages and API routes
// Env: BASE_URL, USER_A_EMAIL, USER_A_PASSWORD, USER_B_EMAIL, USER_B_PASSWORD, STATE_DIR (default ./.e2e/supabase),
//      PLAYWRIGHT_MODULE / CHROMIUM_PATH as in ui-flow.mjs. Passwords are never printed.
import fs from "node:fs";
import path from "node:path";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PHASE = process.env.PHASE ?? "setup";
const STATE_DIR = path.resolve(process.env.STATE_DIR ?? ".e2e/supabase");
fs.mkdirSync(STATE_DIR, { recursive: true });
const STATE_FILE = path.join(STATE_DIR, "state.json");
const A_SESSION = path.join(STATE_DIR, "user-a-session.json");
const need = (k) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is required`);
  return v;
};

const results = [];
const problems = [];
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
let page;
let currentStep = "setup";

function watch(p) {
  p.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    if (/^Failed to load resource: the server responded with a status of 4\d\d/.test(t)) return; // expected 401/404s in isolation checks
    problems.push(`[${currentStep}] console: ${t.slice(0, 300)}`);
  });
  p.on("pageerror", (e) => problems.push(`[${currentStep}] pageerror: ${e.message.slice(0, 300)}`));
  p.on("response", (r) => {
    if (r.url().startsWith(BASE) && r.status() >= 500) problems.push(`[${currentStep}] HTTP ${r.status()} ${r.url().replace(BASE, "")}`);
  });
}

async function step(name, fn) {
  currentStep = name;
  const t = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name} (${Date.now() - t}ms)`);
  } catch (err) {
    results.push({ name, ok: false, error: String(err?.message ?? err).split("\n")[0] });
    console.log(`  ✗ ${name}: ${String(err?.message ?? err).split("\n")[0]}`);
    await page?.screenshot({ path: path.join(STATE_DIR, `FAIL-${PHASE}-${name.replace(/[^a-z0-9]+/gi, "-").slice(0, 50)}.png`), fullPage: true }).catch(() => {});
  }
}

async function signIn(email, password) {
  await page.goto(`${BASE}/login`);
  await page.fill("#email", email);
  await page.fill("#password", password);
  await page.locator("form button[type=submit]").click();
  await page.waitForURL("**/dashboard", { timeout: 30000 });
}

/** fetch() from inside the signed-in page, so the browser's own cookies are used. */
const apiStatus = (url, init) =>
  page.evaluate(async ([u, i]) => (await fetch(u, i)).status, [url, init ?? {}]);

/** JSON request from inside the signed-in page → { status, json }. */
const apiJson = (url, method = "GET", body, headers = {}) =>
  page.evaluate(
    async ([u, m, b, h]) => {
      const r = await fetch(u, { method: m, headers: { ...(b ? { "content-type": "application/json" } : {}), ...h }, body: b ? JSON.stringify(b) : undefined });
      return { status: r.status, json: await r.json().catch(() => null) };
    },
    [url, method, body ?? null, headers],
  );
const manualCapture = (title, extra = {}) => ({
  contractVersion: 1,
  userInitiated: true,
  captureId: crypto.randomUUID(),
  capturedAt: new Date().toISOString(),
  captureMethod: "manual_entry",
  adapter: { id: "manual", version: 1 },
  pageType: "generic",
  source: { url: `https://smallshop.example.com/item/e2e-${Date.now()}`, domain: "smallshop.example.com" },
  product: { title, price: 9.5, currency: "GBP", seller: "Small Shop", reviewCount: 18, starRating: 4.8 },
  fieldOrigins: {},
  confidence: 0.6,
  ...extra,
});
const capture = (kind, fields, extra = {}) => ({ contractVersion: 1, userInitiated: true, kind, sourceType: "manual", fields, ...extra });

console.log(`Supabase persistence e2e — phase ${PHASE} against ${BASE}`);

if (PHASE === "setup") {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => { try { localStorage.setItem("arbitra.advanced", "open"); } catch {} });
  page = await context.newPage();
  watch(page);
  const state = {};

  await step("health reports postgres", async () => {
    const r = await page.request.get(`${BASE}/api/health`);
    const j = await r.json();
    if (j.database !== "postgres") throw new Error(`database is ${j.database}`);
  });

  await step("protected page redirects to login", async () => {
    await page.goto(`${BASE}/watchlist`);
    await page.waitForURL("**/login**");
  });

  await step("user A signs in (Supabase Auth)", async () => {
    await signIn(need("USER_A_EMAIL"), need("USER_A_PASSWORD"));
    const cookies = await context.cookies();
    if (!cookies.some((c) => /^sb-.*-auth-token/.test(c.name))) throw new Error("no Supabase auth cookie set");
  });

  await step("analyse and save a product", async () => {
    await page.goto(`${BASE}/analyse`);
    const chip = page.getByRole("button", { name: "Atomic wall clock" });
    if (await chip.count()) await chip.click();
    else await page.fill("#amazon-url", "https://www.amazon.co.uk/dp/B0DEMO0001");
    await page.locator("main form button[type=submit]").first().click();
    await page.waitForURL(/\/products\/[^/?]+/, { timeout: 90000 });
    state.productUrl = page.url().split("?")[0];
    state.productId = state.productUrl.split("/").pop();
    state.productTitle = (await page.locator("main h2, main h1, main [class*='font-semibold']").first().innerText()).slice(0, 40);
    await page.getByText("Competitor listings", { exact: true }).first().waitFor({ timeout: 30000 });
  });

  await step("add to watchlist", async () => {
    // idempotent: test user A may already watch this demo product from an earlier run
    const watching = page.getByRole("button", { name: "Watching" });
    if (!(await watching.isVisible())) await page.getByRole("button", { name: "Save product" }).click();
    await watching.waitFor({ timeout: 20000 });
  });

  await step("change a user setting (min profit → 4.5)", async () => {
    await page.goto(`${BASE}/settings`);
    await page.fill("#minProfit", "4.5");
    await page.getByRole("button", { name: "Save settings" }).click();
    await page.getByText(/^Settings saved/).waitFor({ timeout: 20000 });
  });

  await step("reload: setting, watchlist and history persist", async () => {
    await page.reload();
    if (Number(await page.inputValue("#minProfit")) !== 4.5) throw new Error("setting not persisted after reload");
    await page.goto(`${BASE}/watchlist`);
    await page.locator(`main a[href="/products/${state.productId}"]`).first().waitFor({ timeout: 20000 });
    await page.goto(`${BASE}/history`);
    await page.locator(`main a[href^="/products/${state.productId}?analysis="]`).first().waitFor({ timeout: 20000 });
    state.analysisHref = await page.locator(`main a[href^="/products/${state.productId}?analysis="]`).first().getAttribute("href");
  });

  await step("commerce intelligence is recorded in Supabase (observations, pulse, sellers)", async () => {
    await page.goto(state.productUrl);
    await page.getByText("Commerce intelligence").first().waitFor({ timeout: 30000 });
    await page.getByText("Signals & observation history").first().waitFor({ timeout: 10000 });
    await page.goto(`${BASE}/pulse`);
    await page.locator("#pulse-high_opportunity").waitFor({ timeout: 20000 });
    await page.goto(`${BASE}/sellers`);
    const link = page.locator("#known-sellers a[href^='/sellers/']").first();
    await link.waitFor({ timeout: 20000 });
    state.sellerHref = await link.getAttribute("href");
    await link.click();
    await page.getByText("SELLER DOSSIER").first().waitFor({ timeout: 20000 });
  });

  await step("real data ingestion persists in Supabase (capture → product → research → refresh)", async () => {
    const title = `E2E Supabase Pet Fountain ${Date.now() % 100000}`;
    const sup = await apiJson("/api/ingest/capture", "POST", capture("supplier_products", { supplier: "Amazon UK", title, price: "12.50", stock: "In stock" }, { createProduct: true }));
    if (sup.status !== 200 || !sup.json?.createdProducts?.length) throw new Error(`supplier capture HTTP ${sup.status}: ${JSON.stringify(sup.json).slice(0, 200)}`);
    state.captureProductId = sup.json.createdProducts[0].id;
    state.captureImportId = sup.json.importId;
    const res = await apiJson("/api/ingest/capture", "POST", capture("product_research", { query: "pet water fountain", avgSoldPrice: "27.99", sellThrough: "62", totalSold: "540", sellerCount: "38", period: "Last 90 days" }, { productId: state.captureProductId }));
    if (res.status !== 200) throw new Error(`research capture HTTP ${res.status}`);
    if (!res.json.affectedProducts.some((p) => p.id === state.captureProductId && p.refreshed)) throw new Error("product not refreshed after research import");
    await page.goto(`${BASE}/products/${state.captureProductId}`);
    const ev = await page.locator('[data-testid="imported-evidence"]').innerText({ timeout: 30000 });
    if (!/Combined into the scores/.test(ev)) throw new Error("imported evidence not combined");
    await page.goto(`${BASE}/data?tab=history`);
    await page.locator('[data-testid="import-history"] tbody tr').first().waitFor({ timeout: 20000 });
  });

  await step("browser companion persists in Supabase (token → capture → product → history)", async () => {
    const t = await apiJson("/api/companion/tokens", "POST", { name: "E2E Supabase" });
    if (t.status !== 200 || !/^arbc_/.test(t.json?.token ?? "")) throw new Error(`token HTTP ${t.status}`);
    state.companionToken = t.json.token;
    state.companionTokenId = t.json.info.id;
    const c = await apiJson("/api/companion/capture", "POST", manualCapture(`E2E Companion Bowl ${Date.now() % 100000}`), { authorization: `Bearer ${state.companionToken}` });
    if (c.status !== 200 || c.json.status !== "saved" || !c.json.product?.id) throw new Error(`capture HTTP ${c.status}: ${JSON.stringify(c.json).slice(0, 200)}`);
    state.companionCaptureRowId = c.json.captureRowId;
    state.companionProductId = c.json.product.id;
    if (c.json.provenanceCategory !== "USER_SUPPLIED") throw new Error("manual capture not USER_SUPPLIED");
    await page.goto(`${BASE}/companion/captures/${state.companionCaptureRowId}`);
    await page.locator('[data-testid="capture-detail"]').waitFor({ timeout: 20000 });
  });

  await step("AI analyst: grounded answer + conversation persist in Supabase", async () => {
    if (!state.captureProductId) throw new Error("setup did not record a capture product");
    const r = await apiJson("/api/analyst/ask", "POST", { question: "Should I sell this product?", productIds: [state.captureProductId] });
    if (r.status !== 200) throw new Error(`ask → ${r.status}`);
    const a = r.json.answer;
    if (a.products[0]?.productId !== state.captureProductId) throw new Error("analyst answered about the wrong product");
    if (!a.verdict || !a.evidence.some((e) => e.provenance === "IMPORTED" && e.kind === "research")) throw new Error("answer missing verdict or IMPORTED research evidence");
    if (!a.evidence.every((e) => (e.value === null) === (e.provenance === "UNAVAILABLE"))) throw new Error("evidence provenance inconsistent");
    state.analystConversationId = r.json.conversationId;
    state.analystVerdict = a.verdict.code;
    const f = await apiJson("/api/analyst/ask", "POST", { question: "What evidence would change your mind?", conversationId: state.analystConversationId });
    if (f.status !== 200 || f.json.answer.products[0]?.productId !== state.captureProductId) throw new Error("follow-up lost the conversation context");
    await page.goto(`${BASE}/analyst?c=${state.analystConversationId}`);
    await page.locator("[data-testid=analyst-turn]").nth(1).waitFor({ timeout: 20000 });
  });

  await step("multi-agent run: agents, audit and verdict persist in Supabase", async () => {
    if (!state.captureProductId) throw new Error("setup did not record a capture product");
    const r = await apiJson("/api/agents/runs", "POST", { objective: "Should I sell this product?", productIds: [state.captureProductId], conversationId: state.analystConversationId ?? null });
    if (r.status !== 200 || !r.json.runId) throw new Error(`run → ${r.status}`);
    const res = r.json.result;
    const roles = res.results.map((x) => x.role);
    for (const role of ["PRODUCT_HUNTER", "MARKET_ANALYST", "PROFIT_ANALYST", "RISK_ANALYST", "EVIDENCE_AUDITOR"]) if (!roles.includes(role)) throw new Error(`${role} did not run`);
    if (res.core.subject?.id !== state.captureProductId) throw new Error("run judged the wrong product");
    if (!res.audit || res.results.length + res.skipped.length !== 12) throw new Error("audit missing or agents unaccounted for");
    state.agentRunId = r.json.runId;
    state.agentRunVerdict = res.core.verdict;
    state.agentRunAgents = res.results.length;
    await page.goto(`${BASE}/agents?run=${state.agentRunId}`);
    await page.locator("[data-testid=agent-run]").waitFor({ timeout: 20000 });
  });

  await context.storageState({ path: A_SESSION });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  await context.close();
}

if (PHASE === "verify") {
  const state = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: A_SESSION });
  await context.addInitScript(() => { try { localStorage.setItem("arbitra.advanced", "open"); } catch {} });
  page = await context.newPage();
  watch(page);

  await step("session survives restart (no sign-in needed)", async () => {
    await page.goto(`${BASE}/dashboard`);
    if (page.url().includes("/login")) throw new Error("redirected to login — session not persisted");
    await page.locator("main h1").first().waitFor({ timeout: 20000 });
  });

  await step("saved product still opens", async () => {
    await page.goto(state.productUrl);
    await page.getByText("Competitor listings", { exact: true }).first().waitFor({ timeout: 30000 });
    await page.getByRole("button", { name: "Watching" }).waitFor({ timeout: 20000 });
  });

  await step("saved analysis still opens from history", async () => {
    await page.goto(`${BASE}${state.analysisHref}`);
    await page.getByText("Competitor listings", { exact: true }).first().waitFor({ timeout: 30000 });
  });

  await step("watchlist entry still there", async () => {
    await page.goto(`${BASE}/watchlist`);
    await page.locator(`main a[href="/products/${state.productId}"]`).first().waitFor({ timeout: 20000 });
  });

  await step("setting still 4.5", async () => {
    await page.goto(`${BASE}/settings`);
    if (Number(await page.inputValue("#minProfit")) !== 4.5) throw new Error(`minProfit = ${await page.inputValue("#minProfit")}`);
  });

  await step("imports and imported evidence still there after restart", async () => {
    if (!state.captureProductId) throw new Error("setup did not record a capture product");
    const list = await apiJson("/api/imports");
    if (list.status !== 200 || !list.json.imports.some((i) => i.importId === state.captureImportId)) throw new Error("capture import missing from history");
    await page.goto(`${BASE}/products/${state.captureProductId}`);
    const ev = await page.locator('[data-testid="imported-evidence"]').innerText({ timeout: 30000 });
    if (!/EBAY PRODUCT RESEARCH/.test(ev)) throw new Error("research evidence missing after restart");
  });

  await step("companion captures and token survive restart; token can be revoked", async () => {
    if (!state.companionCaptureRowId) throw new Error("setup did not record a capture");
    const list = await apiJson("/api/companion/captures");
    if (list.status !== 200 || !list.json.captures.some((x) => x.id === state.companionCaptureRowId)) throw new Error("capture missing from history");
    const s1 = await apiJson("/api/companion/session", "GET", null, { authorization: `Bearer ${state.companionToken}` });
    if (s1.status !== 200) throw new Error(`token after restart → ${s1.status}`);
    const rv = await apiJson(`/api/companion/tokens/${state.companionTokenId}`, "DELETE");
    if (rv.status !== 200) throw new Error(`revoke → ${rv.status}`);
    const s2 = await apiJson("/api/companion/session", "GET", null, { authorization: `Bearer ${state.companionToken}` });
    if (s2.status !== 401) throw new Error(`revoked token → ${s2.status}`);
  });

  await step("AI analyst conversation survives restart (structured turns, evidence ids, verdict)", async () => {
    if (!state.analystConversationId) throw new Error("setup did not record an analyst conversation");
    const c = await apiJson(`/api/analyst/conversations/${state.analystConversationId}`);
    if (c.status !== 200) throw new Error(`conversation → ${c.status}`);
    const msgs = c.json.messages;
    const first = msgs.find((m) => m.role === "analyst");
    if (msgs.length < 4 || !first || first.verdict !== state.analystVerdict || !first.evidenceIds.length || first.confidenceScore === null) throw new Error("stored turns incomplete");
    await page.goto(`${BASE}/analyst?c=${state.analystConversationId}`);
    await page.locator("[data-testid=analyst-turn]").nth(1).waitFor({ timeout: 20000 });
  });

  await step("multi-agent run survives restart (agent rows, verdict, conversation link)", async () => {
    if (!state.agentRunId) throw new Error("setup did not record a multi-agent run");
    const g = await apiJson(`/api/agents/runs/${state.agentRunId}`);
    if (g.status !== 200) throw new Error(`run → ${g.status}`);
    if (g.json.run.verdict !== state.agentRunVerdict || g.json.agents.length !== state.agentRunAgents) throw new Error("stored run incomplete");
    if (state.analystConversationId && g.json.run.analystConversationId !== state.analystConversationId) throw new Error("conversation link lost");
    const list = await apiJson("/api/agents/runs");
    if (!list.json.runs.some((x) => x.id === state.agentRunId)) throw new Error("run missing from list");
    await page.goto(`${BASE}/agents?run=${state.agentRunId}`);
    await page.locator("[data-testid=agent-card]").first().waitFor({ timeout: 20000 });
  });

  await step("sign out ends the session", async () => {
    await page.goto(`${BASE}/dashboard`);
    await page.getByRole("button", { name: "Account" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await page.waitForURL("**/login**", { timeout: 20000 });
    await page.goto(`${BASE}/watchlist`);
    await page.waitForURL("**/login**", { timeout: 20000 });
  });
  await context.close();
}

if (PHASE === "isolation") {
  const state = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => { try { localStorage.setItem("arbitra.advanced", "open"); } catch {} });
  page = await context.newPage();
  watch(page);
  const id = state.productId;

  await step("user B signs in", async () => {
    await signIn(need("USER_B_EMAIL"), need("USER_B_PASSWORD"));
  });

  await step("B cannot open A's product page", async () => {
    const r = await page.goto(state.productUrl);
    if (r?.status() !== 404) throw new Error(`expected 404, got ${r?.status()}`);
  });

  await step("B cannot open A's saved analysis", async () => {
    const r = await page.goto(`${BASE}${state.analysisHref}`);
    if (r?.status() !== 404) throw new Error(`expected 404, got ${r?.status()}`);
  });

  await step("B cannot read or change A's data through the API", async () => {
    const checks = [
      [`/api/products/${id}`, {}],
      [`/api/products/${id}/competitors`, {}],
      [`/api/products/${id}/sales`, {}],
      [`/api/products/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ supplierPrice: 1 }) }],
      [`/api/products/${id}/refresh`, { method: "POST" }],
    ];
    for (const [u, init] of checks) {
      const s = await apiStatus(u, init);
      if (s !== 404 && s !== 403) throw new Error(`${init.method ?? "GET"} ${u} → ${s}`);
    }
    // DELETE is scoped to the caller's own rows: it may answer 200, but must not remove A's entry
    // (checked separately in the database after this run).
    const del = await apiStatus(`/api/watchlist/${id}`, { method: "DELETE" });
    if (![200, 403, 404].includes(del)) throw new Error(`DELETE /api/watchlist/${id} → ${del}`);
    const s = await apiStatus("/api/watchlist", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ productId: id }) });
    if (s !== 404 && s !== 403) throw new Error(`POST /api/watchlist with A's product → ${s}`);
  });

  await step("malformed product ids are a clean 404, not a server error", async () => {
    const r = await page.goto(`${BASE}/products/not-a-real-id`);
    if (r?.status() !== 404) throw new Error(`page → ${r?.status()}`);
    const s = await apiStatus("/api/products/not-a-real-id");
    if (s !== 404) throw new Error(`api → ${s}`);
  });

  await step("B's lists don't include A's research", async () => {
    await page.goto(`${BASE}/watchlist`);
    await page.getByText("Your watchlist is empty").waitFor({ timeout: 20000 });
    await page.goto(`${BASE}/history`);
    if (await page.locator(`main a[href*="${id}"]`).count()) throw new Error("A's analysis visible in B's history");
    await page.goto(`${BASE}/competitors`);
    if (await page.locator(`main a[href*="${id}"]`).count()) throw new Error("A's product visible in B's competitors");
  });

  await step("B can't see A's intelligence: dossier 404, empty pulse, analyst returns nothing", async () => {
    if (state.sellerHref) {
      const r = await page.goto(`${BASE}${state.sellerHref}`);
      if (r?.status() !== 404) throw new Error(`A's seller dossier → ${r?.status()}`);
    }
    await page.goto(`${BASE}/pulse`);
    await page.getByText("No researched products yet").waitFor({ timeout: 20000 });
    const res = await page.request.post(`${BASE}/api/analyst`, { data: { tool: "findProducts", input: {} } });
    const body = await res.json();
    if (!res.ok() || body.data.matches.length !== 0) throw new Error(`analyst leaked: HTTP ${res.status()}, ${body.data?.matches?.length} matches`);
    const why = await page.request.post(`${BASE}/api/analyst`, { data: { tool: "explainScoreChange", input: { productId: id } } });
    if (why.status() !== 404) throw new Error(`explainScoreChange on A's product → ${why.status()}`);
  });

  await step("B can't see or touch A's imports and imported data", async () => {
    const list = await apiJson("/api/imports");
    if (list.status !== 200 || list.json.imports.some((i) => i.importId === state.captureImportId)) throw new Error("A's import visible to B");
    if (state.captureImportId) {
      const del = await apiJson(`/api/imports/${state.captureImportId}`, "DELETE");
      if (del.status !== 404) throw new Error(`DELETE A's import → ${del.status}`);
      const add = await apiJson(`/api/imports/${state.captureImportId}/records`, "POST", { records: [{ kind: "supplier_product" }] });
      if (add.status !== 404) throw new Error(`append to A's import → ${add.status}`);
    }
    if (state.captureProductId) {
      const r = await page.goto(`${BASE}/products/${state.captureProductId}`);
      if (r?.status() !== 404) throw new Error(`A's capture product → ${r?.status()}`);
      const cap = await apiJson("/api/ingest/capture", "POST", capture("product_research", { query: "x y", sellThrough: "10" }, { productId: state.captureProductId }));
      if (cap.status !== 404) throw new Error(`capture linked to A's product → ${cap.status}`);
    }
    const ob = await apiJson("/api/own-business");
    if (ob.status !== 200 || ob.json.ownBusiness.hasData) throw new Error("B sees own-business data");
  });

  await step("B can't see or touch A's companion captures, tokens or products", async () => {
    if (state.companionCaptureRowId) {
      const r = await page.goto(`${BASE}/companion/captures/${state.companionCaptureRowId}`);
      if (r?.status() !== 404) throw new Error(`A's capture page → ${r?.status()}`);
    }
    const list = await apiJson("/api/companion/captures");
    if (list.status !== 200 || list.json.captures.some((x) => x.id === state.companionCaptureRowId)) throw new Error("A's capture visible to B");
    if (state.companionTokenId) {
      const d = await apiJson(`/api/companion/tokens/${state.companionTokenId}`, "DELETE");
      if (d.status !== 404) throw new Error(`B revoking A's token → ${d.status}`);
    }
    if (state.companionProductId) {
      const c = await apiJson("/api/companion/capture", "POST", manualCapture("B tries A's product", { options: { productId: state.companionProductId } }));
      if (c.status !== 404) throw new Error(`B capture linked to A's product → ${c.status}`);
    }
  });

  await step("B can't see A's analyst conversations or products through the analyst", async () => {
    if (state.analystConversationId) {
      const c = await apiJson(`/api/analyst/conversations/${state.analystConversationId}`);
      if (c.status !== 404) throw new Error(`A's conversation → ${c.status}`);
      const list = await apiJson("/api/analyst/conversations");
      if (list.status !== 200 || list.json.conversations.some((x) => x.id === state.analystConversationId)) throw new Error("A's conversation listed for B");
      const cont = await apiJson("/api/analyst/ask", "POST", { question: "Why?", conversationId: state.analystConversationId });
      if (cont.status !== 404) throw new Error(`B continuing A's conversation → ${cont.status}`);
      const del = await apiJson(`/api/analyst/conversations/${state.analystConversationId}`, "DELETE");
      if (del.status !== 404) throw new Error(`B deleting A's conversation → ${del.status}`);
      const r = await page.goto(`${BASE}/analyst?c=${state.analystConversationId}`);
      if (r?.status() !== 200 || (await page.locator("[data-testid=analyst-turn]").count()) !== 0) throw new Error("A's turns rendered for B");
    }
    const pinned = await apiJson("/api/analyst/ask", "POST", { question: "Should I sell this product?", productIds: [state.captureProductId, id].filter(Boolean) });
    if (pinned.status !== 200 || pinned.json.answer.products.length || !pinned.json.plan.needs.product) throw new Error("A's product ids were accepted for B");
    const top = await apiJson("/api/analyst/ask", "POST", { question: "Find my strongest current opportunities." });
    const blob = JSON.stringify(top.json);
    for (const x of [id, state.captureProductId, state.companionProductId].filter(Boolean)) if (blob.includes(x)) throw new Error(`A's product ${x} leaked into B's analyst answer`);
  });

  await step("B can't see, open or delete A's multi-agent runs", async () => {
    if (state.agentRunId) {
      const g = await apiJson(`/api/agents/runs/${state.agentRunId}`);
      if (g.status !== 404) throw new Error(`A's run → ${g.status}`);
      const list = await apiJson("/api/agents/runs");
      if (list.status !== 200 || list.json.runs.some((x) => x.id === state.agentRunId)) throw new Error("A's run listed for B");
      const del = await apiJson(`/api/agents/runs/${state.agentRunId}`, "DELETE");
      if (del.status !== 404) throw new Error(`B deleting A's run → ${del.status}`);
      const r = await page.goto(`${BASE}/agents?run=${state.agentRunId}`);
      if (r?.status() !== 200 || (await page.locator("[data-testid=agent-run]").count()) !== 0) throw new Error("A's run rendered for B");
    }
    const pinned = await apiJson("/api/agents/runs", "POST", { objective: "Should I sell this product?", productIds: [state.captureProductId].filter(Boolean) });
    if (pinned.status !== 200 || pinned.json.result.results.length || !pinned.json.result.plan.needs.product) throw new Error("A's product ids were accepted for B's run");
    if (state.analystConversationId) {
      const linked = await apiJson("/api/agents/runs", "POST", { objective: "Run it", conversationId: state.analystConversationId });
      if (linked.status !== 404) throw new Error(`B linking A's conversation → ${linked.status}`);
    }
  });

  await step("B can't see or touch A's external intelligence (Phase 9)", async () => {
    for (const [u, init] of [
      [`/api/external/observations?productId=${id}`, {}],
      ["/api/external/refresh", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ productId: id }) }],
      ["/api/external/companies/link", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ companyNumber: "01234567", productId: id }) }],
      ["/api/external/barcode", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ barcode: "3017620422003", productId: id }) }],
    ]) {
      const s = await apiStatus(u, init);
      if (s !== 404 && s !== 403) throw new Error(`${init.method ?? "GET"} ${u} → ${s}`);
    }
    const r = await page.request.get(`${BASE}/api/external/status`);
    if (r.status() !== 200) throw new Error(`status → ${r.status()}`);
    const { connectors } = await r.json();
    if (connectors.length !== 9) throw new Error(`expected 9 connectors, got ${connectors.length}`);
    for (const c of connectors) {
      if (!["CONNECTED", "NOT_CONFIGURED", "ERROR", "RATE_LIMITED", "OPTIONAL"].includes(c.status)) throw new Error(`${c.id}: ${c.status}`);
      for (const k of Object.keys(c)) if (/secret|token|value|credential/i.test(k)) throw new Error(`suspicious field ${k}`);
      if (c.lastSuccessAt !== null) throw new Error(`B sees a last success for ${c.id} (A's activity leaked)`);
    }
    const own = await page.request.get(`${BASE}/api/external/observations`);
    if (own.status() !== 200 || (await own.json()).observations.length !== 0) throw new Error("B has external observations it never collected");
  });

  await step("B's settings are B's own (defaults)", async () => {
    await page.goto(`${BASE}/settings`);
    if (Number(await page.inputValue("#minProfit")) === 4.5) throw new Error("B sees A's setting");
  });
  await context.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} steps passed (phase ${PHASE})`);
if (problems.length) {
  console.log(`${problems.length} browser problem(s):`);
  for (const p of [...new Set(problems)]) console.log(`  - ${p}`);
}
process.exit(failed.length || problems.length ? 1 : 0);
