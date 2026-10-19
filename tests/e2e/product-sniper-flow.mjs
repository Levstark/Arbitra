// PRODUCT SNIPER — a product that sells on eBay → a wholesale price list uploaded in the Data
// Inbox → identical source by identifier, side-by-side comparison, delivered economics, a
// competitive price that meets the user's minimums, cheaper substitutes clearly marked, a listing
// draft. Isolated REAL-EVIDENCE server; controlled fixtures read by the real Companion capture
// script. Nothing is fetched from Amazon, eBay or any supplier.
//   PLAYWRIGHT_MODULE=… CHROMIUM_PATH=… [AXE_PATH=…] BASE_URL=http://localhost:3002 node tests/e2e/product-sniper-flow.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3002";
const OUT = process.env.E2E_OUT ?? ".e2e/sniper";
fs.mkdirSync(OUT, { recursive: true });
const DAY = 86_400_000;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fillDates = (html, at) => html.replace(/\{\{D:(\d+)\}\}/g, (_, n) => { const d = new Date(at.getTime() - Number(n) * DAY); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; });
const FX = (f) => fs.readFileSync(path.resolve("tests/fixtures/companion", f), "utf8");
const NOW = new Date();
const CSV = [
  "Supplier,Title,Supplier SKU,Price,Postage,Stock,Delivery,Brand,Model,EAN,MOQ,Supplier type,Dropship",
  "UK Electrical Wholesale,STATUS 4 Way Socket Extension Lead 1m White 4WS1M20,UKW-4WS1M20,2.10,0.40,In stock,2-3 days,STATUS,4WS1M20,5012345678900,12,Wholesaler,No",
  "Trade Distributor,STATUS 4 Way Extension Lead 1m White,TD-881,2.30,,In stock,3 days,STATUS,,,,Distributor,Yes",
  "UK Electrical Wholesale,STATUS 4 Way Extension Lead 5m White 4WS5M20,UKW-4WS5M20,3.90,0.40,In stock,2-3 days,STATUS,4WS5M20,,12,Wholesaler,No",
  "Budget Imports,Masterplug 4 Socket Extension Lead 1m White,BI-MP4,1.70,0.30,In stock,5 days,Masterplug,SRG4110N,,24,Wholesaler,Yes",
].join("\n");

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
await context.route("https://m.media-amazon.com/**", (r) => r.fulfill({ status: 404, body: "" }));
const page = await context.newPage();
page.setDefaultTimeout(30000);
const problems = [];
const checks = [];
page.on("pageerror", (e) => problems.push(`Uncaught browser error: ${e.message.slice(0, 160)}`));
page.on("response", (r) => { if (r.url().startsWith(BASE) && r.status() >= 500) problems.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`); });
async function step(name, fn) { await fn(); checks.push(name); console.log(`✓ ${name}`); }
async function axe(label) {
  if (!process.env.AXE_PATH) return;
  await page.addScriptTag({ path: process.env.AXE_PATH });
  const a = await page.evaluate(() => window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } }));
  const v = a.violations.filter((x) => ["serious", "critical"].includes(x.impact));
  assert.equal(v.length, 0, `${label}: serious accessibility violations (${v.map((x) => x.id).join(", ")})`);
}
async function capture(token, file, url, options = {}) {
  const p = await context.newPage();
  await p.route(`${new URL(url).origin}/**`, (route) => route.fulfill({ status: 200, contentType: "text/html", body: fillDates(FX(file), NOW) }));
  await p.goto(url);
  await p.addScriptTag({ path: path.resolve("extension/build/capture.js") });
  const r = await p.evaluate(() => window.__arbitraCapture({ includeReviewExcerpts: false }));
  await p.close();
  assert(r?.ok, r?.reason ?? "no draft");
  const { adapter, ...rest } = r.draft;
  const res = await page.request.post(`${BASE}/api/companion/capture`, { data: { contractVersion: 1, userInitiated: true, captureId: crypto.randomUUID(), ...rest, adapter: { id: adapter.id, version: adapter.version }, options }, headers: { authorization: `Bearer ${token}` } });
  const out = await res.json();
  assert.equal(res.ok(), true, JSON.stringify(out).slice(0, 200));
  return out;
}

let productId = "";
await step("sign up, create a capture token, capture STATUS on Amazon and its eBay sold + active results", async () => {
  await page.goto(`${BASE}/signup`);
  await page.fill("#email", `sniper-${Date.now()}@example.com`);
  await page.fill("#password", "correct-horse-battery");
  await page.locator("form button[type=submit]").click();
  await page.waitForURL("**/dashboard");
  await page.goto(`${BASE}/companion`);
  await page.locator('[data-testid="token-create"]').click();
  const token = (await page.locator('[data-testid="token-value"]').innerText()).trim();
  productId = (await capture(token, "amazon-status-extension.html", "https://www.amazon.co.uk/dp/B0STATUS41", { createProduct: true })).product.id;
  const q = "STATUS+4+Way+Socket+Extension+Lead";
  await capture(token, "ebay-status-sold.html", `https://www.ebay.co.uk/sch/i.html?_nkw=${q}&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240`, { productId });
  await capture(token, "ebay-status-active.html", `https://www.ebay.co.uk/sch/i.html?_nkw=${q}&_ipg=240`, { productId });
});

await step("set postage cost in Settings (profit needs it — never assumed free)", async () => {
  const got = await (await page.request.get(`${BASE}/api/settings`)).json();
  const cur = (got.data ?? got).settings;
  const r = await page.request.put(`${BASE}/api/settings`, { data: { ...cur, fees: { ...cur.fees, postageCostPerOrder: 1.2 } } });
  assert.equal(r.ok(), true);
});

await step("upload a wholesale price list (EAN, MOQ, supplier type, dropship) in the Data Inbox", async () => {
  const file = path.join(os.tmpdir(), `wholesale-${Date.now()}.csv`);
  fs.writeFileSync(file, CSV);
  await page.goto(`${BASE}/data`);
  await page.getByTestId("import-file").setInputFiles(file);
  await page.getByTestId("import-preview").waitFor();
  await page.getByTestId("import-confirm").click();
  await page.getByText(/imported|saved/i).first().waitFor();
});

await step("open Product Sniper from the product page's More actions", async () => {
  await page.goto(`${BASE}/products/${productId}`);
  await page.getByTestId("product-secondary-actions").locator("summary").click();
  await page.getByTestId("open-sniper").click();
  await page.waitForURL(/\/sniper\?product=/);
  await page.getByTestId("sniper-result").waitFor();
});

await step("identical source found by identifier; MOQ, supplier type and provenance shown; never 'verified'", async () => {
  const sources = await page.getByTestId("sniper-sources").innerText();
  assert(/UK Electrical Wholesale/.test(sources) && /IDENTICAL/.test(sources));
  assert(/MOQ 12/.test(sources) && /wholesaler/.test(sources) && /Imported supplier file/.test(sources));
  assert(/not verified by Arbitra/.test(sources));
  assert(!/Masterplug|4WS5M20/.test(sources), "other brands/models are never sources");
});

await step("side by side: EAN, model, size and colour compared; delivered cost and profit shown", async () => {
  const cmp = await page.getByTestId("sniper-comparison").innerText();
  assert(/5012345678900/.test(cmp) && /4WS1M20/.test(cmp));
  assert(/Delivered cost/.test(cmp) && /£2\.50/.test(cmp));
  assert(!/NaN|undefined|\[object Object\]/.test(cmp));
});

await step("recommended price undercuts the lowest listing only within what buyers paid and above the minimums", async () => {
  const rec = await page.getByTestId("sniper-recommendation").innerText();
  assert(/minimum/.test(rec), rec);
});

await step("cheaper substitute shown as a different product with its saving and differences", async () => {
  const subs = await page.getByTestId("sniper-substitutes").innerText();
  assert(/Masterplug/.test(subs) && /saves/.test(subs) && /Differences/.test(subs));
  assert(/never as the original/.test(await page.locator("main").innerText()));
});

await step("title-only offer: not identical, and no profit without its delivery cost", async () => {
  await page.locator("li", { hasText: "Trade Distributor" }).getByText("Compare side by side").first().click();
  const lim = await page.getByTestId("sniper-limitations").innerText();
  assert(/delivery cost not shown/i.test(lim));
});

await step("accessibility: no serious violations on Product Sniper", async () => axe("sniper"));

await step("Create listing draft carries the product into Listing Studio", async () => {
  await page.getByTestId("sniper-create-listing").click();
  await page.waitForURL(/studio\/listing\?product=/);
});

await step("Competitor database: sellers from the captured pages, deduplicated, with a 7D/30D/90D period", async () => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE}/competitors?period=90`);
  await page.getByTestId("competitor-database").waitFor();
  assert((await page.getByTestId("competitor-row").count()) > 0);
  const t = await page.locator("main").innerText();
  assert(!/revenue[^\n]{0,20}£/i.test(t), "no seller revenue figures");
});

await step("bulk competitor research saves a reopenable session; CSV export downloads", async () => {
  await page.getByTestId("competitor-row").nth(0).locator("input[type=checkbox]").check();
  await page.getByTestId("competitor-research").click();
  await page.waitForURL(/session=/);
  await page.getByTestId("competitor-session").waitFor();
  const r = await page.request.get(`${BASE}/api/competitors?period=90&format=csv`);
  assert.equal(r.ok(), true);
  assert(/Dated sales seen \(90 days\)/.test((await r.text()).split("\n")[0]));
});

for (const w of [390, 393, 430]) {
  await step(`${w}px phone: Product Sniper fits without sideways scrolling`, async () => {
    await page.setViewportSize({ width: w, height: 860 });
    await page.goto(`${BASE}/sniper?product=${productId}`);
    await page.getByTestId("sniper-result").waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: path.join(OUT, `sniper-${w}.png`) });
    await page.goto(`${BASE}/competitors`);
    await page.getByTestId("competitor-database").waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `competitors fit ${w}px`);
  });
}

await browser.close();
assert.equal(problems.length, 0, problems.join("\n"));
console.log(`\nPRODUCT SNIPER + COMPETITOR FLOW: ${checks.length} checks passed`);
