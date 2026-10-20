// SHARE TO ARBITRA — the installed PWA's Web Share Target. A phone shares a product page (often as
// text containing the link) → /share → Analyse Product with that link. Text without a link is shown
// with next steps; nothing is invented. Signed-out shares go through login and come back.
//   PLAYWRIGHT_MODULE=… CHROMIUM_PATH=… [AXE_PATH=…] BASE_URL=http://localhost:3002 node tests/e2e/share-target-flow.mjs
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3002";
assert(["localhost", "127.0.0.1"].includes(new URL(BASE).hostname), "local servers only");
const OUT = process.env.E2E_OUT ?? ".e2e/share";
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const context = await browser.newContext({ viewport: { width: 393, height: 852 }, reducedMotion: "reduce", isMobile: true, hasTouch: true });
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

const LINK = "https://www.amazon.co.uk/dp/B0STATUS41";
const shared = `/share?title=${encodeURIComponent("STATUS 4 Way Extension Lead")}&text=${encodeURIComponent(`Have a look ${LINK}.`)}`;

try {
  await step("the manifest declares the share target", async () => {
    const m = await (await page.request.get(`${BASE}/manifest.webmanifest`)).json();
    assert.deepEqual(m.share_target, { action: "/share", method: "GET", params: { title: "title", text: "text", url: "url" } });
  });

  await step("a signed-out share goes to login and keeps what was shared", async () => {
    await page.goto(`${BASE}${shared}`);
    await page.waitForURL("**/login**");
    const next = new URL(new URL(page.url()).searchParams.get("next"), BASE);
    assert.equal(next.pathname, "/share");
    assert.equal(next.searchParams.get("text"), `Have a look ${LINK}.`);
  });

  await step("after signing up, a shared link opens Analyse Product with that link", async () => {
    await page.goto(`${BASE}/signup`);
    await page.fill("#email", `share-${Date.now()}@example.com`);
    await page.fill("#password", "correct-horse-battery");
    await page.locator("form button[type=submit]").click();
    await page.waitForURL("**/dashboard");
    await page.goto(`${BASE}${shared}`);
    await page.waitForURL("**/analyse**");
    assert.equal(new URL(page.url()).searchParams.get("url"), LINK);
    assert.equal(await page.locator("input[value='" + LINK + "']").count() > 0 || (await page.content()).includes("B0STATUS41"), true, "the shared link reaches Analyse Product");
  });

  await step("text without a link is shown as text with next steps; no product is invented", async () => {
    await page.goto(`${BASE}/share?title=${encodeURIComponent("Extension lead")}&text=${encodeURIComponent("4 way, 1m")}`);
    await page.getByTestId("shared-text").waitFor();
    assert.equal(await page.getByTestId("shared-text").textContent(), "Extension lead — 4 way, 1m");
    await page.getByRole("link", { name: "Ask the analyst" }).waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no horizontal scroll at 393px");
    await axe("share text");
    await page.screenshot({ path: path.join(OUT, "393-share-text.png"), fullPage: true });
  });

  await step("an empty or non-web share is refused plainly", async () => {
    await page.goto(`${BASE}/share?url=${encodeURIComponent("javascript:alert(1)")}`);
    await page.getByRole("heading", { name: "Nothing to analyse in what was shared" }).waitFor();
    assert.equal(await page.getByTestId("shared-text").count(), 0);
  });

  assert.deepEqual(problems, []);
  console.log(`SHARE TARGET FLOW: ${checks.length} checks passed`);
} finally {
  await browser.close();
}
