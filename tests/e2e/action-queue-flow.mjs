// ACTION QUEUE + eBay WRITE BOUNDARY — a product that sells, the user's own eBay listing imported
// from a Seller Hub listings report (custom label = ASIN) priced below the minimum viable price →
// PRICE ACTION REQUIRED with the exact price; the supplier page later shows it unavailable →
// STOCK ACTION REQUIRED (quantity → 0, needs explicit confirmation); an approved draft → EXPORT
// READY; eBay write shows NEEDS AUTHORISED EBAY CONNECTION and nothing claims an update happened.
// Isolated REAL-EVIDENCE server; controlled fixtures read by the real Companion capture script.
//   PLAYWRIGHT_MODULE=… CHROMIUM_PATH=… [AXE_PATH=…] BASE_URL=http://localhost:3002 node tests/e2e/action-queue-flow.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3002";
assert(["localhost", "127.0.0.1"].includes(new URL(BASE).hostname), "local servers only");
const OUT = process.env.E2E_OUT ?? ".e2e/action-queue";
fs.mkdirSync(OUT, { recursive: true });
const DAY = 86_400_000;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NOW = new Date();
const fillDates = (h) => h.replace(/\{\{D:(\d+)\}\}/g, (_, n) => { const d = new Date(NOW.getTime() - Number(n) * DAY); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; });
const FX = (f) => fs.readFileSync(path.resolve("tests/fixtures/companion", f), "utf8");

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
await context.route("https://m.media-amazon.com/**", (r) => r.fulfill({ status: 404, body: "" }));
const page = await context.newPage();
page.setDefaultTimeout(30000);
const problems = [];
const checks = [];
const posts = [];
page.on("pageerror", (e) => problems.push(`Uncaught browser error: ${e.message.slice(0, 160)}`));
page.on("response", (r) => { if (r.url().startsWith(BASE) && r.status() >= 500) problems.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`); });
page.on("request", (r) => { if (!r.url().startsWith(BASE) && !r.url().startsWith("data:") && r.method() !== "GET") posts.push(r.url()); });
async function step(name, fn) { await fn(); checks.push(name); console.log(`✓ ${name}`); }
async function axe(label) {
  if (!process.env.AXE_PATH) return;
  await page.addScriptTag({ path: process.env.AXE_PATH });
  const a = await page.evaluate(() => window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } }));
  const v = a.violations.filter((x) => ["serious", "critical"].includes(x.impact));
  assert.equal(v.length, 0, `${label}: serious accessibility violations (${v.map((x) => x.id).join(", ")})`);
}
async function capture(token, file, url, options = {}, transform = (h) => h) {
  const p = await context.newPage();
  await p.route(`${new URL(url).origin}/**`, (route) => route.fulfill({ status: 200, contentType: "text/html", body: transform(fillDates(FX(file))) }));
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
const item = (kind) => page.getByTestId("action-item").and(page.locator(`[data-kind="${kind}"]`)).first();

let productId = "";
let token = "";
await step("sign up, set postage, capture STATUS (Amazon) with its eBay sold + active results", async () => {
  await page.goto(`${BASE}/signup`);
  await page.fill("#email", `actions-${Date.now()}@example.com`);
  await page.fill("#password", "correct-horse-battery");
  await page.locator("form button[type=submit]").click();
  await page.waitForURL("**/dashboard");
  const cur = (await (await page.request.get(`${BASE}/api/settings`)).json());
  const settings = (cur.data ?? cur).settings;
  assert.equal((await page.request.put(`${BASE}/api/settings`, { data: { ...settings, fees: { ...settings.fees, postageCostPerOrder: 1.2 } } })).ok(), true);
  await page.goto(`${BASE}/companion`);
  await page.locator('[data-testid="token-create"]').click();
  token = (await page.locator('[data-testid="token-value"]').innerText()).trim();
  productId = (await capture(token, "amazon-status-extension.html", "https://www.amazon.co.uk/dp/B0STATUS41", { createProduct: true })).product.id;
  const q = "STATUS+4+Way+Socket+Extension+Lead";
  await capture(token, "ebay-status-sold.html", `https://www.ebay.co.uk/sch/i.html?_nkw=${q}&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240`, { productId });
  await capture(token, "ebay-status-active.html", `https://www.ebay.co.uk/sch/i.html?_nkw=${q}&_ipg=240`, { productId });
});

await step("import my own eBay listing (Seller Hub listings report, custom label = ASIN) in the Data Inbox", async () => {
  const d = new Date(NOW.getTime() - 3 * DAY);
  const start = `${String(d.getUTCDate()).padStart(2, "0")}-${MON[d.getUTCMonth()]}-${String(d.getUTCFullYear()).slice(2)}`;
  const csv = [
    '"Item number","Title","Variation details","Custom label (SKU)","Available quantity","Format","Currency","Start price","Auction Buy It Now price","Reserve price","Current price","Sold quantity","Watchers","Bids","Start date","End date","eBay category 1 name","eBay category 1 number","Condition","Listing site"',
    `"1234567890","STATUS 4 Way Socket Extension Lead 1m White","","B0STATUS41","4","FIXED_PRICE","GBP","1.00","","","1.00","2","1","0","${start}","","Extension Leads","20614","New","UK"`,
  ].join("\n");
  const file = path.join(os.tmpdir(), `listings-${Date.now()}.csv`);
  fs.writeFileSync(file, csv);
  await page.goto(`${BASE}/data`);
  await page.getByTestId("import-file").setInputFiles(file);
  await page.getByTestId("import-preview").waitFor();
  await page.getByTestId("import-confirm").click();
  // the preview closes only when the import has been stored
  await page.getByTestId("import-preview").waitFor({ state: "detached", timeout: 60000 });
  assert.equal(await page.getByTestId("import-error").count(), 0);
});

await step("Command Center shows the action queue at a glance", async () => {
  await page.goto(`${BASE}/dashboard`);
  const s = await page.getByTestId("action-summary").innerText();
  assert.match(s, /PRICE ACTION REQUIRED/);
});

await step("PRICE ACTION REQUIRED: exact minimum viable price, evidence, Seller Hub instruction; eBay write needs an authorised connection", async () => {
  await page.goto(`${BASE}/actions`);
  assert.match(await page.getByTestId("write-status").innerText(), /EBAY WRITE: NEEDS AUTHORISED EBAY CONNECTION/);
  const a = item("price");
  const t = await a.innerText();
  assert.match(t, /PRICE ACTION REQUIRED/);
  assert.match(t, /URGENT/);
  assert.match(await a.getByTestId("action-change").innerText(), /^Price: £1\.00 → £\d+\.\d\d$/);
  assert.match(await a.getByTestId("action-instruction").innerText(), /revise item 1234567890 \(SKU B0STATUS41\): set the price to £\d+\.\d\d/);
  assert(await a.getByRole("button", { name: /Apply on eBay · needs authorised connection/ }).isDisabled());
  assert(!/published|updated on ebay/i.test(t), "nothing claims eBay changed");
  await page.screenshot({ path: path.join(OUT, "queue-1440.png") });
});

await step("approve the price change, apply it yourself, mark it done (moves to Done)", async () => {
  const a = item("price");
  await a.getByTestId("action-approve").click();
  await page.getByText("Approved — apply it in Seller Hub").first().waitFor();
  await item("price").getByTestId("action-done").click();
  await page.getByText("Marked done").first().waitFor();
  await page.getByRole("button", { name: /Done \/ dismissed/ }).click();
  assert.match(await item("price").innerText(), /Done \(applied by you\)/);
  await page.reload();
  await page.getByRole("button", { name: /Done \/ dismissed/ }).click();
  assert.match(await item("price").innerText(), /Done \(applied by you\)/);
});

await step("an approved listing draft is EXPORT READY · NEEDS AUTHORISED EBAY CONNECTION and joins the queue", async () => {
  await page.goto(`${BASE}/studio/listing?product=${productId}`);
  await page.getByTestId("listing-save-draft").click();
  await page.waitForURL(/\/studio\/bulk\?draft=/);
  const editor = page.getByTestId("draft-editor");
  await editor.waitFor();
  assert.match(await page.getByTestId("bulk-write-status").innerText(), /NEEDS AUTHORISED EBAY CONNECTION/);
  assert.match(await page.getByTestId("publish-state").innerText(), /NEEDS REVIEW/);
  await page.fill("#draft-condition", "New");
  await page.fill("#draft-category", "Extension Leads");
  await editor.getByLabel("Quantity confirmed").fill("2");
  await editor.getByLabel("Handling days").fill("1");
  await editor.getByLabel("Proposed selling price", { exact: true }).fill("12.99");
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  await page.locator("[data-sonner-toast]", { hasText: /1 draft saved/ }).first().waitFor();
  await editor.getByRole("button", { name: "Approve draft", exact: true }).click();
  await page.locator("[data-sonner-toast]", { hasText: /1 draft approved/ }).first().waitFor();
  const ps = await page.getByTestId("publish-state").innerText();
  assert.match(ps, /EXPORT READY · NEEDS AUTHORISED EBAY CONNECTION/);
  assert.match(ps, /numeric eBay category ID/);
  await page.goto(`${BASE}/actions`);
  await page.getByRole("button", { name: /^Listings/ }).click();
  assert.match(await item("listing").innerText(), /EXPORT READY/);
});

await step("supplier page later shows the product unavailable → STOCK ACTION REQUIRED (quantity 4 → 0) needing explicit confirmation", async () => {
  const again = await capture(token, "amazon-status-extension.html", "https://www.amazon.co.uk/dp/B0STATUS41", { createProduct: true }, (h) => h.replace("<span>In stock</span>", "<span>Currently unavailable. We don't know when or if this item will be back in stock.</span>"));
  assert.equal(again.product.id, productId, "the same product");
  await page.goto(`${BASE}/actions`);
  await page.getByRole("button", { name: /^Stock/ }).click();
  const a = item("stock");
  assert.match(await a.getByTestId("action-change").innerText(), /^Quantity: 4 → 0$/);
  assert(await a.getByTestId("action-approve").isDisabled(), "approval waits for confirmation");
  await a.getByTestId("action-confirm").check();
  await a.getByTestId("action-approve").click();
  await page.getByText("Approved — apply it in Seller Hub").first().waitFor();
  assert.match(await item("stock").innerText(), /Approved — apply in Seller Hub/);
});

await step("accessibility: no serious violations on the Action Queue", async () => axe("action queue"));

for (const w of [390, 393, 430]) {
  await step(`${w}px: Action Queue fits without sideways scrolling`, async () => {
    await page.setViewportSize({ width: w, height: 860 });
    await page.goto(`${BASE}/actions`);
    await page.getByTestId("action-queue").waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: path.join(OUT, `queue-${w}.png`) });
  });
}

await browser.close();
assert.equal(problems.length, 0, problems.join("\n"));
assert.equal(posts.length, 0, `no requests to external services: ${posts.join(", ")}`);
console.log(`\nACTION QUEUE FLOW: ${checks.length} checks passed`);
