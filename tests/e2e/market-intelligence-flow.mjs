// Market intelligence end to end in a real browser against an isolated REAL-EVIDENCE server.
// Controlled evidence only: the eBay pages are local fixtures for a FICTIONAL brand ("Fabrizo"),
// served at eBay URLs inside this test browser and read by the real Companion capture script.
// Nothing is fetched from eBay. Usage:
//   PLAYWRIGHT_MODULE=… CHROMIUM_PATH=… [AXE_PATH=…] BASE_URL=http://localhost:3002 node tests/e2e/market-intelligence-flow.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const { chromium, request: pwRequest } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3002";
const OUT = process.env.E2E_OUT ?? ".e2e/market";
fs.mkdirSync(OUT, { recursive: true });
const DAY = 86_400_000;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fillDates = (html, at) => html.replace(/\{\{D:(\d+)\}\}/g, (_, n) => { const d = new Date(at.getTime() - Number(n) * DAY); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; });
const FX = (f) => fs.readFileSync(path.resolve("tests/fixtures/companion", f), "utf8");
const SOLD_URL = "https://www.ebay.co.uk/sch/i.html?_nkw=fabrizo+fz026+lint+remover&LH_Sold=1&LH_Complete=1&_sop=13";
const ACTIVE_URL = "https://www.ebay.co.uk/sch/i.html?_nkw=fabrizo+fz026+lint+remover";
const DECISION = /^(SELL|WATCH|AVOID|RESEARCH REQUIRED)\b/;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
const page = await context.newPage();
const problems = [];
const checks = [];
page.on("pageerror", (e) => problems.push(`Uncaught browser error: ${e.message.slice(0, 120)}`));
page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource.*status of 4\d\d/.test(m.text())) problems.push(`Console error: ${m.text().slice(0, 160)}`); });
page.on("response", (r) => { if (r.url().startsWith(BASE) && r.status() >= 500) problems.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`); });
async function step(name, fn) { await fn(); checks.push(name); console.log(`✓ ${name}`); }
async function api(url, data, method = "POST") { const r = await page.request.fetch(`${BASE}${url}`, { method, ...(data ? { data } : {}) }); assert.equal(r.ok(), true, `${url}: ${r.status()} ${(await r.text()).slice(0, 200)}`); return r.json(); }
async function clean(p = page, label = "") {
  const t = await p.locator("main").innerText();
  assert(!/\bUNKNOWN\b|Unknown\b/.test(t), `${label}: literal UNKNOWN shown: …${t.match(/.{0,60}\b(UNKNOWN|Unknown)\b.{0,40}/)?.[0]}…`);
  assert(!/Failed query:|SQLSTATE|relation .+ does not exist|NaN|\[object Object\]|Invalid Date|Guaranteed (winner|profit|demand)|#1 on eBay/.test(t), `${label}: invalid or forbidden text`);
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

/** The real Companion capture script on a fixture served at an eBay URL. */
async function extract(file, url, at) {
  const p = await context.newPage();
  await p.route("https://www.ebay.co.uk/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: fillDates(FX(file), at) }));
  await p.goto(url);
  await p.addScriptTag({ path: path.resolve("extension/build/capture.js") });
  const r = await p.evaluate(() => window.__arbitraCapture({ includeReviewExcerpts: false }));
  await p.close();
  assert(r?.ok, r?.reason ?? "no draft");
  r.draft.capturedAt = at.toISOString(); // a capture taken on that day (controlled history)
  return r.draft;
}
const body = (draft, options) => { const { adapter, ...rest } = draft; return { contractVersion: 1, userInitiated: true, captureId: crypto.randomUUID(), ...rest, adapter: { id: adapter.id, version: adapter.version }, options }; };

let token = "";
let pid = "";
const NOW = new Date();
try {
  await step("sign up a disposable account and create a capture token", async () => {
    await page.goto(`${BASE}/signup`);
    await page.fill("#email", `market-${Date.now()}@example.com`);
    await page.fill("#password", "correct-horse-battery");
    await page.locator("form button[type=submit]").click();
    await page.waitForURL("**/dashboard");
    await page.goto(`${BASE}/companion`);
    await page.locator('[data-testid="token-create"]').click();
    token = (await page.locator('[data-testid="token-value"]').innerText({ timeout: 20000 })).trim();
    assert.match(token, /^arbc_/);
  });

  const cap = async (b) => {
    const c = await pwRequest.newContext();
    const r = await c.post(`${BASE}/api/companion/capture`, { data: b, headers: { authorization: `Bearer ${token}` } });
    const t = await r.text();
    await c.dispose();
    assert.equal(r.ok(), true, `capture: ${r.status()} ${t.slice(0, 300)}`);
    return JSON.parse(t);
  };

  await step("supplier product captured (fictional Fabrizo FZ026, £12.99 on an Amazon URL)", async () => {
    const out = await cap({ contractVersion: 1, userInitiated: true, captureId: crypto.randomUUID(), capturedAt: NOW.toISOString(), captureMethod: "manual_entry", adapter: { id: "manual", version: 1 }, pageType: "supplier", source: { url: "https://www.amazon.co.uk/dp/B0FABR0001", domain: "amazon.co.uk" }, product: { title: "Fabrizo FZ026/00 Lint Remover Fabric Shaver, Blue", asin: "B0FABR0001", brand: "Fabrizo", price: 12.99, currency: "GBP", availability: "in_stock", shippingCost: 0 }, fieldOrigins: { "product.price": "user_supplied" }, confidence: 0.7, options: { createProduct: true } });
    pid = out.product?.id;
    assert(pid, JSON.stringify(out).slice(0, 200));
  });

  await step("before any eBay capture: the summary names every gap (no zeros, no UNKNOWN) and Advanced details is closed", async () => {
    await page.goto(`${BASE}/products/${pid}`);
    await page.getByTestId("product-summary").waitFor({ timeout: 30000 });
    assert.equal(await page.getByTestId("tile-demand-value").innerText(), "Waiting for market data");
    assert.equal(await page.getByTestId("tile-price-value").innerText(), "Waiting for market data");
    assert.equal(await page.getByTestId("advanced-details").getAttribute("open"), null);
    assert.equal(await page.getByTestId("market-details").isVisible(), false);
    assert.equal((await page.getByTestId("primary-market-action").innerText()).trim(), "GET EBAY MARKET DATA");
    await clean(page, "empty");
    await page.screenshot({ path: path.join(OUT, "1440-before.png"), fullPage: true });
  });

  await step("companion market page links to eBay UK sold and active results for this product", async () => {
    await page.goto(`${BASE}/companion?product=${pid}&market=1`);
    const sold = await page.getByTestId("market-sold-link").getAttribute("href");
    assert.match(sold, /^https:\/\/www\.ebay\.co\.uk\/sch\/i\.html\?_nkw=Fabrizo\+.*&LH_Sold=1&LH_Complete=1/);
    assert.match(await page.getByTestId("market-active-link").getAttribute("href"), /^https:\/\/www\.ebay\.co\.uk\/sch\/i\.html\?_nkw=/);
  });

  const soldToday = await extract("ebay-sold-search.html", SOLD_URL, NOW);
  await step("popup: results summary, 'Compare with your product' lists this product, save links the rows", async () => {
    const popupCtx = await browser.newContext({ viewport: { width: 420, height: 900 } });
    const pp = await popupCtx.newPage();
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
    await pp.addInitScript(({ base, token, extract }) => {
      const store = { appUrl: base, token };
      window.__opened = [];
      window.chrome = {
        storage: { local: { get: async (keys) => Object.fromEntries([].concat(keys).filter((k) => k in store).map((k) => [k, store[k]])), set: async (o) => void Object.assign(store, o), remove: async (ks) => { for (const k of [].concat(ks)) delete store[k]; } } },
        tabs: { query: async () => [{ id: 7, url: extract.draft.source.url }], create: async ({ url }) => { window.__opened.push(url); return { id: 8, url }; } },
        scripting: { executeScript: async ({ files }) => (files ? [{ result: undefined }] : [{ result: extract }]) },
        permissions: { contains: async () => true, request: async () => true },
      };
    }, { base: BASE, token, extract: { ok: true, draft: soldToday } });
    await pp.goto(`${ORIGIN}/popup.html`);
    await pp.getByTestId("results-summary").waitFor({ timeout: 15000 });
    assert.match(await pp.getByTestId("results-summary").innerText(), /SOLD results · 12 rows/);
    const select = pp.getByTestId("link-product");
    await pp.waitForFunction((id) => [...document.querySelectorAll('[data-testid="link-product"] option')].some((o) => o.value === id), pid, { timeout: 15000 });
    await select.selectOption(pid);
    await pp.getByTestId("save").click();
    const outcome = pp.getByTestId("outcome");
    await outcome.waitFor({ timeout: 30000 });
    const ot = await outcome.innerText();
    assert.match(ot, /Saved to Arbitra/);
    assert.match(ot, /12 rows saved to market history · (9|10|11|12) matched this product/);
    await pp.screenshot({ path: path.join(OUT, "popup-sold.png"), fullPage: true });
    await popupCtx.close();
  });

  await step("history: a capture 9 days earlier and today's active listings are added (never overwritten)", async () => {
    const older = await extract("ebay-sold-search.html", SOLD_URL, new Date(NOW.getTime() - 9 * DAY));
    const o1 = await cap(body(older, { productId: pid }));
    assert.equal(o1.status, "saved");
    assert(o1.market?.matched >= 9);
    const active = await extract("ebay-active-search.html", ACTIVE_URL, NOW);
    const o2 = await cap(body(active, { productId: pid }));
    assert.equal(o2.status, "saved");
    const again = await cap(body(older, { productId: pid }));
    assert.equal(again.status, "duplicate");
  });

  let decision30 = "";
  await step("product page: one verdict, measured answers, short WHY, one next action — policy only in Advanced", async () => {
    await page.goto(`${BASE}/products/${pid}`);
    await page.getByTestId("product-summary").waitFor({ timeout: 30000 });
    decision30 = (await page.getByTestId("summary-decision").innerText()).trim();
    assert.match(decision30, DECISION);
    assert.equal((await page.getByTestId("header-decision").innerText()).trim(), decision30);
    assert.equal(await page.getByTestId("tile-demand").getAttribute("data-state"), "measured");
    assert.match(await page.getByTestId("tile-demand-value").innerText(), /^(VERY HIGH|HIGH|MODERATE|LOW|VERY LOW)$/);
    assert.match(await page.getByTestId("tile-price-value").innerText(), /^£\d+\.\d\d$/);
    assert.match(await page.getByTestId("tile-competition-value").innerText(), /^(LOW|MODERATE|HIGH|VERY HIGH)$/);
    assert.equal(await page.getByTestId("tile-rank-value").innerText(), "Building market benchmark");
    const why = await page.getByTestId("summary-why").locator("li").count();
    assert(why >= 1 && why <= 3, `WHY lines: ${why}`);
    assert.equal(await page.getByTestId("primary-market-action").count(), 1);
    // the drop-shipping rule is not foregrounded while researching: once, under Advanced details
    assert.equal(await page.getByTestId("product-summary").getByTestId("marketplace-policy").count(), 0);
    assert.equal(await page.getByTestId("marketplace-policy").count(), 1);
    assert.equal(await page.getByTestId("marketplace-policy").isVisible(), false);
    assert.equal(await page.locator('[data-testid="brief-compliance"]').count(), 0);
    await clean(page, "summary");
    await axe(page, "1440-product-summary");
    await page.screenshot({ path: path.join(OUT, "1440-summary.png"), fullPage: true });
  });

  await step("period selector: 7D / 30D / 3M change the market answers, never the decision; 6M / 1Y are building history", async () => {
    const seen = {};
    assert.equal(await page.getByTestId("period-6m").innerText(), "6M · BUILDING HISTORY");
    assert.equal(await page.getByTestId("period-1y").innerText(), "1Y · BUILDING HISTORY");
    for (const p of ["7d", "3m", "30d"]) {
      await page.getByTestId(`period-${p}`).click();
      if (p === "30d") await page.waitForURL((u) => !u.search.includes("period="));
      else await page.waitForURL(`**/products/${pid}?period=${p}`);
      await page.waitForFunction((p) => document.querySelector(`[data-testid="period-${p}"]`)?.getAttribute("aria-current") === "true", p);
      seen[p] = { demand: await page.getByTestId("tile-demand").innerText(), note: await page.getByTestId("period-note").innerText() };
      assert.equal((await page.getByTestId("summary-decision").innerText()).trim(), decision30, `decision changed with ${p}`);
      await clean(page, `period ${p}`);
    }
    assert.match(seen["7d"].note, /last 7 days/i);
    assert.match(seen["3m"].note, /last 3 months/i);
    // a 1Y link typed by hand falls back to 30D while history is still building
    await page.goto(`${BASE}/products/${pid}?period=1y`);
    await page.getByTestId("product-summary").waitFor();
    assert.match(await page.getByTestId("period-note").innerText(), /last 30 days/i);
  });

  await step("Advanced details: closed by default, opens with every period, remembers the choice, opens for #links", async () => {
    await page.goto(`${BASE}/products/${pid}`);
    await page.getByTestId("advanced-toggle").waitFor();
    assert.equal(await page.getByTestId("market-details").isVisible(), false);
    await page.getByTestId("advanced-toggle").click();
    await page.getByTestId("market-details").waitFor({ state: "visible" });
    for (const p of ["7d", "30d", "3m", "6m", "1y"]) await page.getByTestId(`market-row-${p}`).waitFor();
    assert.match(await page.getByTestId("market-quality").innerText(), /Best Offer|duplicate/i);
    const consistent = (await page.getByTestId("decision").innerText()).trim();
    assert.equal(consistent, decision30, "the full brief inside Advanced details shows the same decision");
    await clean(page, "advanced open");
    await page.reload();
    await page.getByTestId("market-details").waitFor({ state: "visible", timeout: 15000 });
    await page.getByTestId("advanced-toggle").click(); // close again; remembered as closed
    await page.waitForFunction(() => localStorage.getItem("arbitra.advanced") === "closed", null, { timeout: 5000 });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    assert.equal(await page.getByTestId("market-details").isVisible(), false);
    await page.goto(`${BASE}/products/${pid}#profit`);
    await page.locator("#profit").waitFor({ state: "visible", timeout: 15000 });
    await page.goto(`${BASE}/products/${pid}`);
  });

  await step("capture detail shows the captured rows as seen", async () => {
    await page.goto(`${BASE}/companion`);
    await page.getByTestId("capture-history").getByRole("link", { name: "Details" }).first().click();
    await page.getByTestId("capture-results").waitFor({ timeout: 20000 });
    const t = await page.getByTestId("capture-results").innerText();
    assert.match(t, /Active listings|Sold items/);
    await clean(page, "capture detail");
  });

  await step("setting the postage cost moves every surface together (no contradictions)", async () => {
    const s = await api("/api/settings", null, "GET");
    await api("/api/settings", { ...s.settings, fees: { ...s.settings.fees, postageCostPerOrder: 2.2 } }, "PUT");
    await page.goto(`${BASE}/products/${pid}`);
    const d = (await page.getByTestId("summary-decision").innerText()).trim();
    assert.match(d, DECISION);
    assert.equal((await page.getByTestId("header-decision").innerText()).trim(), d);
    assert.equal(await page.getByTestId("tile-profit").getAttribute("data-state"), "measured", "profit includes postage once it is set");
    const a = await api("/api/analyst/ask", { question: "Should I sell this?", productIds: [pid] });
    const word = (a.answer.verdict?.label ?? "").match(/SELL|WATCH|AVOID|RESEARCH REQUIRED/)?.[0];
    assert.equal(word, d.match(DECISION)[1], `analyst says ${a.answer.verdict?.label}, page says ${d}`);
    console.log(`  decision before postage: ${decision30} · after: ${d}`);
  });

  for (const [width, height] of [[390, 844], [393, 852], [430, 932]]) {
    await step(`${width}px phone: summary fits, tap targets ≥ 44px, no sideways scroll`, async () => {
      const ctx = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, storageState: await context.storageState(), reducedMotion: "reduce" });
      await ctx.addInitScript(() => { try { localStorage.removeItem("arbitra.advanced"); } catch {} }); // a first visit on this phone
      const p = await ctx.newPage();
      p.on("pageerror", (e) => problems.push(`Uncaught browser error (${width}): ${e.message.slice(0, 120)}`));
      await p.goto(`${BASE}/products/${pid}?period=3m`);
      await p.getByTestId("product-summary").waitFor({ timeout: 30000 });
      for (const sel of ["period-7d", "period-30d", "period-3m", "advanced-toggle", "primary-market-action"]) {
        const b = await p.getByTestId(sel).boundingBox();
        assert(b && b.height >= 44, `${sel} is ${b?.height}px tall`);
      }
      const tiles = await p.getByTestId("summary-tiles").boundingBox();
      assert(tiles && tiles.x >= 0 && tiles.x + tiles.width <= width + 1, "tiles overflow");
      await clean(p, `${width} summary`);
      await axe(p, `${width}-product-summary`);
      await p.screenshot({ path: path.join(OUT, `${width}-summary.png`), fullPage: true });
      assert.equal(await p.getByTestId("advanced-details").getAttribute("open"), null, "Advanced details starts closed on a phone");
      await p.getByTestId("advanced-toggle").click();
      await p.getByTestId("market-details").waitFor({ state: "visible" });
      await clean(p, `${width} advanced`);
      await p.screenshot({ path: path.join(OUT, `${width}-advanced.png`), fullPage: true });
      await ctx.close();
    });
  }

  assert.deepEqual(problems, [], problems.join("\n"));
  console.log(`\nMARKET INTELLIGENCE FLOW: ${checks.length} checks passed`);
} catch (err) {
  console.error(`✗ ${err.message}`);
  if (problems.length) console.error(problems.join("\n"));
  await page.screenshot({ path: path.join(OUT, "failure.png"), fullPage: true }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
