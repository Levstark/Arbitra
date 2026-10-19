// OPPORTUNITY RADAR — "I don't know what to sell" → Arbitra finds, ranks and explains candidates
// from what the user captured → RESEARCH THIS PRODUCT → a normal product that reuses that evidence.
// Isolated REAL-EVIDENCE server; controlled fixtures served at their real URLs and read by the real
// Companion capture script. Nothing is fetched from Amazon or eBay.
//   PLAYWRIGHT_MODULE=… CHROMIUM_PATH=… [AXE_PATH=…] BASE_URL=http://localhost:3002 node tests/e2e/opportunity-radar-flow.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const { chromium, request: pwRequest } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3002";
const OUT = process.env.E2E_OUT ?? ".e2e/radar";
fs.mkdirSync(OUT, { recursive: true });
const DAY = 86_400_000;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fillDates = (html, at) => html.replace(/\{\{D:(\d+)\}\}/g, (_, n) => { const d = new Date(at.getTime() - Number(n) * DAY); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; });
const FX = (f) => fs.readFileSync(path.resolve("tests/fixtures/companion", f), "utf8");
const AMAZON_URL = "https://www.amazon.co.uk/dp/B0STATUS41";
const BROAD_SOLD = "https://www.ebay.co.uk/sch/i.html?_nkw=4+way+extension+lead&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240";
const BROAD_ACTIVE = "https://www.ebay.co.uk/sch/i.html?_nkw=4+way+extension+lead&_ipg=240";
const SELLER_SOLD = "https://www.ebay.co.uk/sch/i.html?_ssn=powerpoint_uk&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240";

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
await context.route("https://m.media-amazon.com/**", (r) => r.fulfill({ status: 404, body: "" }));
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
  assert(!/Failed query:|SQLSTATE|\bNaN\b|\[object Object\]|Invalid Date|undefined|Guaranteed (winner|profit|demand)|#1 on eBay|best ?sell(er|ing) on eBay|eBay best ?seller|definitely (a )?best ?seller/i.test(t), `${label}: invalid or forbidden text`);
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
async function extract(file, url, at) {
  const p = await context.newPage();
  await p.route(`${new URL(url).origin}/**`, (route) => route.fulfill({ status: 200, contentType: "text/html", body: fillDates(FX(file), at) }));
  await p.goto(url);
  await p.addScriptTag({ path: path.resolve("extension/build/capture.js") });
  const r = await p.evaluate(() => window.__arbitraCapture({ includeReviewExcerpts: false }));
  await p.close();
  assert(r?.ok, r?.reason ?? "no draft");
  return r;
}
async function send(token, draft, options = {}) {
  const { adapter, ...rest } = draft;
  const c = await pwRequest.newContext();
  const r = await c.post(`${BASE}/api/companion/capture`, { data: { contractVersion: 1, userInitiated: true, captureId: crypto.randomUUID(), ...rest, adapter: { id: adapter.id, version: adapter.version }, options }, headers: { authorization: `Bearer ${token}` } });
  const out = await r.json();
  await c.dispose();
  assert.equal(r.ok(), true, JSON.stringify(out).slice(0, 200));
  return out;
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
const statusCard = (p) => p.locator('[data-testid="radar-card"]').filter({ hasText: /4WS1M20/ }).first();

let token = "";
let pid = "";
const NOW = new Date();
try {
  await step("sign up a disposable account and connect the Companion", async () => {
    await page.goto(`${BASE}/signup`);
    await page.fill("#email", `radar-${Date.now()}@example.com`);
    await page.fill("#password", "correct-horse-battery");
    await page.locator("form button[type=submit]").click();
    await page.waitForURL("**/dashboard");
    await page.goto(`${BASE}/companion`);
    await page.locator('[data-testid="token-create"]').click();
    token = (await page.locator('[data-testid="token-value"]').innerText({ timeout: 20000 })).trim();
    assert.match(token, /^arbc_/);
  });

  await step("an empty radar says how to find products (no fake candidates)", async () => {
    await page.goto(`${BASE}/discover`);
    await page.getByRole("heading", { level: 1, name: "Opportunity Radar" }).waitFor();
    await page.locator('[data-testid="radar-empty"]').waitFor();
    assert.equal(await page.locator('[data-testid="radar-find-more"]').getAttribute("open"), "");
    await clean(page, "radar-empty");
    await page.screenshot({ path: path.join(OUT, "1440-empty.png") });
  });

  await step("the user captures one supplier page, a wider eBay sold + active search and one seller's page", async () => {
    const amazon = await extract("amazon-status-extension.html", AMAZON_URL, NOW);
    const a = await send(token, amazon.draft, { createProduct: false });
    assert.equal(a.product ?? null, null);
    await send(token, (await extract("ebay-status-sold.html", BROAD_SOLD, NOW)).draft);
    await send(token, (await extract("ebay-status-active.html", BROAD_ACTIVE, NOW)).draft);
    const s = await send(token, (await extract("ebay-status-sold.html", SELLER_SOLD, NOW)).draft);
    assert.match(s.warnings.join(" "), /Seller Intelligence for powerpoint_uk/);
  });

  await step("the radar dedupes them into one PROMISING candidate with demand, sold price, supplier price and profit before postage", async () => {
    await page.goto(`${BASE}/discover`);
    const card = statusCard(page);
    await card.waitFor();
    assert.equal(await page.locator('[data-testid="radar-card"]').filter({ hasText: /4WS1M20/ }).count(), 1);
    assert.equal(await card.getAttribute("data-label"), "PROMISING");
    const text = await card.innerText();
    assert.match(text, /Decision: WATCH/);
    assert.match(text, /\b2\d \/ 30 days/);
    assert.match(text, /£4\.98 · Amazon UK/);
    assert.match(text, /before your postage/);
    assert.match(text, /Seen in: .*eBay search you captured.*Supplier page you captured|Seen in: .*Supplier page you captured.*eBay search you captured/);
    assert(await card.locator('[data-testid="radar-why"] li').count() <= 3);
    assert(!/STRONG OPPORTUNITY/.test(text), "a candidate that isn't researched yet is never STRONG");
    assert.match(await page.locator('[data-testid="radar-weak"]').innerText(), /one-off listing/);
    await clean(page, "radar");
    await axe(page, "radar");
    await page.screenshot({ path: path.join(OUT, "1440-radar.png"), fullPage: true });
  });

  await step("filters show one group at a time; empty groups aren't offered", async () => {
    assert.equal(await page.locator('[data-testid="radar-filter-STRONG_OPPORTUNITY"]').count(), 0);
    await page.locator('[data-testid="radar-filter-PROMISING"]').click();
    await statusCard(page).waitFor();
    assert.equal(await page.locator('[data-testid="radar-filter-PROMISING"]').getAttribute("aria-pressed"), "true");
    await page.locator('[data-testid="radar-filter-ALL"]').click();
  });

  await step("Not interested hides it with the reason; Restore brings it back", async () => {
    await statusCard(page).locator('[data-testid="radar-more"]').click();
    await statusCard(page).locator('[data-testid="radar-reject"]').click();
    await page.locator('[data-testid="radar-rejected"]').waitFor();
    await page.waitForFunction(() => ![...document.querySelectorAll('[data-testid="radar-card"]')].some((c) => /4WS1M20/.test(c.textContent ?? "")));
    await page.locator('[data-testid="radar-rejected"] summary').click();
    await page.locator('[data-testid="radar-rejected"] [data-testid="radar-restore"]').first().click();
    await statusCard(page).waitFor({ timeout: 20000 });
  });

  await step("“What should I sell?” — the AI Analyst names the radar's candidate and claims nothing it didn't see", async () => {
    const a = await api("/api/analyst/ask", { question: "What should I sell?" });
    assert.equal(a.answer.intent, "TOP_OPPORTUNITIES");
    assert.match(a.answer.headline, /Opportunity Radar found/);
    const item = a.answer.items.find((i) => /4WS1M20/.test(i.title) || /STATUS/.test(i.title));
    assert(item, "radar candidate listed");
    assert.deepEqual(item.badges, ["PROMISING", "NOT RESEARCHED YET"]);
    assert(!/bestsell|best seller|#1|guaranteed|definitely/i.test(JSON.stringify(a.answer)));
  });

  await step("an Amazon Best Sellers page captured from the Companion popup adds supplier-side candidates (Amazon's rank is never eBay demand)", async () => {
    const BEST = "https://www.amazon.co.uk/gp/bestsellers/diy/1938954031";
    const list = await extract("amazon-bestsellers.html", BEST, NOW);
    assert.equal(list.draft.pageType, "source_list");
    const { ctx, pp } = await popup({ token, tabUrl: BEST, extractResult: list });
    assert.match(await pp.locator('[data-testid="list-summary"]').innerText(), /Best Sellers in Power Strips & Extension Leads · 5 products \(4 with a price\)/);
    await pp.locator('[data-testid="save"]').filter({ hasText: "SAVE 4 PRODUCTS TO RADAR" }).click();
    await pp.locator('[data-testid="open-radar"]').waitFor();
    await ctx.close();
    await page.goto(`${BASE}/discover`);
    const surge = page.locator('[data-testid="radar-card"]').filter({ hasText: /Masterplug 6 Socket/ }).first();
    await surge.waitFor();
    assert.equal(await surge.getAttribute("data-label"), "NEEDS_RESEARCH");
    assert.match(await surge.innerText(), /#2 in Best Sellers in Power Strips & Extension Leads — their own signal, not eBay sales/);
    assert.equal(await page.locator('[data-testid="radar-card"]').filter({ hasText: /4WS1M20/ }).count(), 1); // the STATUS offer merged, not duplicated
    await clean(page, "radar-with-list");
  });

  await step("RESEARCH THIS PRODUCT opens a normal product that already has its matched eBay sales and supplier price", async () => {
    await statusCard(page).locator('[data-testid="radar-research"]').click();
    await page.waitForURL(/\/products\/[0-9a-f-]{36}/, { timeout: 30000 });
    pid = page.url().split("/products/")[1].split(/[?#]/)[0];
    await page.locator('[data-testid="product-summary"]').waitFor();
    const summary = await page.locator('[data-testid="product-summary"]').innerText();
    assert.match(summary, /STATUS 4 Way Socket Extension Lead/);
    assert.match(summary, /£4\.98/);
    assert.match(await page.locator('[data-testid="market-freshness"]').innerText(), /MARKET DATA/);
    assert.match(await page.locator('[data-testid="tile-price-value"]').innerText(), /£\d/);
    assert.match((await page.locator('[data-testid="summary-decision"]').innerText()).trim(), /^(SELL|WATCH|AVOID|RESEARCH REQUIRED)\b/);
    await clean(page, "promoted-product");
  });

  await step("back on the radar it is your product, with the same decision as its page", async () => {
    const pageDecision = (await page.locator('[data-testid="summary-decision"]').innerText()).trim();
    await page.goto(`${BASE}/discover`);
    const card = statusCard(page);
    await card.waitFor();
    assert.equal(await card.locator('[data-testid="radar-open"]').getAttribute("href"), `/products/${pid}`);
    assert.match(await card.locator('[data-testid="radar-decision"]').innerText(), new RegExp(`Decision: ${pageDecision.split(" ")[0]}`));
    assert.equal(await page.locator('[data-testid="radar-card"]').filter({ hasText: /4WS1M20/ }).count(), 1);
  });

  await step("Command Center links to the radar; the scatter is ‘Your products map’", async () => {
    await page.goto(`${BASE}/dashboard`);
    await page.getByText("Your products map").first().waitFor();
    await page.locator('a[href="/discover"]').filter({ hasText: /Find new products/ }).first().waitFor();
  });

  await step("seller winning products use captured evidence without automatic live API lookup", async () => {
    const liveCalls = [];
    const track = r => { if (r.url().includes('/api/sellers/analyse')) liveCalls.push(r.url()); };
    page.on('request', track);
    await page.goto(`${BASE}/sellers`);
    await page.locator('#primary-seller').fill('powerpoint_uk');
    await page.getByRole('button', { name: "Find this seller's winning products" }).click();
    await page.waitForURL('**/sellers?seller=powerpoint_uk');
    await page.getByText(/4WS1M20/).filter({visible:true}).first().waitFor();
    assert.equal(await page.locator('details').filter({hasText:'Advanced filters and live listing lookup'}).getAttribute('open'), null);
    assert.deepEqual(liveCalls, []);
    page.off('request', track);
    await clean(page, 'seller');
    await axe(page, 'seller');
    await page.screenshot({path:path.join(OUT,'1440-seller.png'),fullPage:true});
  });

  for (const width of [390, 393, 430]) {
    await step(`${width}px phone: the radar fits, the primary action is thumb-sized`, async () => {
      const m = await browser.newContext({ viewport: { width, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, storageState: await context.storageState() });
      const mp = await m.newPage();
      await mp.goto(`${BASE}/discover`);
      const card = statusCard(mp);
      await card.waitFor();
      const box = await card.locator('[data-testid="radar-open"]').boundingBox();
      assert(box && box.height >= 44, "primary action is at least 44px tall");
      await clean(mp, `radar-${width}`);
      await axe(mp, `radar-${width}`);
      await mp.screenshot({ path: path.join(OUT, `${width}-radar.png`), fullPage: true });
      for (const [label, route] of [['dashboard','/dashboard'], ['product',`/products/${pid}`], ['seller','/sellers?seller=powerpoint_uk'], ['watchlist','/watchlist'], ['listing',`/studio/listing?product=${pid}`]]) {
        await mp.goto(BASE + route);
        await mp.locator('main h1').waitFor();
        const content = await mp.locator('main').innerText();
        assert(!/Failed query:|SQLSTATE|\bNaN\b|\[object Object\]|Invalid Date|\bundefined\b|Application error/i.test(content), `${label}-${width}: technical error in UI`);
        assert(await mp.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${label}-${width}: horizontal overflow`);
        await axe(mp, `${label}-${width}`);
        await mp.screenshot({path:path.join(OUT,`${width}-${label}.png`),fullPage:true});
      }
      await m.close();
    });
  }

  assert.deepEqual(problems, [], problems.join("\n"));
  console.log(`\nOPPORTUNITY RADAR FLOW: ${checks.length} checks passed`);
} catch (err) {
  await page.screenshot({ path: path.join(OUT, "failure.png") }).catch(() => {});
  console.error(`✗ after ${checks.length} checks: ${err instanceof Error ? err.message : err}`);
  if (problems.length) console.error(problems.join("\n"));
  process.exitCode = 1;
} finally {
  await browser.close();
}
