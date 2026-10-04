// End-to-end UI check (Playwright). Not part of `npm test`; run against a running server:
//   BASE_URL=http://localhost:3000 node tests/e2e/ui-flow.mjs
// Playwright isn't a project dependency. Point PLAYWRIGHT_MODULE at an installed copy if it isn't resolvable,
// e.g. PLAYWRIGHT_MODULE=/path/to/node_modules/playwright/index.mjs. Screenshots go to E2E_OUT (default ./.e2e).
import fs from "node:fs";
import path from "node:path";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.env.E2E_OUT ?? path.resolve(".e2e");
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const problems = [];
const problemDetails = [];
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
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
  await page.fill("#amazon-url", "https://www.ebay.co.uk/itm/123456789012");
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
  for (const t of ["Competitor listings", "How we searched"]) await page.getByText(t, { exact: false }).first().waitFor({ timeout: 20000 });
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
  const links = page.locator("main a[href*='?analysis=']");
  if ((await links.count()) < 2) throw new Error("expected at least 2 history entries after a refresh");
  await links.nth(1).click();
  await page.waitForURL(/\?analysis=/, { timeout: 20000 });
  await page.getByText("Competitor listings").first().waitFor({ timeout: 20000 });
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

await step("seller research (demo seller)", async () => {
  await page.goto(`${BASE}/sellers`);
  await page.getByRole("button", { name: "homeharbour_uk" }).first().click();
  await page.getByRole("button", { name: "Research seller" }).click();
  await page.getByText("Feedback count").waitFor({ timeout: 30000 });
  await page.waitForLoadState("networkidle").catch(() => {});
  await assertCleanText("seller research");
  await shot("sellers-result");
});

const PAGES = [
  ["/dashboard", "Dashboard"],
  ["/analyse", "Analyse Product"],
  ["/scanner", "Scanner"],
  ["/competitors", "Competitors"],
  ["/sellers", "Seller Research"],
  ["/discover", "Discover"],
  ["/watchlist", "Watchlist"],
  ["/alerts", "Alerts"],
  ["/history", "History"],
  ["/settings", "Settings"],
  ["/supplier-match", "Supplier Match"],
  ["/calculator", "Profit Calculator"],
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
  await page.getByText("Competitor listings").first().waitFor({ timeout: 20000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 2) throw new Error(`horizontal overflow of ${overflow}px at 390px`);
  await shot("mobile-product");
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
