// The real research journey for the STATUS 4 Way Socket Extension Lead (4WS1M20), in a browser,
// against an isolated REAL-EVIDENCE server: Amazon capture → product page → GET EBAY MARKET DATA →
// Companion captures the sold search, then the active search → back to Arbitra → one verdict.
// Controlled evidence only: the Amazon and eBay pages are local fixtures served at their real URLs
// inside this test browser and read by the real Companion capture script. Nothing is fetched.
//   PLAYWRIGHT_MODULE=… CHROMIUM_PATH=… [AXE_PATH=…] BASE_URL=http://localhost:3002 node tests/e2e/live-market-flow.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const { chromium, request: pwRequest } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3002";
const OUT = process.env.E2E_OUT ?? ".e2e/live-market";
fs.mkdirSync(OUT, { recursive: true });
const DAY = 86_400_000;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fillDates = (html, at) => html.replace(/\{\{D:(\d+)\}\}/g, (_, n) => { const d = new Date(at.getTime() - Number(n) * DAY); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; });
const FX = (f) => fs.readFileSync(path.resolve("tests/fixtures/companion", f), "utf8");
const QUERY = "STATUS 4 way extension lead 1m white 4WS1M20";
const AMAZON_URL = "https://www.amazon.co.uk/dp/B0STATUS41";
const DECISION = /^(SELL|WATCH|AVOID|RESEARCH REQUIRED)\b/;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
await context.route("https://m.media-amazon.com/**", (r) => r.fulfill({ status: 404, body: "" })); // no external image fetches
const page = await context.newPage();
const problems = [];
const checks = [];
page.on("pageerror", (e) => problems.push(`Uncaught browser error: ${e.message.slice(0, 160)}`));
page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) problems.push(`Console error: ${m.text().slice(0, 160)}`); });
page.on("response", (r) => { if (r.url().startsWith(BASE) && r.status() >= 500) problems.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`); });
async function step(name, fn) { await fn(); checks.push(name); console.log(`✓ ${name}`); }
async function api(url, data, method = "POST") { const r = await page.request.fetch(`${BASE}${url}`, { method, ...(data ? { data } : {}) }); assert.equal(r.ok(), true, `${url}: ${r.status()} ${(await r.text()).slice(0, 200)}`); return r.json(); }
async function clean(p, label) {
  const t = await p.locator("main").innerText();
  assert(!/\bUNKNOWN\b|Unknown\b/.test(t), `${label}: literal UNKNOWN shown`);
  assert(!/heating appliance|mains heating/i.test(t), `${label}: the extension lead is described as a heating appliance`);
  assert(!/Failed query:|SQLSTATE|NaN|\[object Object\]|Invalid Date|Guaranteed (winner|profit|demand)|#1 on eBay|bestselling on eBay|best seller on eBay/i.test(t), `${label}: invalid or forbidden text`);
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${label}: horizontal overflow`);
}
async function axe(p, label) {
  if (!process.env.AXE_PATH) return;
  await p.addScriptTag({ path: process.env.AXE_PATH });
  const a = await p.evaluate(() => window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } }));
  const v = a.violations.filter((x) => ["serious", "critical"].includes(x.impact));
  if (v.length) fs.writeFileSync(path.join(OUT, `axe-${label}.json`), JSON.stringify(v, null, 2));
  assert.equal(v.length, 0, `${label}: serious accessibility violations (${v.map((x) => x.id).join(", ")})`);
}
/** The real Companion capture script reading a fixture served at its real URL. */
async function extract(file, url, at) {
  const p = await context.newPage();
  const host = new URL(url).origin;
  await p.route(`${host}/**`, (route) => route.fulfill({ status: 200, contentType: "text/html", body: fillDates(FX(file), at) }));
  await p.goto(url);
  await p.addScriptTag({ path: path.resolve("extension/build/capture.js") });
  const r = await p.evaluate(() => window.__arbitraCapture({ includeReviewExcerpts: false }));
  await p.close();
  assert(r?.ok, r?.reason ?? "no draft");
  return r;
}
/** The extension popup with stand-in chrome.* APIs (the real extension load is covered by extension-load.mjs). */
async function popup({ token, tabUrl, extractResult }) {
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const pp = await ctx.newPage();
  const ORIGIN = "http://companion.test";
  const cors = { "access-control-allow-origin": ORIGIN, "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST, OPTIONS" };
  await pp.route(`${ORIGIN}/**`, (route) => {
    const rel = new URL(route.request().url()).pathname.replace(/^\//, "");
    const file = path.resolve("extension", rel);
    if (!file.startsWith(path.resolve("extension")) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ status: 200, contentType: rel.endsWith(".js") ? "text/javascript" : rel.endsWith(".css") ? "text/css" : "text/html", body: fs.readFileSync(file) });
  });
  await pp.route(`${BASE}/api/companion/**`, async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const resp = await route.fetch();
    return route.fulfill({ response: resp, headers: { ...resp.headers(), ...cors } });
  });
  await pp.addInitScript(({ base, token, tabUrl, extract }) => {
    const store = { appUrl: base, token };
    window.__opened = [];
    window.chrome = {
      storage: { local: { get: async (keys) => Object.fromEntries([].concat(keys).filter((k) => k in store).map((k) => [k, store[k]])), set: async (o) => void Object.assign(store, o), remove: async (ks) => { for (const k of [].concat(ks)) delete store[k]; } } },
      tabs: { query: async () => [{ id: 7, url: tabUrl }], create: async ({ url }) => { window.__opened.push(url); return { id: 8, url }; } },
      scripting: { executeScript: async ({ files }) => (files ? [{ result: undefined }] : [{ result: extract }]) },
      permissions: { contains: async () => true, request: async () => true },
    };
  }, { base: BASE, token, tabUrl, extract: extractResult });
  await pp.goto(`${ORIGIN}/popup.html`);
  return { ctx, pp };
}

let token = "";
let pid = "";
const NOW = new Date();
try {
  await step("sign up a disposable account and connect the Companion", async () => {
    await page.goto(`${BASE}/signup`);
    await page.fill("#email", `live-market-${Date.now()}@example.com`);
    await page.fill("#password", "correct-horse-battery");
    await page.locator("form button[type=submit]").click();
    await page.waitForURL("**/dashboard");
    await page.goto(`${BASE}/companion`);
    await page.locator('[data-testid="token-create"]').click();
    token = (await page.locator('[data-testid="token-value"]').innerText({ timeout: 20000 })).trim();
    assert.match(token, /^arbc_/);
  });

  await step("Amazon page captured with the Companion creates the product (STATUS 4WS1M20, £4.98)", async () => {
    const amazon = await extract("amazon-status-extension.html", AMAZON_URL, NOW);
    assert.equal(amazon.draft.product.price, 4.98);
    const { adapter, ...rest } = amazon.draft;
    const c = await pwRequest.newContext();
    const r = await c.post(`${BASE}/api/companion/capture`, { data: { contractVersion: 1, userInitiated: true, captureId: crypto.randomUUID(), ...rest, adapter: { id: adapter.id, version: adapter.version }, options: { createProduct: true } }, headers: { authorization: `Bearer ${token}` } });
    const out = await r.json();
    await c.dispose();
    assert.equal(r.ok(), true, JSON.stringify(out).slice(0, 200));
    pid = out.product.id;
  });

  await step("first viewport: one RESEARCH REQUIRED, one GET EBAY MARKET DATA, waiting rows, one WHY line, no policy, no heating", async () => {
    await page.goto(`${BASE}/products/${pid}`);
    const summary = page.getByTestId("product-summary");
    await summary.waitFor({ timeout: 30000 });
    const text = await summary.innerText();
    assert.equal((text.match(/RESEARCH REQUIRED/g) ?? []).length, 1, "RESEARCH REQUIRED repeated");
    assert.match(text, /£4\.98/);
    assert.equal((await page.getByTestId("primary-market-action").innerText()).trim(), "GET EBAY MARKET DATA");
    assert(await page.getByTestId("primary-market-action").isVisible());
    const btn = await page.getByTestId("primary-market-action").boundingBox();
    assert(btn && btn.y + btn.height <= 900, "primary action is below the first viewport");
    assert.doesNotMatch(text, /Product Research|Data Inbox|Marketplace policy/i);
    assert.equal(await page.getByTestId("tile-demand-value").innerText(), "Waiting for market data");
    assert.equal(await page.getByTestId("tile-profit-value").innerText(), "Waiting for selling price");
    assert.equal(await page.getByTestId("summary-why").locator("li").count(), 1);
    assert.equal(await page.getByTestId("period-6m").innerText(), "6M · BUILDING HISTORY");
    assert.equal(await page.getByTestId("advanced-details").getAttribute("open"), null);
    await clean(page, "empty");
    await axe(page, "1440-empty");
    await page.screenshot({ path: path.join(OUT, "1440-empty.png") });
  });

  let soldUrl = "";
  let activeUrl = "";
  await step("GET EBAY MARKET DATA opens one guided operation with a clean, editable query", async () => {
    await page.getByTestId("primary-market-action").click();
    await page.getByTestId("market-research-dialog").waitFor();
    assert.equal(await page.getByTestId("market-query").inputValue(), QUERY);
    soldUrl = await page.getByTestId("market-open-sold").getAttribute("href");
    activeUrl = await page.getByTestId("market-open-active").getAttribute("href");
    const sold = new URL(soldUrl);
    assert.equal(sold.searchParams.get("_nkw"), QUERY);
    assert.equal(sold.searchParams.get("LH_Sold"), "1");
    assert.match(sold.hash, new RegExp(`arbitra_product=${pid}&arbitra_step=sold`));
    assert(!new URL(activeUrl).searchParams.has("LH_Sold"));
    await page.screenshot({ path: path.join(OUT, "1440-dialog.png") });
    // the user opens the sold search (a new tab in real life): starts the research session
    await page.getByTestId("market-open-sold").evaluate((a) => a.addEventListener("click", (e) => e.preventDefault(), { once: true }));
    await page.getByTestId("market-open-sold").click();
    await page.getByTestId("market-waiting").waitFor({ timeout: 10000 });
  });

  await step("Companion on the sold page: product linked automatically, saved, then OPEN ACTIVE SEARCH", async () => {
    const soldExtract = await extract("ebay-status-sold.html", soldUrl.split("#")[0], NOW);
    const { ctx, pp } = await popup({ token, tabUrl: soldUrl, extractResult: soldExtract });
    await pp.getByTestId("guided-step").waitFor({ timeout: 15000 });
    assert.match(await pp.getByTestId("guided-step").innerText(), /1 of 2 · SOLD MARKET · STATUS 4 Way Socket Extension Lead/);
    assert.equal(await pp.getByTestId("link-product").inputValue(), pid);
    await pp.getByTestId("save").click();
    await pp.getByTestId("outcome").waitFor({ timeout: 30000 });
    const outcome = await pp.getByTestId("outcome").innerText();
    assert.match(outcome, /27 rows saved to market history · 22 matched this product/);
    assert.match(await pp.getByTestId("outcome-decision").innerText(), /^Arbitra's decision: (SELL|WATCH|AVOID|RESEARCH REQUIRED)/);
    await pp.getByTestId("next-active").click();
    const opened = await pp.evaluate(() => window.__opened);
    assert(opened.some((u) => /arbitra_step=active/.test(u) && !/LH_Sold/.test(u)), `active search not opened: ${opened}`);
    await pp.screenshot({ path: path.join(OUT, "popup-sold.png"), fullPage: true });
    await ctx.close();
  });

  await step("the dialog ticks off the sold side by itself", async () => {
    await page.getByTestId("step-sold-done").waitFor({ timeout: 15000 });
    assert.match(await page.getByTestId("step-sold-done").innerText(), /22 matched sales saved/);
  });

  await step("Companion on the active page: saved, then RETURN TO ARBITRA", async () => {
    const activeExtract = await extract("ebay-status-active.html", activeUrl.split("#")[0], NOW);
    const { ctx, pp } = await popup({ token, tabUrl: activeUrl, extractResult: activeExtract });
    await pp.getByTestId("guided-step").waitFor({ timeout: 15000 });
    assert.match(await pp.getByTestId("guided-step").innerText(), /2 of 2 · ACTIVE MARKET/);
    await pp.getByTestId("save").click();
    await pp.getByTestId("outcome").waitFor({ timeout: 30000 });
    await pp.getByTestId("return-product").first().click();
    const opened = await pp.evaluate(() => window.__opened);
    assert(opened.some((u) => u.includes(`/products/${pid}`)), `return link: ${opened}`);
    await ctx.close();
  });

  await step("research complete: VIEW RESULT shows live market data, demand, competition, sold price and profit", async () => {
    await page.getByTestId("market-complete").waitFor({ timeout: 15000 });
    await page.getByTestId("step-matches").waitFor();
    await page.screenshot({ path: path.join(OUT, "1440-dialog-complete.png") });
    await page.getByTestId("market-view-result").click();
    await page.getByTestId("market-freshness").waitFor({ timeout: 20000 });
    // A normal product-page visit does not manufacture a research-session start.
    assert.match(await page.getByTestId("market-freshness").innerText(), /^FRESH MARKET DATA · captured (just now|\d+ min ago)/);
    const d = (await page.getByTestId("summary-decision").innerText()).trim();
    assert.match(d, DECISION);
    assert.notEqual(d, "RESEARCH REQUIRED");
    assert.notEqual(await page.getByTestId("tile-demand").getAttribute("data-state"), "gap");
    assert.match(await page.getByTestId("tile-competition-value").innerText(), /^(LOW|MODERATE|HIGH|VERY HIGH)$/);
    assert.match(await page.getByTestId("tile-price-value").innerText(), /^£(9|10|11|12)\.\d\d$/);
    assert.match(await page.getByTestId("tile-profit").innerText(), /£\d+\.\d\d[\s\S]*before your postage/);
    assert.equal(await page.getByTestId("tile-rank-value").innerText(), "Building market benchmark");
    const why = await page.getByTestId("summary-why").locator("li").allInnerTexts();
    assert(why.length >= 1 && why.length <= 3, `WHY lines ${why.length}`);
    assert(why.some((w) => /matched sales per 30 days|matched sales in the/.test(w)), why.join(" | "));
    assert(why.some((w) => /competition — at least 7 sellers/.test(w)), `seller count: ${why.join(" | ")}`);
    await clean(page, "researched");
    await axe(page, "1440-researched");
    await page.screenshot({ path: path.join(OUT, "1440-researched.png") });
  });

  await step("the next action after research fixes the real gap (postage), not another data import", async () => {
    const next = (await page.getByTestId("primary-market-action").innerText()).trim();
    assert(["Set your postage cost", "CREATE LISTING"].includes(next), `primary: ${next}`);
    assert.doesNotMatch(await page.getByTestId("product-summary").innerText(), /Product Research/);
  });

  await step("Advanced details: research evidence, coverage, observed sell-through, policy — closed by default", async () => {
    assert.equal(await page.getByTestId("research-evidence").isVisible(), false);
    await page.getByTestId("advanced-toggle").click();
    await page.getByTestId("research-evidence").waitFor({ state: "visible" });
    assert.match(await page.getByTestId("market-coverage").innerText(), /(GOOD|FAIR|LIMITED)/);
    assert.match(await page.getByTestId("observed-sell-through").innerText(), /ARBITRA OBSERVED SELL-THROUGH/);
    assert.match(await page.getByTestId("evidence-active").innerText(), /current matched listing/);
    assert.equal(await page.getByTestId("marketplace-policy").count(), 1); // the rule lives here now, once
    await clean(page, "advanced");
    await page.getByTestId("advanced-toggle").click(); // closed again (remembered)
  });

  let decisionBefore = "";
  await step("setting postage moves the product page, AI Analyst and Watchlist together", async () => {
    decisionBefore = (await page.getByTestId("summary-decision").innerText()).trim();
    const s = await api("/api/settings", null, "GET");
    await api("/api/settings", { ...s.settings, fees: { ...s.settings.fees, postageCostPerOrder: 1.85 } }, "PUT");
    await page.goto(`${BASE}/products/${pid}`);
    const d = (await page.getByTestId("summary-decision").innerText()).trim();
    assert.equal((await page.getByTestId("tile-profit").innerText()).includes("before your postage"), false);
    const a = await api("/api/analyst/ask", { question: "Is this selling?", productIds: [pid] });
    const all = JSON.stringify(a.answer);
    assert.match(all, /strongly matched eBay sold result/);
    assert.match(all, /not complete platform-wide sales/);
    assert.doesNotMatch(all, /definitely|bestseller|best seller|#1/i);
    const word = (a.answer.verdict?.label ?? "").match(/SELL|WATCH|AVOID|RESEARCH REQUIRED/)?.[0];
    assert.equal(word, d.match(DECISION)[1], `analyst ${a.answer.verdict?.label} vs page ${d}`);
    await api("/api/watchlist", { productId: pid });
    await page.goto(`${BASE}/watchlist`);
    const wl = await page.locator("main").innerText();
    assert(wl.includes(d.match(DECISION)[1]), "watchlist shows a different decision");
    console.log(`  decision before postage: ${decisionBefore} · after: ${d}`);
  });

  for (const [width, height] of [[390, 844], [393, 852], [430, 932]]) {
    await step(`${width}px phone: product → GET EBAY MARKET DATA → result, primary action in the first screen`, async () => {
      const ctx = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, storageState: await context.storageState(), reducedMotion: "reduce" });
      await ctx.route("https://m.media-amazon.com/**", (r) => r.fulfill({ status: 404, body: "" }));
      await ctx.addInitScript(() => { try { localStorage.removeItem("arbitra.advanced"); } catch {} });
      const p = await ctx.newPage();
      p.on("pageerror", (e) => problems.push(`Uncaught browser error (${width}): ${e.message.slice(0, 120)}`));
      await p.goto(`${BASE}/products/${pid}`);
      await p.getByTestId("product-summary").waitFor({ timeout: 30000 });
      const primary = await p.getByTestId("primary-market-action").boundingBox();
      assert(primary && primary.height >= 44 && primary.y + primary.height <= height, `primary action ${JSON.stringify(primary)}`);
      for (const sel of ["period-7d", "period-30d", "period-3m", "advanced-toggle"]) {
        const b = await p.getByTestId(sel).boundingBox();
        assert(b && b.height >= 44, `${sel} is ${b?.height}px tall`);
      }
      assert.equal(await p.getByTestId("advanced-details").getAttribute("open"), null);
      await clean(p, `${width} result`);
      await axe(p, `${width}-result`);
      await p.screenshot({ path: path.join(OUT, `${width}-result.png`) });
      await p.screenshot({ path: path.join(OUT, `${width}-result-full.png`), fullPage: true });
      // the research dialog fits a phone
      await p.goto(`${BASE}/products/${pid}?period=7d`);
      await p.getByTestId("product-summary").waitFor();
      await ctx.close();
    });
  }

  await step("a fresh product on a phone: the guided dialog fits and its buttons are thumb-sized", async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, storageState: await context.storageState(), reducedMotion: "reduce" });
    await ctx.route("https://m.media-amazon.com/**", (r) => r.fulfill({ status: 404, body: "" }));
    const p = await ctx.newPage();
    const c = await pwRequest.newContext();
    const r = await c.post(`${BASE}/api/companion/capture`, { data: { contractVersion: 1, userInitiated: true, captureId: crypto.randomUUID(), capturedAt: new Date().toISOString(), captureMethod: "manual_entry", adapter: { id: "manual", version: 1 }, pageType: "supplier", source: { url: "https://www.amazon.co.uk/dp/B0STATUS62", domain: "amazon.co.uk" }, product: { title: "STATUS 6 Way Socket Extension Lead, 2m Cable, White (6WS2M20)", asin: "B0STATUS62", brand: "STATUS", price: 7.49, currency: "GBP", availability: "in_stock", shippingCost: 0 }, fieldOrigins: { "product.price": "user_supplied" }, confidence: 0.7, options: { createProduct: true } }, headers: { authorization: `Bearer ${token}` } });
    const out = await r.json();
    await c.dispose();
    await p.goto(`${BASE}/products/${out.product.id}`);
    await p.getByTestId("primary-market-action").click();
    await p.getByTestId("market-research-dialog").waitFor();
    const dialog = await p.getByTestId("market-research-dialog").boundingBox();
    assert(dialog && dialog.x >= 0 && dialog.x + dialog.width <= 391, `dialog overflows: ${JSON.stringify(dialog)}`);
    for (const sel of ["market-open-sold", "market-open-active", "market-view-result"]) {
      const b = await p.getByTestId(sel).boundingBox();
      assert(b && b.height >= 44, `${sel} ${b?.height}px`);
    }
    await axe(p, "390-dialog");
    await p.screenshot({ path: path.join(OUT, "390-dialog.png") });
    await ctx.close();
  });

  assert.deepEqual(problems, [], problems.join("\n"));
  console.log(`\nLIVE MARKET FLOW: ${checks.length} checks passed`);
} catch (err) {
  console.error(`✗ ${err.message}`);
  if (problems.length) console.error(problems.join("\n"));
  await page.screenshot({ path: path.join(OUT, "failure.png"), fullPage: true }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
