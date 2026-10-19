// End-to-end UI check (Playwright). Not part of `npm test`; run against a running server:
//   BASE_URL=http://localhost:3000 node tests/e2e/ui-flow.mjs
// Playwright isn't a project dependency. Point PLAYWRIGHT_MODULE at an installed copy if it isn't resolvable,
// e.g. PLAYWRIGHT_MODULE=/path/to/node_modules/playwright/index.mjs. Screenshots go to E2E_OUT (default ./.e2e).
import fs from "node:fs";
import path from "node:path";

const { chromium, request: pwRequest } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.env.E2E_OUT ?? path.resolve(".e2e");
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const problems = [];
const problemDetails = [];
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.addInitScript(() => { try { localStorage.setItem("arbitra.advanced", "open"); } catch {} }); // detail sections are checked here; the closed default is covered by market-intelligence-flow
const page = await context.newPage();
let currentStep = "setup";

page.on("console", (m) => {
  if (m.type() !== "error") return;
  const text = m.text();
  // Expected 4xx responses (validation errors, 404 page) are checked by the steps themselves; 5xx is caught below.
  if (/^Failed to load resource: the server responded with a status of 4\d\d/.test(text)) return;
  problems.push(`[${currentStep}] console: ${text.slice(0, 300)}`);
  problemDetails.push({ step: currentStep, text });
});
page.on("pageerror", (e) => problems.push(`[${currentStep}] pageerror: ${e.message.slice(0, 300)}`));
page.on("response", (r) => {
  const u = r.url();
  if (u.startsWith(BASE) && r.status() >= 500) problems.push(`[${currentStep}] HTTP ${r.status()} ${u.replace(BASE, "")}`);
});

async function step(name, fn) {
  currentStep = name;
  const t = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t });
    console.log(`  ✓ ${name} (${Date.now() - t}ms)`);
  } catch (err) {
    results.push({ name, ok: false, error: String(err?.message ?? err).split("\n")[0] });
    console.log(`  ✗ ${name}: ${String(err?.message ?? err).split("\n")[0]}`);
    await page.screenshot({ path: path.join(OUT, `FAIL-${slug(name)}.png`), fullPage: true, caret: "initial" }).catch(() => {});
  }
}
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60);
// caret: "initial" — Playwright's default caret hiding writes inline styles on inputs, which React reports as a
// hydration mismatch if the screenshot lands before hydration finishes.
const shot = async (name) => {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.screenshot({ path: path.join(OUT, `${slug(name)}.png`), fullPage: true, caret: "initial" });
};

/** Fails on text that means a value leaked through unformatted. */
async function assertCleanText(label) {
  const text = await page.locator("main").innerText();
  for (const bad of ["NaN", "undefined", "[object Object]", "Invalid Date", "Infinity"]) {
    const re = new RegExp(`(^|[^A-Za-z])${bad.replace(/[[\]]/g, "\\$&")}([^A-Za-z]|$)`);
    if (re.test(text)) throw new Error(`"${bad}" rendered on ${label}`);
  }
}

// The analyse form's own submit button — NOT the top-bar "Analyse Product" link.
const submitAnalyse = () => page.locator("main form button[type=submit]").first().click();

const email = `e2e-${Date.now()}@example.com`;
let productUrl = "";

console.log(`E2E against ${BASE}`);

await step("signup", async () => {
  await page.goto(`${BASE}/signup`);
  await page.fill("#email", email);
  await page.fill("#password", "correct-horse-battery");
  await page.locator("form button[type=submit]").click();
  await page.waitForURL("**/dashboard", { timeout: 30000 });
  await assertCleanText("dashboard");
});

await step("analyse page loads with demo chips", async () => {
  await page.goto(`${BASE}/analyse`);
  await page.getByRole("heading", { name: "Product Analyser" }).waitFor();
  await page.getByRole("button", { name: "Atomic wall clock" }).waitFor();
  await shot("analyse");
});

await step("submit button disabled when empty", async () => {
  const disabled = await page.locator("main form button[type=submit]").first().isDisabled();
  if (!disabled) throw new Error("submit should be disabled with an empty URL");
});

await step("invalid URL shows a clear error", async () => {
  await page.fill("#amazon-url", "not a link at all");
  await submitAnalyse();
  await page.getByText("That link doesn't look right").waitFor({ timeout: 15000 });
  if (!page.url().includes("/analyse")) throw new Error(`navigated away to ${page.url()}`);
});

await step("short link explains itself", async () => {
  await page.fill("#amazon-url", "https://amzn.to/3abcdef");
  await submitAnalyse();
  await page.locator("[role=alert]").filter({ hasText: /short|expand|full/i }).first().waitFor({ timeout: 15000 });
});

await step("unsupported marketplace error", async () => {
  await page.fill("#amazon-url", "https://www.amazon.ae/dp/B0ZZZZZZZZ");
  await submitAnalyse();
  await page.locator("[role=alert]").first().waitFor({ timeout: 15000 });
  await shot("analyse-error");
});

await step("unknown ASIN: demo notice (demo mode) or manual entry (live, no Amazon API)", async () => {
  await page.fill("#amazon-url", "https://www.amazon.co.uk/dp/B0ZZZZZZZZ");
  await submitAnalyse();
  // Demo mode deliberately maps unknown ASINs to a sample product and says so; live mode without an Amazon API asks for manual entry.
  await page
    .getByText("Enter the product details")
    .or(page.getByText(/Demo mode shows a sample product/))
    .first()
    .waitFor({ timeout: 30000 });
  await shot("analyse-unknown-asin");
});

await step("analyse a demo product via the form", async () => {
  await page.goto(`${BASE}/analyse`);
  await page.getByRole("button", { name: "Atomic wall clock" }).click();
  const v = await page.inputValue("#amazon-url");
  if (!v.includes("B0DEMO0001")) throw new Error(`chip didn't fill the URL (got "${v}")`);
  await submitAnalyse();
  await page.waitForURL(/\/products\/[^/?]+/, { timeout: 60000 });
  productUrl = page.url().split("?")[0];
});

await step("product page renders every section", async () => {
  if (!productUrl) throw new Error("no product page");
  for (const t of ["Competitor listings", "How we searched"]) await page.getByText(t, { exact: true }).first().waitFor({ timeout: 20000 });
  await page.getByText("DEMO DATA", { exact: false }).first().waitFor();
  await assertCleanText("product page");
  await shot("product");
});

await step("save product to watchlist", async () => {
  await page.getByRole("button", { name: "Save product" }).click();
  await page.getByRole("button", { name: "Watching" }).waitFor({ timeout: 15000 });
});

await step("create a price alert", async () => {
  await page.getByRole("button", { name: /^Alerts/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  await dialog.locator("#alert-threshold").fill("9.99");
  await dialog.getByRole("button", { name: "Create alert" }).click();
  await page.getByText(/Alert created/).first().waitFor({ timeout: 15000 });
  await dialog.getByRole("button", { name: "Delete alert" }).first().waitFor({ timeout: 15000 });
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
});

await step("refresh data re-scores", async () => {
  await page.getByRole("button", { name: "Refresh data" }).click();
  await page.getByText("Data refreshed and re-scored").waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: "Refresh data" }).waitFor();
  await assertCleanText("product page after refresh");
});

await step("profit calculator recalculates live", async () => {
  const profit = page.locator("#profit").getByText("Estimated profit").locator("xpath=following-sibling::*[1]");
  await page.locator("#pc-supplierPrice").scrollIntoViewIfNeeded();
  const before = await profit.innerText();
  await page.fill("#pc-supplierPrice", "5.00");
  await page.waitForFunction((b) => {
    const el = [...document.querySelectorAll("#profit *")].find((n) => n.textContent === "Estimated profit");
    return el?.nextElementSibling && el.nextElementSibling.textContent !== b;
  }, before, { timeout: 5000 });
  const after = await profit.innerText();
  if (!/£\d/.test(after)) throw new Error(`profit not a money value: "${after}"`);
  await assertCleanText("profit calculator");
});

await step("save my numbers & re-score", async () => {
  await page.getByRole("button", { name: /Save my numbers/ }).click();
  await page.getByText("Saved — scores recalculated with your numbers").waitFor({ timeout: 30000 });
  await page.waitForLoadState("networkidle").catch(() => {});
  await assertCleanText("product page after re-score");
});

await step("explain this product", async () => {
  await page.getByRole("button", { name: "Explain This Product" }).click();
  await page.getByText(/Automatic summary|AI explanation/).first().waitFor({ timeout: 60000 });
  await assertCleanText("explanation");
});

await step("watchlist shows the product", async () => {
  await page.goto(`${BASE}/watchlist`);
  await page.getByText(/atomic/i).first().waitFor({ timeout: 15000 });
  await assertCleanText("watchlist");
  await shot("watchlist");
});

await step("alerts page shows the rule", async () => {
  await page.goto(`${BASE}/alerts`);
  await page.getByText(/9\.99/).first().waitFor({ timeout: 15000 });
  await assertCleanText("alerts");
  await shot("alerts");
});

await step("competitors filtered by product + similar toggle", async () => {
  const id = productUrl.split("/").pop();
  await page.goto(`${BASE}/competitors?product=${id}`);
  await page.locator("main table").first().waitFor({ timeout: 15000 });
  const count = async () => Number((await page.getByText(/^\d+ listings$/).innerText()).split(" ")[0]);
  const before = await count();
  await page.locator("#sim").click();
  await page.waitForFunction((b) => {
    const el = [...document.querySelectorAll("main span")].find((n) => /^\d+ listings$/.test(n.textContent ?? ""));
    return el && Number(el.textContent.split(" ")[0]) > b;
  }, before, { timeout: 5000 });
  await assertCleanText("competitors");
});

await step("history opens a past analysis", async () => {
  await page.goto(`${BASE}/history`);
  // the newest analysis of each product opens the product page (current decision); earlier ones are snapshots
  const current = page.locator("main a[href^='/products/']:not([href*='?analysis='])");
  const links = page.locator("main a[href*='?analysis=']");
  if ((await current.count()) < 1) throw new Error("expected the latest analysis to link to the product page");
  if ((await links.count()) < 1) throw new Error("expected an earlier snapshot after a refresh");
  await links.first().click();
  await page.waitForURL(/\?analysis=/, { timeout: 20000 });
  await page.getByText("Competitor listings", { exact: true }).first().waitFor({ timeout: 20000 });
  await assertCleanText("past analysis");
});

await step("settings save persists", async () => {
  await page.goto(`${BASE}/settings`);
  await page.fill("#minProfit", "4.5");
  await page.getByRole("button", { name: "Save settings" }).click();
  await page.getByText(/^Settings saved/).waitFor({ timeout: 15000 });
  await page.reload();
  const v = await page.inputValue("#minProfit");
  if (Number(v) !== 4.5) throw new Error(`minProfit after reload = ${v}`);
  await page.fill("#minProfit", "3");
  await page.getByRole("button", { name: "Save settings" }).click();
  await page.getByText(/^Settings saved/).first().waitFor({ timeout: 15000 });
});

await step("standalone calculator computes", async () => {
  await page.goto(`${BASE}/calculator`);
  await page.fill("#pc-supplierPrice", "10");
  await page.fill("#pc-salePrice", "30");
  await page.fill("#pc-otherCosts", "0");
  await page.fill("#pc-supplierShipping", "0");
  // 30 − (12.9% + 0.35% of 30 + £0.40) × 1.2 VAT − 10 = 14.75
  await page.locator("#profit").getByText("£14.75").first().waitFor({ timeout: 5000 });
});

// ---- Phase 9: External Intelligence (no live provider calls — FX is mocked in the browser) ----
const SECRET_PROBE = process.env.E2E_SECRET_PROBE ?? "";

await step("settings: External intelligence shows status only — never a key", async () => {
  await page.goto(`${BASE}/settings#external`);
  const panel = page.locator('[data-testid="external-intelligence-settings"]');
  await panel.waitFor({ timeout: 20000 });
  for (const id of ["youtube", "companies_house", "gdelt", "fx", "open_food_facts", "ebay", "amazon_creators", "descripio", "pinterest"]) {
    const chip = (await panel.locator(`[data-testid="external-status-${id}"]`).innerText()).trim();
    if (!["CONNECTED", "NOT CONFIGURED", "ERROR", "RATE LIMITED", "OPTIONAL"].includes(chip)) throw new Error(`${id}: unexpected status "${chip}"`);
  }
  if ((await panel.locator("input, textarea").count()) !== 0) throw new Error("the External intelligence section has input fields");
  const text = await panel.innerText();
  for (const need of ["YOUTUBE_API_KEY", "COMPANIES_HOUSE_API_KEY", "Your last success", "never"]) if (!text.includes(need)) throw new Error(`missing "${need}"`);
  const html = await page.content();
  if (SECRET_PROBE && html.includes(SECRET_PROBE)) throw new Error("a server secret reached the page");
  // keyless connectors can be checked; a connector without its key can't
  if (await panel.locator('[data-testid="external-check-gdelt"]').isDisabled()) throw new Error("GDELT check should be available");
  const ch = (await panel.locator('[data-testid="external-status-companies_house"]').innerText()).trim();
  if (ch === "NOT CONFIGURED" && !(await panel.locator('[data-testid="external-check-companies_house"]').isDisabled())) throw new Error("check enabled without a key");
  await assertCleanText("settings external");
  await panel.screenshot({ path: path.join(OUT, "settings-external.png") });
});

await step("status API returns names and states only", async () => {
  const r = await page.request.get(`${BASE}/api/external/status`);
  if (r.status() !== 200) throw new Error(`status ${r.status()}`);
  const body = await r.text();
  if (SECRET_PROBE && body.includes(SECRET_PROBE)) throw new Error("secret in status API");
  const { connectors } = JSON.parse(body);
  if (connectors.length !== 9) throw new Error(`expected 9 connectors, got ${connectors.length}`);
  for (const c of connectors) for (const k of Object.keys(c)) if (/secret|token|value|credential/i.test(k)) throw new Error(`suspicious field ${k}`);
});

await step("product page: External intelligence panel (demo product → explained, refresh off)", async () => {
  await page.goto(productUrl);
  const panel = page.locator('[data-testid="external-panel"]');
  await panel.waitFor({ timeout: 20000 });
  await panel.locator('[data-testid="external-demo-note"]').waitFor();
  if (!(await panel.locator('[data-testid="external-refresh"]').isDisabled())) throw new Error("refresh should be disabled for a demo product");
  for (const id of ["youtube", "gdelt", "companies_house", "fx", "open_food_facts"]) await panel.locator(`[data-testid="external-block-${id}"]`).waitFor();
  const text = await panel.innerText();
  if (!/never sales, demand or a guarantee/.test(text)) throw new Error("limits not stated");
  if (/\b\d[\d,]* (sold|sales)\b/i.test(text)) throw new Error("a proxy is shown as sales");
  await page.locator('nav[aria-label="Sections"]').getByRole("link", { name: "External" }).waitFor();
  await assertCleanText("product external");
  await panel.screenshot({ path: path.join(OUT, "product-external.png") });
});

await step("profit intelligence: FX converter shows source, target, rate, rate date and refuses stale silently", async () => {
  let stale = false;
  await page.route("**/api/external/fx?**", async (route) => {
    const u = new URL(route.request().url());
    const amount = Number(u.searchParams.get("amount"));
    const fx = stale
      ? { base: u.searchParams.get("base"), quote: u.searchParams.get("quote"), rate: 0.75, rateDate: "2026-09-20", fetchedAt: new Date().toISOString(), ageDays: 17, stale: true, source: "Frankfurter (cached — provider unavailable)", amount, converted: Math.round(amount * 0.75 * 100) / 100 }
      : { base: u.searchParams.get("base"), quote: u.searchParams.get("quote"), rate: 0.7472, rateDate: new Date().toISOString().slice(0, 10), fetchedAt: new Date().toISOString(), ageDays: 0, stale: false, source: "Frankfurter", amount, converted: Math.round(amount * 0.7472 * 100) / 100 };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ fx }) });
  });
  await page.goto(`${BASE}/calculator`);
  await page.locator('[data-testid="fx-details"] summary').click();
  await page.fill('[data-testid="fx-amount"]', "20");
  await page.selectOption('[data-testid="fx-base"]', "USD");
  await page.click('[data-testid="fx-convert"]');
  const res = page.locator('[data-testid="fx-result"]');
  await res.waitFor({ timeout: 10000 });
  const t = await res.innerText();
  for (const need of ["From", "USD", "To", "GBP", "1 USD = 0.7472 GBP", "Rate date", "FRESH", "reference rate"]) if (!t.includes(need)) throw new Error(`FX result missing "${need}"`);
  await page.click('[data-testid="fx-use"]');
  if ((await page.inputValue("#pc-supplierPrice")) !== "14.94") throw new Error(`supplier cost not filled: ${await page.inputValue("#pc-supplierPrice")}`);
  stale = true;
  await page.click('[data-testid="fx-convert"]');
  await res.getByText(/STALE/).first().waitFor({ timeout: 10000 });
  const use = await page.locator('[data-testid="fx-use"]').innerText();
  if (!/Use anyway — stale rate from 2026-09-20/.test(use)) throw new Error(`stale rate offered without warning: "${use}"`);
  await page.unroute("**/api/external/fx?**");
  await assertCleanText("fx converter");
});

await step("supplier match: company check (registered ≠ trusted) and currency converter", async () => {
  await page.goto(`${BASE}/supplier-match`);
  const cc = page.locator('[data-testid="supplier-company-check"]');
  await cc.waitFor({ timeout: 20000 });
  if (!/A registered company is not a trusted supplier/.test(await cc.innerText())) throw new Error("trust warning missing");
  const unconfigured = cc.locator('[data-testid="company-check-unconfigured"]');
  if (await unconfigured.count()) {
    if (!/COMPANIES_HOUSE_API_KEY/.test(await unconfigured.innerText())) throw new Error("missing setting name");
  } else {
    await cc.locator('[data-testid="company-trust-note"]').waitFor();
  }
  await page.locator('[data-testid="supplier-fx"] [data-testid="fx-converter"]').waitFor();
  await assertCleanText("supplier match external");
});

await step("command center: External intelligence freshness row", async () => {
  await page.goto(`${BASE}/dashboard`);
  await page.getByText("External intelligence", { exact: true }).first().waitFor({ timeout: 20000 });
});

await step("seller research (demo seller)", async () => {
  await page.goto(`${BASE}/sellers`);
  await page.getByText("Advanced filters and live listing lookup", { exact: true }).click();
  await page.getByRole("button", { name: "homeharbour_uk" }).first().click();
  await page.getByRole("button", { name: "Research seller" }).click();
  await page.getByText("Feedback count").waitFor({ timeout: 30000 });
  await page.waitForLoadState("networkidle").catch(() => {});
  await assertCleanText("seller research");
  await shot("sellers-result");
});

// ---------------------------------------------------------------------------
// Commerce Intelligence (milestone 3)
// ---------------------------------------------------------------------------
const productId = () => productUrl.split("/").pop();

await step("product page shows commerce intelligence + observation history", async () => {
  await page.goto(productUrl);
  await page.getByText("Commerce intelligence").first().waitFor({ timeout: 30000 });
  await page.getByText("Signals & observation history").first().waitFor({ timeout: 10000 });
  await page.getByText("How the opportunity score is built").first().click();
  await assertCleanText("product intelligence");
  await shot("product-intelligence");
});

await step("seller intelligence: dossier and comparison", async () => {
  await page.goto(`${BASE}/sellers`);
  const links = page.locator("#known-sellers a[href^='/sellers/']");
  await links.first().waitFor({ timeout: 20000 });
  if ((await links.count()) < 2) throw new Error("expected at least two sellers in your research");
  await links.first().click();
  await page.getByText("SELLER DOSSIER").first().waitFor({ timeout: 20000 });
  await assertCleanText("seller dossier");
  await shot("seller-dossier");
  await page.goto(`${BASE}/sellers`);
  const boxes = page.locator("#known-sellers input[type=checkbox]");
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await page.getByRole("button", { name: "Compare selected sellers" }).click();
  await page.getByText("COMPARE SELLERS").first().waitFor({ timeout: 20000 });
  await assertCleanText("compare sellers");
  await shot("compare-sellers");
});

await step("market pulse renders sections and applies a filter", async () => {
  await page.goto(`${BASE}/pulse`);
  await page.locator("#pulse-high_opportunity").waitFor({ timeout: 20000 });
  await page.fill("#f-opp", "1");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await page.waitForURL(/minOpportunity=1/, { timeout: 20000 });
  await page.getByText(/filter applied/).first().waitFor({ timeout: 10000 });
  await assertCleanText("market pulse");
  await shot("market-pulse");
});

await step("seasonal intelligence views", async () => {
  await page.goto(`${BASE}/seasonal?view=NEXT_30`);
  await page.locator("main h1").first().waitFor({ timeout: 20000 });
  await page.getByText(/not demand figures/i).first().waitFor({ timeout: 10000 });
  await assertCleanText("seasonal");
});

await step("listing studio: titles, live title score, psychology and reviews", async () => {
  await page.goto(`${BASE}/studio/listing?product=${productId()}`);
  await page.getByText("Title options").first().waitFor({ timeout: 20000 });
  await page.fill("#ls-title", "L@@K!!! BEST CHEAP CLOCK CLOCK CLOCK");
  await page.getByText(/TITLE SCORE \d+/).first().waitFor({ timeout: 5000 });
  await page.getByRole("tab", { name: "UK trust" }).click();
  await page.fill("#ut-loc", "CN");
  await page.getByText(/real location \(CN\)/).first().waitFor({ timeout: 5000 });
  await page.getByRole("tab", { name: "Psychology" }).click();
  await page.getByText(/Conversion psychology score/i).first().waitFor({ timeout: 5000 });
  await page.getByRole("tab", { name: "Reviews" }).click();
  await page.fill("#rv-text", "Much smaller than expected, sent it back.\nSmaller than I expected but works.\nGreat value, love it.\nSmaller than expected.");
  await page.fill("#rv-source", "Test reviews typed by the e2e suite");
  await page.getByRole("button", { name: "Analyse reviews" }).click();
  await page.getByText(/Customers complain about/i).first().waitFor({ timeout: 5000 });
  await assertCleanText("listing studio");
  await shot("listing-studio");
});

await step("creative studio prompts", async () => {
  await page.goto(`${BASE}/studio/creative?product=${productId()}`);
  await page.getByText("Hero product shot").first().waitFor({ timeout: 20000 });
  await assertCleanText("creative studio");
});

await step("product autopsy diagnosis", async () => {
  await page.goto(`${BASE}/autopsy?product=${productId()}`);
  await page.getByText("WHY THIS PRODUCT MAY BE UNDERPERFORMING").first().waitFor({ timeout: 20000 });
  await page.fill("#ap-views", "900");
  await page.fill("#ap-sales", "0");
  await assertCleanText("autopsy");
  await shot("autopsy");
});

await step("profit intelligence scenarios", async () => {
  await page.goto(`${BASE}/calculator?product=${productId()}`);
  await page.getByText("Risk-adjusted profit").first().waitFor({ timeout: 20000 });
  await page.getByText(/What-if scenario, not a forecast/).first().waitFor({ timeout: 5000 });
  await assertCleanText("profit intelligence");
});

await step("AI analyst API returns structured data (no prose)", async () => {
  const cat = await page.request.get(`${BASE}/api/analyst`);
  if (!cat.ok()) throw new Error(`catalogue HTTP ${cat.status()}`);
  const tools = (await cat.json()).tools.map((t) => t.name);
  if (!tools.includes("findProducts")) throw new Error(`tools: ${tools}`);
  const r = await page.request.post(`${BASE}/api/analyst`, { data: { tool: "findProducts", input: { maxSupplierCost: 1000 } } });
  if (!r.ok()) throw new Error(`findProducts HTTP ${r.status()}`);
  const body = await r.json();
  if (!Array.isArray(body.data?.matches) || !Array.isArray(body.evidence)) throw new Error("unexpected analyst payload");
});

// ---------------------------------------------------------------------------
// Data Inbox (Real Data Ingestion)
// ---------------------------------------------------------------------------
const FX = (f) => path.resolve("tests/fixtures/ingestion", f);
const activePanel = () => page.locator('[role="tabpanel"][data-state="active"]');
const BUYER_PII = ["buyer.one@example.com", "Test Buyer One", "07700 900001", "1 Example Street", "TE1 1ST"];
let capturedProductUrl = "";
const captureTitle = `Stainless Steel Pet Water Fountain E2E ${Date.now() % 100000}`;

await step("data inbox: Seller Hub orders import — preview, privacy strip, import, own business", async () => {
  await page.goto(`${BASE}/data?tab=seller-hub`);
  await activePanel().locator('[data-testid="import-file"]').setInputFiles(FX("seller-hub-orders.csv"));
  const preview = activePanel().locator('[data-testid="import-preview"]');
  await preview.waitFor({ timeout: 20000 });
  const pv = await preview.innerText();
  if (!/Seller Hub orders/i.test(pv)) throw new Error("orders report not detected");
  if (!/Buyer personal data removed on your device/.test(pv)) throw new Error("privacy note missing");
  for (const p of BUYER_PII) if (pv.includes(p)) throw new Error(`buyer data visible in preview: ${p}`);
  await activePanel().locator('[data-testid="import-confirm"]').click();
  const out = activePanel().locator('[data-testid="import-outcome"]');
  await out.waitFor({ timeout: 30000 });
  const ot = await out.innerText();
  for (const t of ["Rows imported", "Rows skipped", "Duplicates", "Warnings", "Data confidence"]) if (!ot.toLowerCase().includes(t.toLowerCase())) throw new Error(`summary missing ${t}`);
  await page.locator('[data-testid="own-business"]').waitFor({ timeout: 20000 });
  if (!/OWN STORE VERIFIED DATA/.test(await page.locator('[data-testid="own-business"]').innerText())) throw new Error("own business not labelled");
  await assertCleanText("data inbox seller hub");
  await shot("data-inbox-seller-hub");
});

await step("data inbox: XLSX report imports via auto-detection", async () => {
  await page.goto(`${BASE}/data?tab=import`);
  await activePanel().locator('[data-testid="import-file"]').setInputFiles(FX("seller-hub-orders.xlsx"));
  await activePanel().locator('[data-testid="import-preview"]').waitFor({ timeout: 20000 });
  await activePanel().locator('[data-testid="import-confirm"]').click();
  await activePanel().locator('[data-testid="import-outcome"]').waitFor({ timeout: 30000 });
});

await step("data inbox: supplier capture creates a real (non-demo) product", async () => {
  await page.goto(`${BASE}/data?tab=supplier`);
  const form = activePanel().locator('[data-testid="supplier-form"]');
  await form.locator('[data-testid="supplier-title"]').fill(captureTitle);
  await form.locator('[data-testid="supplier-price"]').fill("12.50");
  await form.locator('[data-testid="supplier-stock"]').selectOption("In stock");
  await form.locator('[data-testid="supplier-save"]').click();
  const out = form.locator('[data-testid="import-outcome"]');
  await out.waitFor({ timeout: 30000 });
  const link = out.getByRole("link", { name: captureTitle }).first();
  capturedProductUrl = await link.getAttribute("href");
  if (!capturedProductUrl) throw new Error("no product link");
  await page.goto(`${BASE}${capturedProductUrl}`);
  await page.locator('[data-testid="imported-evidence"]').waitFor({ timeout: 20000 });
  await page.locator("#intelligence").waitFor({ state: "visible", timeout: 20000 }); // detail sections open after hydration
  const card = await page.locator("#intelligence").innerText();
  if (!/SUPPLIER OBSERVATION/.test(card)) throw new Error("supplier provenance badge missing");
  if (/DEMO DATA/.test(card)) throw new Error("capture product labelled demo");
  await assertCleanText("captured product");
});

await step("data inbox: Product Research capture refreshes the product's intelligence", async () => {
  await page.goto(`${BASE}/data?tab=research`);
  const form = activePanel().locator('[data-testid="research-form"]');
  await form.locator('[data-testid="research-query"]').fill("pet water fountain");
  await form.locator('[data-testid="research-avg"]').fill("27.99");
  await form.locator('[data-testid="research-str"]').fill("62");
  await form.locator('[data-testid="research-sold"]').fill("540");
  await form.locator('[data-testid="research-sellers"]').fill("38");
  await form.locator('[data-testid="capture-product"]').selectOption({ label: captureTitle });
  await form.locator('[data-testid="research-save"]').click();
  const out = form.locator('[data-testid="import-outcome"]');
  await out.waitFor({ timeout: 30000 });
  if (!/refreshed/.test(await out.innerText())) throw new Error("product not refreshed");
  await activePanel().locator('[data-testid="research-list"]').waitFor({ timeout: 20000 });
  await page.goto(`${BASE}${capturedProductUrl}`);
  await page.locator('[data-testid="imported-evidence"]').waitFor({ state: "visible", timeout: 20000 }); // detail sections open after hydration
  const ev = await page.locator('[data-testid="imported-evidence"]').innerText();
  if (!/Combined into the scores/.test(ev) || !/EBAY PRODUCT RESEARCH/.test(ev)) throw new Error("research evidence not combined");
  await page.locator("#intelligence").waitFor({ state: "visible", timeout: 20000 }); // detail sections open after hydration
  const intel = await page.locator("#intelligence").innerText();
  if (!/Product Research/.test(intel)) throw new Error("demand not explained from Product Research");
  await shot("data-inbox-product-with-research");
});

await step("data inbox: Google Trends export (signal only, never sales)", async () => {
  await page.goto(`${BASE}/data?tab=trends`);
  await activePanel().locator('[data-testid="import-file"]').setInputFiles(FX("google-trends.csv"));
  const preview = activePanel().locator('[data-testid="import-preview"]');
  await preview.waitFor({ timeout: 20000 });
  if (!/not sales/.test(await preview.innerText())) throw new Error("trends caveat missing");
  await activePanel().locator('[data-testid="import-confirm"]').click();
  await activePanel().locator('[data-testid="import-outcome"]').waitFor({ timeout: 30000 });
  await activePanel().locator('[data-testid="trend-list"]').waitFor({ timeout: 20000 });
});

await step("data inbox: import history lists imports and deletes one", async () => {
  await page.goto(`${BASE}/data?tab=history`);
  const rows = activePanel().locator('[data-testid="import-history"] tbody tr');
  await rows.first().waitFor({ timeout: 20000 });
  const before = await rows.count();
  if (before < 4) throw new Error(`expected 4+ imports, saw ${before}`);
  const del = rows.first().getByRole("button", { name: "Delete import" });
  await del.click();
  await rows.first().getByRole("button", { name: "Confirm delete import" }).click();
  await page.waitForFunction((n) => document.querySelectorAll('[data-testid="import-history"] tbody tr').length === n - 1, before, { timeout: 20000 });
  await assertCleanText("import history");
  await shot("data-inbox-history");
});

await step("data inbox: imports API rejects tampered records server-side", async () => {
  const begin = await page.request.post(`${BASE}/api/imports`, { data: { kind: "supplier_products", sourceType: "json", fileName: "x.json", summary: { rowsTotal: 1, rowsSkipped: 0, duplicates: 0 } } });
  if (!begin.ok()) throw new Error(`begin HTTP ${begin.status()}`);
  const { importId } = await begin.json();
  const rec = { kind: "own_sale", dedupeKey: "abcdefgh", title: "x", quantity: 1, currency: "GBP", saleDate: new Date().toISOString(), provenance: { observedAt: new Date().toISOString(), confidence: 1 } };
  const r = await page.request.post(`${BASE}/api/imports/${importId}/records`, { data: { records: [rec] } });
  if (!r.ok()) throw new Error(`records HTTP ${r.status()}`);
  const body = await r.json();
  if (body.inserted !== 0 || body.rejected !== 1) throw new Error(`tampered record accepted: ${JSON.stringify(body)}`);
  const fin = await page.request.post(`${BASE}/api/imports/${importId}/finish`, { data: {} });
  if (!fin.ok()) throw new Error(`finish HTTP ${fin.status()}`);
});

// ---------------------------------------------------------------------------
// Browser Companion
// ---------------------------------------------------------------------------
const CFX = (f) => path.resolve("tests/fixtures/companion", f);
const AMAZON_PAGE = "https://www.amazon.co.uk/dp/B0PETLIB01";
let companionToken = "";
let amazonExtract = null;
let companionProductId = "";

await step("companion: create a capture token (shown once)", async () => {
  await page.goto(`${BASE}/companion`);
  await page.locator('[data-testid="provenance-legend"]').waitFor({ timeout: 20000 });
  await page.locator('[data-testid="token-create"]').click();
  companionToken = (await page.locator('[data-testid="token-value"]').innerText({ timeout: 20000 })).trim();
  if (!/^arbc_[A-Za-z0-9_-]{43}$/.test(companionToken)) throw new Error("token format");
  await page.locator('[data-testid="token-list"]').waitFor({ timeout: 20000 });
  await assertCleanText("companion");
  await shot("companion-setup");
});

await step("companion: Amazon adapter reads a product page (no address, account or form data)", async () => {
  const p2 = await context.newPage();
  await p2.route(`${AMAZON_PAGE}**`, (route) => route.fulfill({ status: 200, contentType: "text/html", body: fs.readFileSync(CFX("amazon-product.html"), "utf8") }));
  await p2.goto(`${AMAZON_PAGE}/ref=sr_1_1?tag=x`);
  await p2.addScriptTag({ path: path.resolve("extension/build/capture.js") });
  amazonExtract = await p2.evaluate(() => window.__arbitraCapture({ includeReviewExcerpts: false }));
  await p2.close();
  if (!amazonExtract?.ok) throw new Error(amazonExtract?.reason ?? "no draft");
  const d = amazonExtract.draft;
  if (d.adapter.id !== "amazon" || d.product.price !== 24.99 || d.product.asin !== "B0PETLIB01") throw new Error(`unexpected draft ${JSON.stringify(d.product).slice(0, 200)}`);
  const json = JSON.stringify(d);
  for (const bad of ["Jane", "W1A 1AA", "261-0000000", "secret search history", "Reviewer Realname"]) if (json.includes(bad)) throw new Error(`captured personal data: ${bad}`);
});

await step("companion: capture API accepts a token-only request (no cookies) and creates a real product", async () => {
  const api = await pwRequest.newContext();
  const { adapter, ...rest } = amazonExtract.draft;
  const body = { contractVersion: 1, userInitiated: true, captureId: crypto.randomUUID(), ...rest, adapter: { id: adapter.id, version: adapter.version }, options: { createProduct: true } };
  const noAuth = await api.post(`${BASE}/api/companion/capture`, { data: body });
  if (noAuth.status() !== 401) throw new Error(`no-auth → ${noAuth.status()}`);
  const r = await api.post(`${BASE}/api/companion/capture`, { data: body, headers: { authorization: `Bearer ${companionToken}` } });
  if (!r.ok()) throw new Error(`capture HTTP ${r.status()}: ${(await r.text()).slice(0, 200)}`);
  const out = await r.json();
  if (out.status !== "saved" || !out.product?.created || out.provenanceCategory !== "DIRECTLY_OBSERVED") throw new Error(JSON.stringify(out).slice(0, 300));
  companionProductId = out.product.id;
  const blocked = await api.post(`${BASE}/api/companion/capture`, { data: { ...body, captureId: crypto.randomUUID(), source: { ...body.source, url: "https://www.amazon.co.uk/gp/buy/spc/handlers/display.html" } }, headers: { authorization: `Bearer ${companionToken}` } });
  if (blocked.status() !== 400) throw new Error(`checkout page → ${blocked.status()}`);
  await api.dispose();
});

await step("companion: popup reviews, edits and saves a capture; COMPARE opens Arbitra", async () => {
  const popupCtx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const pp = await popupCtx.newPage();
  const ORIGIN = "http://companion.test";
  const cors = { "access-control-allow-origin": ORIGIN, "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST, OPTIONS" };
  await pp.route(`${ORIGIN}/**`, (route) => {
    const rel = new URL(route.request().url()).pathname.replace(/^\//, "");
    const file = path.resolve("extension", rel);
    if (!file.startsWith(path.resolve("extension")) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: "" });
    const type = rel.endsWith(".js") ? "text/javascript" : rel.endsWith(".css") ? "text/css" : "text/html";
    return route.fulfill({ status: 200, contentType: type, body: fs.readFileSync(file) });
  });
  await pp.route(`${BASE}/api/companion/**`, async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const resp = await route.fetch();
    return route.fulfill({ response: resp, headers: { ...resp.headers(), ...cors } });
  });
  // Stand-in for the chrome.* APIs (the real extension load is checked by tests/e2e/extension-load.mjs).
  await pp.addInitScript(({ base, token, extract }) => {
    const store = { appUrl: base, token };
    window.__opened = [];
    window.chrome = {
      storage: { local: { get: async (keys) => Object.fromEntries([].concat(keys).filter((k) => k in store).map((k) => [k, store[k]])), set: async (o) => void Object.assign(store, o), remove: async (ks) => { for (const k of [].concat(ks)) delete store[k]; } } },
      tabs: { query: async () => [{ id: 7, url: extract.draft.source.url }], create: async ({ url }) => { window.__opened.push(url); return { id: 8, url }; } },
      scripting: { executeScript: async ({ files }) => (files ? [{ result: undefined }] : [{ result: extract }]) },
      permissions: { contains: async () => true, request: async () => true },
    };
  }, { base: BASE, token: companionToken, extract: amazonExtract });
  await pp.goto(`${ORIGIN}/popup.html`);
  await pp.getByText("CAPTURE TO ARBITRA").waitFor({ timeout: 15000 });
  const price = pp.locator('input[data-path="product.price"]');
  if ((await price.inputValue()) !== "24.99") throw new Error("price not prefilled");
  const fields = await pp.locator('[data-testid="fields"]').innerText();
  if (!fields.includes("OBSERVED") || !fields.includes("INFERRED")) throw new Error("origin chips missing");
  await price.fill("23.49");
  await price.press("Tab");
  await pp.locator('input[data-path="product.price"]').waitFor();
  if (!(await pp.locator('[data-testid="fields"]').innerText()).includes("YOU")) throw new Error("edited field not marked as yours");
  await pp.locator('[data-testid="save"]').click();
  const outcome = pp.locator('[data-testid="outcome"]');
  await outcome.waitFor({ timeout: 30000 });
  const ot = await outcome.innerText();
  if (!/Saved to Arbitra/.test(ot) || !/INTELLIGENCE UPDATED/.test(ot) || !/DIRECTLY OBSERVED/.test(ot)) throw new Error(`outcome: ${ot}`);
  await pp.locator('[data-testid="compare"]').click();
  await pp.waitForFunction(() => window.__opened.some((u) => u.includes("/companion/captures/")), null, { timeout: 10000 });
  await pp.screenshot({ path: path.join(OUT, "companion-popup.png"), fullPage: true });
  await popupCtx.close();
});

await step("companion: history and capture details show provenance per field", async () => {
  await page.goto(`${BASE}/companion`);
  const hist = page.locator('[data-testid="capture-history"]');
  await hist.waitFor({ timeout: 20000 });
  if (!(await hist.innerText()).includes("DIRECTLY OBSERVED")) throw new Error("no provenance in history");
  await hist.getByRole("link", { name: "Details" }).first().click();
  await page.locator('[data-testid="capture-detail"]').waitFor({ timeout: 20000 });
  const detail = await page.locator('[data-testid="capture-detail"]').innerText();
  if (!/INFERRED/.test(detail) || !/USER SUPPLIED|DIRECTLY OBSERVED/.test(detail) || !/missing/i.test(detail)) throw new Error("field provenance missing");
  await page.locator('[data-testid="capture-compare"]').waitFor();
  await assertCleanText("capture details");
  await shot("companion-capture-detail");
});

await step("companion: product page shows DIRECTLY OBSERVED evidence and refreshed intelligence", async () => {
  await page.goto(`${BASE}/products/${companionProductId}`);
  await page.locator('[data-testid="imported-evidence"]').waitFor({ state: "visible", timeout: 20000 }); // detail sections open after hydration
  const ev = await page.locator('[data-testid="imported-evidence"]').innerText({ timeout: 20000 });
  if (!/DIRECTLY OBSERVED/.test(ev) || !/Combined into the scores/.test(ev)) throw new Error("companion evidence not shown/combined");
  await page.locator("#intelligence").waitFor({ state: "visible", timeout: 20000 }); // detail sections open after hydration
  const intel = await page.locator("#intelligence").innerText();
  if (!/DIRECTLY OBSERVED/.test(intel) || /DEMO DATA/.test(intel)) throw new Error("intelligence provenance wrong");
  await assertCleanText("companion product");
});

await step("companion: generic capture form saves a USER SUPPLIED observation", async () => {
  await page.goto(`${BASE}/companion`);
  const form = page.locator('[data-testid="generic-capture"]');
  await form.locator('[data-testid="gc-url"]').fill("https://smallshop.example.com/item/42");
  await form.locator('[data-testid="gc-title"]').fill(`Hand-thrown Ceramic Pet Bowl ${Date.now() % 100000}`);
  await form.locator('[data-testid="gc-price"]').fill("9.50");
  await form.locator('[data-testid="gc-seller"]').fill("Small Shop");
  await form.locator('[data-testid="gc-save"]').click();
  const out = form.locator('[data-testid="gc-outcome"]');
  await out.waitFor({ timeout: 30000 });
  if (!/USER SUPPLIED/.test(await out.innerText())) throw new Error("not labelled user supplied");
});

await step("companion: a revoked token is rejected", async () => {
  await page.goto(`${BASE}/companion`);
  await page.getByRole("button", { name: "Revoke Chrome on this computer" }).first().click();
  await page.locator('[data-testid="token-list"]').getByText("revoked").first().waitFor({ timeout: 20000 });
  const api = await pwRequest.newContext();
  const r = await api.get(`${BASE}/api/companion/session`, { headers: { authorization: `Bearer ${companionToken}` } });
  await api.dispose();
  if (r.status() !== 401) throw new Error(`revoked token → ${r.status()}`);
});

// ---------------------------------------------------------------------------
// AI Analyst (Phase 6)
// ---------------------------------------------------------------------------

const lastAnswer = () => page.locator("[data-testid=analyst-answer]").last();
async function askAnalystUI(q, turnsBefore) {
  await page.fill("[data-testid=analyst-input]", q);
  await page.click("[data-testid=analyst-submit]");
  await page.waitForFunction((n) => document.querySelectorAll("[data-testid=analyst-answer]").length > n, turnsBefore, { timeout: 60000 });
  await page.waitForLoadState("networkidle").catch(() => {});
}
let analystConversation = "";

await step("analyst: page shows modes, examples and the question box", async () => {
  await page.goto(`${BASE}/analyst`);
  await page.locator("main h1", { hasText: "AI Analyst" }).waitFor({ timeout: 20000 });
  const modes = await page.locator("[data-testid=analyst-mode] option").count();
  if (modes !== 11) throw new Error(`expected 11 modes, got ${modes}`);
  if ((await page.locator("[data-testid=analyst-examples] button").count()) < 4) throw new Error("no example questions");
  await assertCleanText("analyst");
  await shot("analyst-empty");
});

await step("analyst: portfolio question answers from the user's own products with provenance", async () => {
  await askAnalystUI("What should I sell this month?", 0);
  const a = lastAnswer();
  if ((await a.getAttribute("data-intent")) !== "TOP_OPPORTUNITIES") throw new Error(`intent ${await a.getAttribute("data-intent")}`);
  await page.waitForURL(/\/analyst\?c=/, { timeout: 20000 });
  analystConversation = new URL(page.url()).searchParams.get("c") ?? "";
  if (!analystConversation) throw new Error("conversation not stored");
  await assertCleanText("analyst answer");
  await shot("analyst-portfolio");
});

await step("analyst: product question from the product page — verdict, confidence factors, evidence cards", async () => {
  await page.goto(productUrl);
  await page.locator("[data-testid=ask-analyst]").click();
  await page.waitForURL(/\/analyst\?product=/, { timeout: 20000 });
  await page.locator("[data-testid=analyst-context-product]").waitFor({ timeout: 20000 });
  await askAnalystUI("Should I sell this product?", 0);
  const a = lastAnswer();
  await a.locator("[data-testid=analyst-verdict]").waitFor({ timeout: 10000 });
  const verdict = (await a.locator("[data-testid=analyst-verdict]").innerText()).trim();
  if (!["SELL", "WATCH", "RESEARCH REQUIRED", "AVOID"].includes(verdict)) throw new Error(`verdict ${verdict}`);
  // demo product: never a real SELL, and its evidence is labelled DEMO DATA
  if (verdict === "SELL") throw new Error("demo data produced a SELL verdict");
  await a.locator("[data-testid=analyst-evidence] summary").click().catch(() => {});
  const cards = a.locator("[data-testid=evidence-card]");
  if ((await cards.count()) < 3) throw new Error("too few evidence cards");
  const provs = await cards.evaluateAll((els) => [...new Set(els.map((e) => e.getAttribute("data-provenance")))]);
  if (!provs.includes("DEMO") && !provs.includes("INFERRED")) throw new Error(`provenance ${provs}`);
  await a.locator("[data-testid=analyst-confidence-details] summary").click();
  if (!/Starting point/.test(await a.locator("[data-testid=analyst-confidence-details]").innerText())) throw new Error("confidence factors not shown");
  await assertCleanText("analyst product answer");
  await shot("analyst-product");
});

await step("analyst: follow-up keeps context and the conversation survives a reload", async () => {
  await askAnalystUI("Why?", 1);
  const why = lastAnswer();
  if ((await why.getAttribute("data-intent")) !== "EXPLAIN_VERDICT") throw new Error(`intent ${await why.getAttribute("data-intent")}`);
  await page.reload();
  await page.locator("[data-testid=analyst-turn]").nth(1).waitFor({ timeout: 20000 });
  if ((await page.locator("[data-testid=analyst-turn]").count()) !== 2) throw new Error("turns not restored after reload");
});

await step("analyst: refuses to invent sales figures (UNAVAILABLE, no numbers made up)", async () => {
  const before = await page.locator("[data-testid=analyst-answer]").count();
  await askAnalystUI("Exactly how many units did this sell on Amazon last month?", before);
  const u = lastAnswer().locator("[data-testid=analyst-unavailable]");
  await u.waitFor({ timeout: 10000 });
  if (!/never|unavailable|UNAVAILABLE/.test(await u.innerText())) throw new Error("no unavailable statement");
});

await step("analyst: SEASONAL ANALYST mode answers with timing, not demand", async () => {
  await page.goto(`${BASE}/analyst`);
  await page.selectOption("[data-testid=analyst-mode]", "SEASONAL");
  await askAnalystUI("What should I prepare for next?", 0);
  const a = lastAnswer();
  if ((await a.getAttribute("data-intent")) !== "SEASONAL") throw new Error(`intent ${await a.getAttribute("data-intent")}`);
  if (!/timing, not demand/i.test(await a.innerText())) throw new Error("seasonal caveat missing");
});

await step("analyst: tools API + another user can't read this conversation", async () => {
  const r = await page.request.post(`${BASE}/api/analyst`, { data: { tool: "getSeasonalOpportunities", input: { view: "NEXT_60" } } });
  if (!r.ok()) throw new Error(`tool HTTP ${r.status()}`);
  const body = await r.json();
  if (!Array.isArray(body.data?.windows) || !Array.isArray(body.evidence)) throw new Error("unexpected tool payload");
  const other = await pwRequest.newContext({ baseURL: BASE });
  const su = await other.post(`${BASE}/api/auth/signup`, { data: { email: `e2e-other-${Date.now()}@example.com`, password: "correct-horse-battery" } });
  if (!su.ok()) throw new Error(`second signup HTTP ${su.status()}`);
  const peek = await other.get(`${BASE}/api/analyst/conversations/${analystConversation}`);
  const list = await (await other.get(`${BASE}/api/analyst/conversations`)).json();
  await other.dispose();
  if (peek.status() !== 404) throw new Error(`other user got ${peek.status()}`);
  if (list.conversations.some((c) => c.id === analystConversation)) throw new Error("conversation leaked into another user's list");
});

// ---------------------------------------------------------------------------
// Multi-agent intelligence (Phase 7)
// ---------------------------------------------------------------------------
let agentRunId = "";

await step("agents: page explains read-only agents and offers examples", async () => {
  await page.goto(`${BASE}/agents`);
  await page.locator("[data-testid=agents-objective]").waitFor({ timeout: 20000 });
  await page.locator("[data-testid=agents-empty]").waitFor({ timeout: 10000 });
  if (!/never buy, order, change listings/i.test(await page.locator("[data-testid=agents-form]").innerText())) throw new Error("permission notice missing");
  await assertCleanText("agents");
  await shot("agents-empty");
});

await step("agents: run from the product page — selected agents, statuses, audit and a core verdict", async () => {
  await page.goto(productUrl);
  await page.locator("[data-testid=run-agents]").click();
  await page.waitForURL(/\/agents\?product=/, { timeout: 20000 });
  await page.locator("[data-testid=agents-context]").waitFor({ timeout: 20000 });
  await page.click("[data-testid=agents-run]");
  await page.locator("[data-testid=agent-run]").waitFor({ timeout: 90000 });
  await page.waitForURL(/\/agents\?run=/, { timeout: 20000 });
  agentRunId = new URL(page.url()).searchParams.get("run") ?? "";
  if (!agentRunId) throw new Error("run not stored");
  const roles = await page.locator("[data-testid=agent-card]").evaluateAll((els) => els.map((e) => e.getAttribute("data-role")));
  for (const r of ["PRODUCT_HUNTER", "MARKET_ANALYST", "PROFIT_ANALYST", "RISK_ANALYST", "EVIDENCE_AUDITOR"]) if (!roles.includes(r)) throw new Error(`${r} did not run (${roles.join(", ")})`);
  const skipped = await page.locator("[data-testid=skipped-agents] li").evaluateAll((els) => els.map((e) => e.getAttribute("data-role")));
  for (const r of skipped) if (roles.includes(r)) throw new Error(`${r} shown as both run and skipped`);
  if (roles.length + skipped.length !== 12) throw new Error(`agents unaccounted for: ${roles.length} ran + ${skipped.length} skipped`);
  await page.locator("[data-testid=audit-panel]").waitFor({ timeout: 10000 });
  const verdict = await page.locator("[data-testid=core-verdict]").getAttribute("data-verdict");
  if (!verdict) throw new Error("no core verdict");
  await page.locator("[data-testid=agent-card]").first().locator("summary").click();
  await page.locator("[data-testid=agent-access]").first().waitFor({ timeout: 5000 });
  await assertCleanText("agents run");
  await shot("agents-run");
});

await step("agents: a run survives a reload; portfolio objective runs in waves", async () => {
  await page.reload();
  await page.locator("[data-testid=agent-run]").waitFor({ timeout: 20000 });
  await page.goto(`${BASE}/agents`);
  await page.fill("[data-testid=agents-objective]", "What should I sell this month?");
  await page.click("[data-testid=agents-run]");
  await page.locator("[data-testid=agent-run]").waitFor({ timeout: 90000 });
  const lead = await page.locator('[data-testid=agent-card][data-wave="1"]').first().getAttribute("data-role");
  if (lead !== "PRODUCT_HUNTER") throw new Error(`lead was ${lead}`);
  // the list refreshes from the server after the run is stored
  await page.waitForFunction(() => document.querySelectorAll("[data-testid=agents-runs] li").length >= 2, null, { timeout: 20000 }).catch(() => {});
  if ((await page.locator("[data-testid=agents-runs] li").count()) < 2) throw new Error("previous runs not listed");
  await assertCleanText("agents portfolio");
  await shot("agents-portfolio");
});

await step("agents: catalogue lists forbidden actions + another user can't read this run", async () => {
  const cat = await (await page.request.get(`${BASE}/api/agents`)).json();
  if (!cat.agents?.some((a) => a.role === "EVIDENCE_AUDITOR")) throw new Error("catalogue missing auditor");
  if (!cat.forbidden?.some((f) => f.capability === "purchase")) throw new Error("forbidden actions not listed");
  const other = await pwRequest.newContext({ baseURL: BASE });
  const su = await other.post(`${BASE}/api/auth/signup`, { data: { email: `e2e-agents-${Date.now()}@example.com`, password: "correct-horse-battery" } });
  if (!su.ok()) throw new Error(`second signup HTTP ${su.status()}`);
  const peek = await other.get(`${BASE}/api/agents/runs/${agentRunId}`);
  const list = await (await other.get(`${BASE}/api/agents/runs`)).json();
  const del = await other.delete(`${BASE}/api/agents/runs/${agentRunId}`);
  await other.dispose();
  if (peek.status() !== 404) throw new Error(`other user got ${peek.status()}`);
  if (del.status() !== 404) throw new Error(`other user delete got ${del.status()}`);
  if (list.runs.some((r) => r.id === agentRunId)) throw new Error("run leaked into another user's list");
});

const PAGES = [
  ["/dashboard", "Command Center"],
  ["/signals", "Signals"],
  ["/analyse", "Analyse Product"],
  ["/scanner", "Scanner"],
  ["/competitors", "Competitors"],
  ["/pulse", "Market Pulse"],
  ["/analyst", "AI Analyst"],
  ["/agents", "Multi-Agent"],
  ["/data", "Data Inbox"],
  ["/companion", "Browser Companion"],
  ["/sellers", "Seller Intelligence"],
  ["/seasonal", "Seasonal Intelligence"],
  ["/discover", "Opportunity Radar"],
  ["/watchlist", "Watchlist"],
  ["/alerts", "Alerts"],
  ["/history", "History"],
  ["/settings", "Settings"],
  ["/supplier-match", "Supplier Match"],
  ["/sniper", "Product Sniper"],
  ["/actions", "Action Queue"],
  ["/studio/listing", "Listing Studio"],
  ["/studio/creative", "Creative Studio"],
  ["/autopsy", "Product Autopsy"],
  ["/calculator", "Profit Intelligence"],
];

for (const [href, label] of PAGES) {
  await step(`sidebar → ${label}`, async () => {
    await page.goto(`${BASE}/dashboard`);
    await page.locator("aside").getByRole("link", { name: label, exact: true }).first().click();
    await page.waitForURL(`**${href}`, { timeout: 20000 });
    await page.locator("main h1").first().waitFor({ timeout: 20000 });
    await page.waitForLoadState("networkidle").catch(() => {});
    await assertCleanText(href);
    await shot(`page${href.replace(/\//g, "-")}`);
  });
}

await step("unknown route shows 404 page", async () => {
  const r = await page.goto(`${BASE}/definitely-not-a-page`);
  if (r?.status() !== 404) throw new Error(`expected 404, got ${r?.status()}`);
});

await step("mobile nav opens and navigates", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/dashboard`);
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Watchlist", exact: true }).click();
  await page.waitForURL("**/watchlist", { timeout: 20000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 2) throw new Error(`horizontal overflow of ${overflow}px at 390px`);
  await shot("mobile-watchlist");
});

await step("mobile product page has no horizontal overflow", async () => {
  await page.goto(productUrl);
  await page.getByText("Competitor listings", { exact: true }).first().waitFor({ timeout: 20000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 2) throw new Error(`horizontal overflow of ${overflow}px at 390px`);
  await shot("mobile-product");
});

await step("mobile analyst conversation has no horizontal overflow", async () => {
  await page.goto(`${BASE}/analyst?c=${analystConversation}`);
  await page.locator("[data-testid=analyst-turn]").first().waitFor({ timeout: 20000 });
  await page.waitForLoadState("networkidle").catch(() => {});
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 2) throw new Error(`horizontal overflow of ${overflow}px at 390px`);
  await shot("mobile-analyst");
});

await step("mobile multi-agent run has no horizontal overflow", async () => {
  await page.goto(`${BASE}/agents?run=${agentRunId}`);
  await page.locator("[data-testid=agent-run]").waitFor({ timeout: 20000 });
  await page.locator("[data-testid=agent-card]").first().locator("summary").click();
  await page.waitForLoadState("networkidle").catch(() => {});
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 2) throw new Error(`horizontal overflow of ${overflow}px at 390px`);
  await shot("mobile-agents");
  await page.setViewportSize({ width: 1440, height: 900 });
});

await step("alerts: pause then delete the rule", async () => {
  await page.goto(`${BASE}/alerts`);
  await page.getByRole("switch", { name: "Alert active" }).first().click();
  await page.waitForTimeout(800);
  await page.getByRole("button", { name: "Delete alert" }).first().click();
  await page.getByText("No alert rules").waitFor({ timeout: 15000 });
});

await step("watchlist: refresh then remove", async () => {
  await page.goto(`${BASE}/watchlist`);
  await page.getByRole("button", { name: "Refresh", exact: true }).first().click();
  await page.getByText("Refreshed", { exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: "Remove from watchlist" }).first().click();
  await page.getByText("Your watchlist is empty").waitFor({ timeout: 15000 });
});

await step("sign out", async () => {
  await page.goto(`${BASE}/dashboard`);
  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.waitForURL("**/login", { timeout: 20000 });
  await page.goto(`${BASE}/dashboard`);
  await page.waitForURL("**/login**", { timeout: 20000 });
});

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} steps passed`);
if (problems.length) {
  console.log(`\n${problems.length} browser problem(s):`);
  for (const p of [...new Set(problems)]) console.log(`  - ${p}`);
}
fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ results, problems: problemDetails }, null, 2));
process.exit(failed.length || problems.length ? 1 : 0);
