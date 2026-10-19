// LISTING SYSTEM — Listing Studio uses the captured eBay titles → SAVE DRAFT reopens in the draft
// editor → REGENERATE TITLE / IMPROVE DESCRIPTION / FILL ITEM SPECIFICS / keywords (facts only,
// with undo) → condition, quantity, SKU, postage service, returns → PREVIEW → save, reload, reopen
// → approve → CSV export with the new columns → bulk actions → phones + accessibility.
// Isolated REAL-EVIDENCE server; controlled fixtures read by the real Companion capture script.
//   PLAYWRIGHT_MODULE=… CHROMIUM_PATH=… [AXE_PATH=…] BASE_URL=http://localhost:3002 node tests/e2e/listing-system-flow.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3002";
assert(["localhost", "127.0.0.1"].includes(new URL(BASE).hostname), "local servers only");
const OUT = process.env.E2E_OUT ?? ".e2e/listing-system";
fs.mkdirSync(OUT, { recursive: true });
const DAY = 86_400_000;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NOW = new Date();
const fillDates = (h) => h.replace(/\{\{D:(\d+)\}\}/g, (_, n) => { const d = new Date(NOW.getTime() - Number(n) * DAY); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; });
const FX = (f) => fs.readFileSync(path.resolve("tests/fixtures/companion", f), "utf8");

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce", acceptDownloads: true });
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
const editor = () => page.getByTestId("draft-editor");
const toast = (re) => page.locator("[data-sonner-toast]", { hasText: re }).first().waitFor();

let productId = "";
await step("sign up and capture STATUS (Amazon) with its eBay sold + active results", async () => {
  await page.goto(`${BASE}/signup`);
  await page.fill("#email", `listing-${Date.now()}@example.com`);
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

await step("Listing Studio uses the captured eBay titles (search relevance is measured, not 'no competitor titles')", async () => {
  await page.goto(`${BASE}/studio/listing?product=${productId}`);
  await page.locator("#ls-title").waitFor();
  const scores = await page.getByTestId("listing-scores").innerText();
  assert(!/no competitor titles/i.test(scores), scores.slice(0, 300));
  assert.match(scores, /SEARCH RELEVANCE\s*\d+\/100/i);
});

let draftId = "";
await step("SAVE DRAFT carries the chosen title into the draft editor (reopenable by link)", async () => {
  const compact = page.locator("li", { hasText: "COMPACT" }).first();
  const chosen = (await compact.locator("p").first().innerText()).trim();
  await compact.getByRole("button", { name: "Use" }).click();
  await page.getByTestId("listing-save-draft").click();
  await page.waitForURL(/\/studio\/bulk\?draft=/);
  draftId = new URL(page.url()).searchParams.get("draft");
  await editor().waitFor();
  assert.equal(await page.inputValue("#draft-title"), chosen);
});

await step("REGENERATE TITLE cycles fact-based options and Undo restores the previous title", async () => {
  const before = await page.inputValue("#draft-title");
  await page.getByTestId("assist-regenerate-title").click();
  const after = await page.inputValue("#draft-title");
  assert.notEqual(after, before);
  assert.match(after, /STATUS/);
  assert.match(await page.getByTestId("assist-note").innerText(), /Title option \d+ of \d+/);
  await editor().getByRole("button", { name: "Undo" }).click();
  assert.equal(await page.inputValue("#draft-title"), before);
});

await step("FILL ITEM SPECIFICS adds facts only and lists what's missing; keywords come from the facts", async () => {
  // remove one fact-based specific, then let the assistant put it back (other values untouched)
  await editor().locator("summary", { hasText: "Item specifics" }).click();
  assert.equal(await editor().getByLabel("Brand", { exact: true }).inputValue(), "STATUS");
  await editor().getByLabel("Brand", { exact: true }).fill("");
  await page.getByTestId("assist-fill-specifics").click();
  const note = await page.getByTestId("assist-note").innerText();
  assert.match(note, /Added Brand from the product facts/);
  assert.match(note, /Not in the facts \(left blank\):/);
  assert.equal(await editor().getByLabel("Brand", { exact: true }).inputValue(), "STATUS");
  await page.getByTestId("assist-keywords").click();
  const chips = page.getByTestId("draft-keywords").getByRole("button", { name: /Remove keyword/ });
  assert((await chips.count()) >= 3);
  await page.fill("#draft-keyword-input", "extension lead 1m");
  await page.getByTestId("draft-keywords").getByRole("button", { name: "Add" }).click();
  assert(await page.getByTestId("draft-keywords").getByRole("button", { name: "Remove keyword extension lead 1m" }).isVisible());
});

await step("IMPROVE DESCRIPTION: buyer-facing, from the facts; seller details left out until entered", async () => {
  await page.getByTestId("assist-improve-description").click();
  const d = await page.inputValue("#draft-description");
  assert.match(d, /^OVERVIEW/);
  assert(!/\[/.test(d), "no placeholders");
  assert(!/Condition:/.test(d));
  assert.match(await page.getByTestId("assist-note").innerText(), /Left out until you enter them: Condition, Dispatch time, Postage service, Returns policy/);
});

await step("seller fields (condition list, quantity, handling, SKU, postage, returns, price) and description rebuilt with them", async () => {
  await page.fill("#draft-condition", "New");
  assert((await page.locator("#draft-condition-options option").count()) >= 5);
  await page.fill("#draft-category", "Extension Leads");
  await editor().getByLabel("Quantity confirmed").fill("3");
  await editor().getByLabel("Handling days").fill("1");
  await editor().locator("label", { hasText: "SKU" }).locator("input").fill("STATUS-4WS1M20");
  await page.fill("#draft-shipping-service", "Royal Mail Tracked 48");
  await page.fill("#draft-returns", "30 days, buyer pays return postage");
  await editor().getByLabel("Proposed selling price", { exact: true }).fill("12.99");
  await editor().getByLabel("Buyer postage", { exact: true }).fill("0");
  await page.getByTestId("assist-improve-description").click();
  const d = await page.inputValue("#draft-description");
  assert.match(d, /POSTAGE & RETURNS\nCondition: New\nDispatch: within 1 working day/);
  assert.match(d, /Postage: Royal Mail Tracked 48 \(free postage\)/);
  assert.match(await page.getByTestId("assist-note").innerText(), /Description rebuilt from the facts and your postage/);
});

await step("PREVIEW shows the draft as a buyer would read it", async () => {
  await page.getByTestId("assist-preview").click();
  const p = await page.getByTestId("listing-preview").innerText();
  assert.match(p, /£12\.99/);
  assert.match(p, /Free · Royal Mail Tracked 48/);
  assert.match(p, /New/);
  assert.match(p, /3 available/);
  assert.match(p, /Brand\s*STATUS/);
  assert(!/NaN|undefined|\[object Object\]/.test(p));
  await page.screenshot({ path: path.join(OUT, "preview-1440.png"), fullPage: false });
  await page.getByTestId("assist-preview").click();
});

await step("SAVE DRAFT persists every field; reload reopens the same draft", async () => {
  await editor().getByRole("button", { name: "Save draft", exact: true }).click();
  await toast(/1 draft saved/);
  await page.goto(`${BASE}/studio/bulk?draft=${draftId}`);
  await editor().waitFor();
  assert.equal(await page.inputValue("#draft-shipping-service"), "Royal Mail Tracked 48");
  assert.equal(await page.inputValue("#draft-returns"), "30 days, buyer pays return postage");
  assert(await page.getByTestId("draft-keywords").getByRole("button", { name: "Remove keyword extension lead 1m" }).isVisible());
  assert.match(await page.inputValue("#draft-description"), /POSTAGE & RETURNS/);
});

await step("approve and export: the CSV carries keywords, postage service and returns", async () => {
  await editor().getByRole("button", { name: "Approve draft", exact: true }).click();
  await toast(/1 draft approved/);
  await page.getByRole("checkbox", { name: /^Select STATUS/ }).first().check();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV", exact: true }).click();
  const file = path.join(OUT, "approved.csv");
  await (await download).saveAs(file);
  const [head, row] = fs.readFileSync(file, "utf8").split("\r\n");
  assert.match(head, /"Keywords","Postage service","Returns policy"$/);
  assert.match(row, /extension lead 1m/);
  assert.match(row, /"Royal Mail Tracked 48","30 days, buyer pays return postage"$/);
});

await step("bulk actions include Improve descriptions and Fill item specifics", async () => {
  assert(await page.getByRole("button", { name: "Improve descriptions" }).isVisible());
  assert(await page.getByRole("button", { name: "Fill item specifics" }).first().isVisible());
});

await step("accessibility: no serious violations in the draft editor", async () => axe("draft editor"));

for (const w of [390, 393, 430]) {
  await step(`${w}px: draft editor, assistant and preview fit without sideways scrolling`, async () => {
    await page.setViewportSize({ width: w, height: 860 });
    await page.goto(`${BASE}/studio/bulk?draft=${draftId}`);
    await editor().waitFor();
    await page.getByTestId("assist-preview").click();
    await page.getByTestId("listing-preview").waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.getByTestId("listing-assistant").scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT, `editor-${w}.png`) });
  });
}

await browser.close();
assert.equal(problems.length, 0, problems.join("\n"));
console.log(`\nLISTING SYSTEM FLOW: ${checks.length} checks passed`);
