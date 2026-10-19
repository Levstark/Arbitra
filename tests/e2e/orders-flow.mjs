// ORDERS & FULFILMENT — a Seller Hub orders report (buyer details stripped on the device) linked by
// custom label to a product with a wholesale price list → each order shows sources (wholesale
// allowed, Amazon refused under eBay's dropshipping rule), stock, ACTUAL revenue and estimated
// costs → the user records ordering from the wholesaler, dispatch and delivery → the Action Queue
// clears. No supplier site is contacted and no checkout is automated.
//   PLAYWRIGHT_MODULE=… CHROMIUM_PATH=… [AXE_PATH=…] BASE_URL=http://localhost:3002 node tests/e2e/orders-flow.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3002";
assert(["localhost", "127.0.0.1"].includes(new URL(BASE).hostname), "local servers only");
const OUT = process.env.E2E_OUT ?? ".e2e/orders";
fs.mkdirSync(OUT, { recursive: true });
const DAY = 86_400_000;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NOW = new Date();
const fillDates = (h) => h.replace(/\{\{D:(\d+)\}\}/g, (_, n) => { const d = new Date(NOW.getTime() - Number(n) * DAY); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; });
const ebayDate = (n) => { const d = new Date(NOW.getTime() - n * DAY); return `${String(d.getUTCDate()).padStart(2, "0")}-${MON[d.getUTCMonth()]}-${String(d.getUTCFullYear()).slice(2)}`; };
const FX = (f) => fs.readFileSync(path.resolve("tests/fixtures/companion", f), "utf8");

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
await context.route("https://m.media-amazon.com/**", (r) => r.fulfill({ status: 404, body: "" }));
const page = await context.newPage();
page.setDefaultTimeout(30000);
const problems = [];
const checks = [];
const external = [];
page.on("pageerror", (e) => problems.push(`Uncaught browser error: ${e.message.slice(0, 160)}`));
page.on("response", (r) => { if (r.url().startsWith(BASE) && r.status() >= 500) problems.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`); });
page.on("request", (r) => { if (!r.url().startsWith(BASE) && !r.url().startsWith("data:") && !r.url().startsWith("blob:")) external.push(r.url()); });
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
  await p.route(`${new URL(url).origin}/**`, (route) => route.fulfill({ status: 200, contentType: "text/html", body: fillDates(FX(file)) }));
  await p.goto(url);
  await p.addScriptTag({ path: path.resolve("extension/build/capture.js") });
  const r = await p.evaluate(() => window.__arbitraCapture({ includeReviewExcerpts: false }));
  await p.close();
  assert(r?.ok, r?.reason ?? "no draft");
  const { adapter, ...rest } = r.draft;
  const res = await page.request.post(`${BASE}/api/companion/capture`, { data: { contractVersion: 1, userInitiated: true, captureId: crypto.randomUUID(), ...rest, adapter: { id: adapter.id, version: adapter.version }, options }, headers: { authorization: `Bearer ${token}` } });
  assert.equal(res.ok(), true);
  return res.json();
}
async function inbox(csv, name) {
  const file = path.join(os.tmpdir(), `${name}-${Date.now()}.csv`);
  fs.writeFileSync(file, csv);
  await page.goto(`${BASE}/data`);
  await page.getByTestId("import-file").setInputFiles(file);
  await page.getByTestId("import-preview").waitFor();
  await page.getByTestId("import-confirm").click();
  // the preview closes only when the import has been stored
  await page.getByTestId("import-preview").waitFor({ state: "detached", timeout: 60000 });
  assert.equal(await page.getByTestId("import-error").count(), 0);
}
const card = () => page.getByTestId("order-card").filter({ hasText: "Sales record 3001" }).first();

let productId = "";
await step("sign up, set postage, capture STATUS (Amazon), import a wholesale price list", async () => {
  await page.goto(`${BASE}/signup`);
  await page.fill("#email", `orders-${Date.now()}@example.com`);
  await page.fill("#password", "correct-horse-battery");
  await page.locator("form button[type=submit]").click();
  await page.waitForURL("**/dashboard");
  const cur = await (await page.request.get(`${BASE}/api/settings`)).json();
  const settings = (cur.data ?? cur).settings;
  assert.equal((await page.request.put(`${BASE}/api/settings`, { data: { ...settings, fees: { ...settings.fees, postageCostPerOrder: 1.2 } } })).ok(), true);
  await page.goto(`${BASE}/companion`);
  await page.locator('[data-testid="token-create"]').click();
  const token = (await page.locator('[data-testid="token-value"]').innerText()).trim();
  productId = (await capture(token, "amazon-status-extension.html", "https://www.amazon.co.uk/dp/B0STATUS41", { createProduct: true })).product.id;
  await inbox([
    "Supplier,Title,Supplier SKU,Price,Postage,Stock,Delivery,Brand,Model,EAN,MOQ,Supplier type,Dropship",
    "UK Electrical Wholesale,STATUS 4 Way Socket Extension Lead 1m White 4WS1M20,UKW-4WS1M20,2.10,0.40,In stock,2-3 days,STATUS,4WS1M20,5012345678900,12,Wholesaler,No",
  ].join("\n"), "wholesale");
});

await step("import the Seller Hub orders report — buyer columns are removed before upload", async () => {
  await inbox([
    '"Sales record number","Order number","Buyer username","Buyer name","Buyer email","Post to address 1","Post to postcode","Item number","Item title","Custom label","Quantity","Sold for","Postage and packaging","Total price","Sale date","Dispatched on date","Tracking number"',
    `"3001","12-33333-44444","e2e_buyer","E2E Buyer Name","e2e.buyer@example.com","9 Private Road","ZZ9 9ZZ","1234567890","STATUS 4 Way Extension Lead 1m","B0STATUS41","2","£9.99","£0.00","£19.98","${ebayDate(1)}","",""`,
    `"3002","12-33333-55555","e2e_buyer2","Second Buyer","second@example.com","8 Private Road","ZZ9 9ZY","1234567890","STATUS 4 Way Extension Lead 1m","B0STATUS41","1","£9.99","£0.00","£9.99","${ebayDate(45)}","",""`,
  ].join("\n"), "orders");
});

await step("Orders: NEW order with sources — wholesale allowed, Amazon refused — and actual revenue", async () => {
  await page.goto(`${BASE}/orders`);
  assert.match(await page.getByTestId("supplier-integration").innerText(), /NO AUTHORISED SUPPLIER INTEGRATION/);
  await page.getByTestId("order-list").waitFor({ timeout: 60000 }).catch(async (e) => { console.log("PAGE:", (await page.locator("main").innerText()).slice(0, 1500)); throw e; });
  const c = card();
  const t = await c.innerText();
  assert.match(t, /NEW — NOT FULFILLED/);
  assert.match(t, /2 × STATUS 4 Way Extension Lead 1m/);
  assert.equal(await c.locator(`a[href="/products/${productId}"]`).count(), 1, "linked to the product by custom label");
  const sources = await c.getByTestId("order-sources").innerText();
  assert.match(sources, /UK Electrical Wholesale[\s\S]*WHOLESALE/);
  assert.match(sources, /Amazon UK[\s\S]*RETAIL — NOT ALLOWED FOR ORDERS/);
  const econ = await c.getByTestId("order-economics").innerText();
  assert.match(econ, /Revenue · ACTUAL \(Seller Hub report\)\s*£19\.98/);
  assert.match(econ, /Supplier cost incl\. delivery · ESTIMATED[^\n]*\s*−£4\.60/);
  const page_ = await page.locator("main").innerText();
  for (const pii of ["E2E Buyer Name", "e2e.buyer@example.com", "9 Private Road", "ZZ9 9ZZ", "12-33333-44444"]) assert(!page_.includes(pii), `${pii} must never appear`);
  await page.screenshot({ path: path.join(OUT, "orders-1440.png") });
});

await step("the order is ORDER ACTION REQUIRED in the Action Queue; the 45-day-old one is history, not a to-do", async () => {
  await page.goto(`${BASE}/actions`);
  await page.getByRole("button", { name: /^Orders/ }).click();
  const items = page.getByTestId("action-item").and(page.locator('[data-kind="order"]'));
  assert.equal(await items.count(), 1);
  assert.match(await items.first().innerText(), /ORDER ACTION REQUIRED[\s\S]*Sales record 3001/);
  await items.first().getByTestId("action-open-order").click();
  await page.waitForURL(/\/orders#order-/);
  await page.getByRole("button", { name: /^History/ }).click();
  assert.match(await page.getByTestId("order-list").innerText(), /HISTORY — NOT TRACKED/);
  await page.getByRole("button", { name: /^Needs action/ }).click();
});

await step("recording Amazon as the supplier is refused (eBay's dropshipping rule)", async () => {
  const c = card();
  await c.locator("select").selectOption("supplier_to_buyer");
  await c.getByLabel("Wholesale supplier").fill("Amazon");
  await c.getByTestId("order-to-ordered").click();
  await page.locator("[data-sonner-toast]", { hasText: /another retailer/ }).first().waitFor();
  assert.match(await card().innerText(), /NEW — NOT FULFILLED/);
});

await step("ordered from the wholesaler (what I paid) → actual cost; dispatched → delivered; queue clears", async () => {
  const c = card();
  await c.locator("select").selectOption("supplier_to_me");
  await c.getByLabel("Wholesale supplier").fill("UK Electrical Wholesale");
  await c.getByLabel("You paid (total)").fill("5.00");
  await c.getByLabel("Supplier order reference").fill("PO-3001");
  await c.getByTestId("order-to-ordered").click();
  await page.locator("[data-sonner-toast]", { hasText: /ORDERED FROM SUPPLIER/ }).first().waitFor();
  await page.goto(`${BASE}/orders`);
  await page.getByRole("button", { name: /^In progress/ }).click();
  assert.match(await card().innerText(), /ORDERED FROM SUPPLIER/);
  assert.match(await card().getByTestId("order-economics").innerText(), /Supplier cost incl\. delivery · ACTUAL \(you entered\)\s*−£5\.00/);
  await card().getByTestId("order-to-dispatched").click();
  await page.locator("[data-sonner-toast]", { hasText: /DISPATCHED/ }).first().waitFor();
  await page.goto(`${BASE}/orders`);
  await page.getByRole("button", { name: /^In progress/ }).click();
  await card().getByTestId("order-to-delivered").click();
  await page.locator("[data-sonner-toast]", { hasText: /DELIVERED/ }).first().waitFor();
  await page.goto(`${BASE}/actions`);
  await page.getByRole("button", { name: /^Orders/ }).click();
  assert.equal(await page.getByTestId("action-item").and(page.locator('[data-kind="order"]')).count(), 0);
});

await step("accessibility: no serious violations on Orders", async () => {
  await page.goto(`${BASE}/orders`);
  await page.getByRole("button", { name: /^All/ }).click();
  await axe("orders");
});

for (const w of [390, 393, 430]) {
  await step(`${w}px: Orders fits without sideways scrolling`, async () => {
    await page.setViewportSize({ width: w, height: 860 });
    await page.goto(`${BASE}/orders`);
    await page.getByRole("button", { name: /^All/ }).click();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: path.join(OUT, `orders-${w}.png`) });
  });
}

await browser.close();
assert.equal(problems.length, 0, problems.join("\n"));
assert.deepEqual(external.filter((u) => !/^https:\/\/(www\.amazon\.co\.uk|www\.ebay\.co\.uk)\//.test(u)), [], "no other external requests");
console.log(`\nORDERS FLOW: ${checks.length} checks passed`);
