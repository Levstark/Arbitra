// LISTING STUDIO TITLE SCORE — the score shown is always for the CURRENT title in the editor:
// empty → no score (never the generated title's score); short → low; edited → rescored. Generated
// titles keep counts with their compound word ("4 Way Socket Extension Lead", never "Way Socket").
// Isolated REAL-EVIDENCE server; controlled fixtures read by the real Companion capture script.
//   PLAYWRIGHT_MODULE=… CHROMIUM_PATH=… [AXE_PATH=…] BASE_URL=http://localhost:3002 node tests/e2e/listing-title-score-flow.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3002";
assert(["localhost", "127.0.0.1"].includes(new URL(BASE).hostname), "local servers only");
const OUT = process.env.E2E_OUT ?? ".e2e/listing-title-score";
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
page.on("pageerror", (e) => problems.push(`Uncaught browser error: ${e.message.slice(0, 160)}`));
page.on("response", (r) => { if (r.url().startsWith(BASE) && r.status() >= 500) problems.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`); });
async function step(name, fn) { await fn(); checks.push(name); console.log(`✓ ${name}`); }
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
const titleCard = async () => (await page.getByTestId("listing-scores").locator(":scope > *").first().innerText()).replace(/\s+/g, " ");
const cardScore = async () => (await titleCard()).match(/TITLE SCORE\s*(\S+)\/100/i)?.[1] ?? null;

let productId = "";
await step("sign up and capture STATUS (Amazon) with its eBay results", async () => {
  await page.goto(`${BASE}/signup`);
  await page.fill("#email", `title-score-${Date.now()}@example.com`);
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

await step("generated title keeps '4 Way' and its score matches the title in the editor", async () => {
  await page.goto(`${BASE}/studio/listing?product=${productId}`);
  await page.locator("#ls-title").waitFor();
  const title = await page.inputValue("#ls-title");
  assert.match(title, /\b4 Way Socket Extension Lead\b/, title);
  const live = await page.locator("#ls-title ~ p").first().innerText();
  const liveScore = live.match(/TITLE SCORE (\d+)/)?.[1];
  assert(liveScore, live);
  assert.equal(await cardScore(), liveScore, "the title card scores the title in the editor");
  assert.match(await page.getByTestId("listing-scored-on").innerText(), /your current title/);
  await page.screenshot({ path: path.join(OUT, "1-generated.png") });
});

await step("empty title: no score at all — never the generated title's score", async () => {
  await page.fill("#ls-title", "");
  assert.equal(await cardScore(), "—");
  assert.match(await titleCard(), /Enter a title to score it/);
  assert.match(await page.getByTestId("listing-scored-on").innerText(), /empty, so it has no title score/);
  await page.screenshot({ path: path.join(OUT, "2-empty.png") });
});

await step("short title scores low; an edited full title is rescored", async () => {
  await page.fill("#ls-title", "Lead");
  const short = Number(await cardScore());
  assert(short < 50, `short title scored ${short}`);
  assert.match(await titleCard(), /Poor title|Weak title/);
  await page.fill("#ls-title", "STATUS 4 Way Socket Extension Lead 1m White 4WS1M20");
  const full = Number(await cardScore());
  assert(full > short + 30, `edited title ${full} vs short ${short}`);
  const live = await page.locator("#ls-title ~ p").first().innerText();
  assert.equal(String(full), live.match(/TITLE SCORE (\d+)/)?.[1]);
});

await step("choosing a title option scores that option", async () => {
  const option = page.locator("li", { hasText: "COMPACT" }).first();
  const optionScore = (await option.innerText()).match(/score (\d+)/)?.[1];
  await option.getByRole("button", { name: "Use" }).click();
  assert.equal(await cardScore(), optionScore);
});

for (const w of [390, 430]) {
  await step(`${w}px: score cards and caption fit without sideways scrolling`, async () => {
    await page.setViewportSize({ width: w, height: 860 });
    await page.fill("#ls-title", "");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.getByTestId("listing-scored-on").scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT, `phone-${w}.png`) });
  });
}

if (process.env.AXE_PATH) {
  await step("accessibility: no serious violations on Listing Studio", async () => {
    await page.addScriptTag({ path: process.env.AXE_PATH });
    const a = await page.evaluate(() => window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } }));
    const v = a.violations.filter((x) => ["serious", "critical"].includes(x.impact));
    assert.equal(v.length, 0, v.map((x) => x.id).join(", "));
  });
}

await browser.close();
assert.equal(problems.length, 0, problems.join("\n"));
console.log(`\nLISTING TITLE SCORE FLOW: ${checks.length} checks passed`);
