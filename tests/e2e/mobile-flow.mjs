// Phone-first UI check (Playwright, 390×844, touch). Not part of `npm test`; run against a running server:
//   BASE_URL=http://localhost:3000 node tests/e2e/mobile-flow.mjs
// Same conventions as ui-flow.mjs: PLAYWRIGHT_MODULE points at an installed Playwright if it isn't resolvable,
// screenshots go to E2E_OUT (default ./.e2e/mobile). Uses demo data (ALLOW_DEMO_DATA=true on the server).
import fs from "node:fs";
import path from "node:path";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.env.E2E_OUT ?? path.resolve(".e2e/mobile");
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const problems = [];
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
await context.addInitScript(() => { try { localStorage.setItem("arbitra.advanced", "open"); } catch {} }); // detail sections are checked here; the closed default is covered by market-intelligence-flow
const page = await context.newPage();
let currentStep = "setup";

page.on("console", (m) => {
  if (m.type() !== "error") return;
  const text = m.text();
  if (/^Failed to load resource: the server responded with a status of 4\d\d/.test(text)) return;
  problems.push(`[${currentStep}] console: ${text.slice(0, 300)}`);
});
page.on("pageerror", (e) => problems.push(`[${currentStep}] pageerror: ${e.message.slice(0, 300)}`));
page.on("response", (r) => {
  if (r.url().startsWith(BASE) && r.status() >= 500) problems.push(`[${currentStep}] HTTP ${r.status()} ${r.url().replace(BASE, "")}`);
});

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60);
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
const shot = async (name) => {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.screenshot({ path: path.join(OUT, `${slug(name)}.png`), fullPage: true, caret: "initial" });
};

/** The page must fit a 390px phone: no sideways scrolling of the document. Wide tables scroll inside their own box. */
async function assertNoOverflow(label) {
  const o = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth - window.innerWidth, body: document.body.scrollWidth - window.innerWidth }));
  const over = Math.max(o.doc, o.body);
  if (over > 1) {
    const culprits = await page.evaluate(() =>
      [...document.querySelectorAll("main *")]
        .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1 && getComputedStyle(el).position !== "fixed")
        .filter((el) => !el.closest("[data-slot=table-container], .overflow-x-auto, .overflow-auto, .overflow-hidden"))
        .slice(0, 4)
        .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`),
    );
    throw new Error(`horizontal overflow of ${over}px on ${label}: ${culprits.join(" | ")}`);
  }
}
async function assertCleanText(label) {
  const text = await page.locator("main").innerText();
  for (const bad of ["NaN", "undefined", "[object Object]", "Invalid Date", "Infinity"]) {
    const re = new RegExp(`(^|[^A-Za-z])${bad.replace(/[[\]]/g, "\\$&")}([^A-Za-z]|$)`);
    if (re.test(text)) throw new Error(`"${bad}" rendered on ${label}`);
  }
}
/** Interactive controls on a phone must be comfortably tappable. Reports the smallest offenders (inline text links excluded). */
async function smallTargets() {
  return page.evaluate(() =>
    [...document.querySelectorAll("button, [role=tab], input:not([type=hidden]), select, nav a")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && (r.height < 24 || r.width < 24);
      })
      .map((el) => `${el.tagName.toLowerCase()}[${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 24)}]`),
  );
}

const email = `mobile-${Date.now()}@example.com`;
let productUrl = "";
const productId = () => productUrl.split("/").pop();

console.log(`Mobile E2E (390×844) against ${BASE}`);

await step("sign up on a phone", async () => {
  await page.goto(`${BASE}/signup`);
  await assertNoOverflow("signup");
  await shot("m-signup");
  await page.fill("#email", email);
  await page.fill("#password", "correct-horse-battery");
  await page.locator("form button[type=submit]").click();
  await page.waitForURL("**/dashboard", { timeout: 30000 });
});

await step("core: command center fits, tab bar and quick actions present", async () => {
  await page.locator("main h1").first().waitFor({ timeout: 20000 });
  await page.locator('[data-testid="mobile-tabbar"]').waitFor();
  if (await page.locator("aside").first().isVisible()) throw new Error("desktop sidebar is visible on a phone");
  await assertNoOverflow("command center");
  await assertCleanText("command center");
  await shot("m-core");
});

await step("quick actions sheet: quick analyse a demo product", async () => {
  await page.locator('[data-testid="quick-actions"]').tap();
  await page.locator("#quick-url").waitFor({ timeout: 5000 });
  for (const label of ["Capture data", "Ask the analyst", "Run agents", "Profit check", "Signals", "Sellers"]) await page.getByRole("link", { name: new RegExp(label) }).first().waitFor();
  await shot("m-quick-actions");
  await page.fill("#quick-url", "https://www.amazon.co.uk/dp/B0DEMO0001");
  await page.getByRole("button", { name: "Analyse", exact: true }).tap();
  await page.waitForURL(/\/analyse\?url=/, { timeout: 15000 });
  if (!(await page.inputValue("#amazon-url")).includes("B0DEMO0001")) throw new Error("quick analyse didn't prefill the analyser");
  await assertNoOverflow("analyse");
  await page.locator("main form button[type=submit]").first().tap();
  await page.locator('[data-testid="analyse-progress"]').or(page.locator("main h1")).first().waitFor({ timeout: 10000 });
  await page.waitForURL(/\/products\/[^/?]+/, { timeout: 60000 });
  productUrl = page.url().split("?")[0];
});

await step("product: readings first, section nav scrolls sideways, no page overflow", async () => {
  await page.getByText("Competitor listings", { exact: true }).first().waitFor({ timeout: 20000 });
  await page.locator('nav[aria-label="Sections"]').waitFor();
  await assertNoOverflow("product");
  await assertCleanText("product");
  await shot("m-product");
});

await step("product: External intelligence panel fits a phone", async () => {
  const panel = page.locator('[data-testid="external-panel"]');
  await panel.scrollIntoViewIfNeeded();
  await panel.waitFor({ timeout: 20000 });
  await assertNoOverflow("product external");
  await panel.screenshot({ path: path.join(OUT, "m-product-external.png") });
});

await step("settings: External intelligence section fits a phone", async () => {
  await page.goto(`${BASE}/settings#external`);
  await page.locator('[data-testid="external-intelligence-settings"]').waitFor({ timeout: 20000 });
  await assertNoOverflow("settings external");
  await page.locator('[data-testid="external-intelligence-settings"]').screenshot({ path: path.join(OUT, "m-settings-external.png") });
  await page.goBack().catch(() => {});
});

await step("tab bar: Market → Market Pulse", async () => {
  await page.locator('[data-testid="mobile-tabbar"]').getByRole("link", { name: "Market" }).tap();
  await page.waitForURL(/\/pulse/, { timeout: 15000 });
  await page.locator("#pulse-high_opportunity").waitFor({ timeout: 20000 });
  await assertNoOverflow("market pulse");
  await shot("m-market");
});

await step("tab bar: Analyst — docked question box above the tab bar", async () => {
  await page.locator('[data-testid="mobile-tabbar"]').getByRole("link", { name: "Analyst" }).tap();
  await page.waitForURL(/\/analyst/, { timeout: 15000 });
  const box = page.locator("main textarea, main input[type=text]").first();
  await box.waitFor({ timeout: 15000 });
  const [b, bar] = await Promise.all([box.boundingBox(), page.locator('[data-testid="mobile-tabbar"]').boundingBox()]);
  if (b && bar && b.y + b.height > bar.y + 1) throw new Error("the question box is hidden behind the tab bar");
  await assertNoOverflow("analyst");
  await shot("m-analyst");
});

await step("tab bar: Agents — live run on a phone", async () => {
  await page.locator('[data-testid="mobile-tabbar"]').getByRole("link", { name: "Agents" }).tap();
  await page.waitForURL(/\/agents/, { timeout: 15000 });
  await page.fill('[data-testid="agents-objective"]', "Should I sell this product?");
  await page.locator('[data-testid="agents-run"]').tap();
  await page.locator('[data-testid="core-verdict"]').waitFor({ timeout: 60000 });
  await page.locator('[data-testid="agent-pipeline-graph"]').first().waitFor();
  await assertNoOverflow("agents run");
  await assertCleanText("agents run");
  await shot("m-agents");
});

await step("seller research shows phone cards, not a squeezed table", async () => {
  await page.goto(`${BASE}/sellers`);
  await page.getByText("Advanced filters and live listing lookup", { exact: true }).click();
  await page.getByRole("button", { name: "homeharbour_uk" }).first().tap();
  await page.getByRole("button", { name: "Research seller" }).tap();
  await page.getByText("Feedback count").waitFor({ timeout: 30000 });
  await page.waitForLoadState("networkidle").catch(() => {});
  const cards = page.locator('[data-testid="seller-rows-mobile"]');
  if ((await cards.count()) && !(await cards.isVisible())) throw new Error("seller phone cards are hidden");
  await assertNoOverflow("seller research");
  await shot("m-seller");
});

await step("competitors show phone cards", async () => {
  await page.goto(`${BASE}/competitors?product=${productId()}`);
  await page.locator('[data-testid="competitor-cards"]').waitFor({ timeout: 20000 });
  if (await page.locator("main table").first().isVisible()) throw new Error("the 14-column table is visible on a phone");
  await assertNoOverflow("competitors");
  await shot("m-competitors");
});

await step("profit check: results readable, inputs numeric", async () => {
  await page.goto(`${BASE}/calculator?product=${productId()}`);
  await page.getByText("Risk-adjusted profit").first().waitFor({ timeout: 20000 });
  const mode = await page.getAttribute("#pc-supplierPrice", "inputmode");
  if (mode !== "decimal") throw new Error(`supplier cost input has inputmode=${mode}`);
  await assertNoOverflow("profit");
  await shot("m-profit");
});

await step("signals page fits", async () => {
  await page.goto(`${BASE}/signals`);
  await page.locator("main h1").first().waitFor({ timeout: 20000 });
  await assertNoOverflow("signals");
  await shot("m-signals");
});

const PAGES = [
  "/seasonal",
  "/scanner",
  "/discover",
  "/supplier-match",
  "/sniper",
  "/actions",
  `/studio/listing?product=__P__`,
  `/studio/creative?product=__P__`,
  `/autopsy?product=__P__`,
  "/data",
  "/companion",
  "/watchlist",
  "/alerts",
  "/history",
  "/settings",
];
for (const p of PAGES) {
  await step(`fits a phone: ${p.split("?")[0]}`, async () => {
    await page.goto(`${BASE}${p.replace("__P__", productId())}`);
    await page.locator("main h1").first().waitFor({ timeout: 20000 });
    await page.waitForLoadState("networkidle").catch(() => {});
    await assertNoOverflow(p);
    await assertCleanText(p);
    if (["/data", "/settings", "/studio/listing", "/autopsy"].includes(p.split("?")[0])) await shot(`m-${p.split("?")[0]}`);
  });
}

await step("menu: full navigation sheet opens and navigates", async () => {
  await page.goto(`${BASE}/dashboard`);
  await page.getByRole("button", { name: "Open navigation" }).tap();
  await page.getByRole("link", { name: "Seasonal Intelligence" }).tap();
  await page.waitForURL(/\/seasonal/, { timeout: 15000 });
});

await step("tap targets are at least 24px", async () => {
  await page.goto(`${BASE}/dashboard`);
  await page.locator("main h1").first().waitFor({ timeout: 20000 });
  const small = await smallTargets();
  if (small.length) throw new Error(`small tap targets: ${small.slice(0, 8).join(", ")}`);
});

await browser.close();
const passed = results.filter((r) => r.ok).length;
fs.writeFileSync(path.join(OUT, "mobile-results.json"), JSON.stringify({ results, problems }, null, 2));
if (problems.length) {
  console.log(`\nBrowser problems (${problems.length}):`);
  for (const p of [...new Set(problems)].slice(0, 20)) console.log(`  ! ${p}`);
}
console.log(`\n${passed}/${results.length} steps passed`);
process.exit(passed === results.length && !problems.length ? 0 : 1);
