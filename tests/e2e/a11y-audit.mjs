// Accessibility audit with axe-core, desktop (1440) and phone (390) — every main page. Not part of `npm test`.
//   BASE_URL=http://localhost:3000 AXE_PATH=/path/to/axe-core/axe.min.js node tests/e2e/a11y-audit.mjs
// axe-core is NOT a project dependency: install it anywhere (e.g. `npm i axe-core --prefix /tmp/tools`) and point AXE_PATH at axe.min.js.
// Fails on serious/critical WCAG 2.1 A/AA violations; minor/moderate ones are listed for follow-up. Uses demo data.
import fs from "node:fs";
import path from "node:path";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.env.E2E_OUT ?? path.resolve(".e2e/a11y");
const AXE = process.env.AXE_PATH;
if (!AXE || !fs.existsSync(AXE)) {
  console.error("Set AXE_PATH to axe-core's axe.min.js (axe-core isn't a project dependency).");
  process.exit(2);
}
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
await context.addInitScript(() => { try { localStorage.setItem("arbitra.advanced", "open"); } catch {} }); // detail sections are checked here; the closed default is covered by market-intelligence-flow
const page = await context.newPage();

console.log(`Accessibility audit against ${BASE}`);
// an account with one analysed demo product, so pages render real content rather than empty states
await page.goto(`${BASE}/signup`);
await page.fill("#email", `a11y-${Date.now()}@example.com`);
await page.fill("#password", "correct-horse-battery");
await page.locator("form button[type=submit]").click();
await page.waitForURL("**/dashboard", { timeout: 30000 });
await page.goto(`${BASE}/analyse?url=${encodeURIComponent("https://www.amazon.co.uk/dp/B0DEMO0001")}`);
await page.locator("main form button[type=submit]").first().click();
await page.waitForURL(/\/products\/[^/?]+/, { timeout: 60000 });
const productUrl = page.url().split("?")[0];
const pid = productUrl.split("/").pop();

const PAGES = [
  "/dashboard",
  "/signals",
  "/analyse",
  `/products/${pid}`,
  "/pulse",
  "/analyst",
  "/agents",
  "/seasonal",
  "/sellers",
  "/competitors",
  "/scanner",
  "/discover",
  `/studio/listing?product=${pid}`,
  `/studio/creative?product=${pid}`,
  `/autopsy?product=${pid}`,
  `/calculator?product=${pid}`,
  "/supplier-match",
  "/sniper",
  "/actions",
  "/data",
  "/companion",
  "/watchlist",
  "/alerts",
  "/history",
  "/settings",
];

const blocking = [];
const advisory = [];
const report = [];
for (const viewport of [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
]) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  for (const p of PAGES) {
    await page.goto(`${BASE}${p}`);
    await page.locator("main h1").first().waitFor({ timeout: 20000 }).catch(() => {});
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.addScriptTag({ path: AXE });
    const res = await page.evaluate(async () => {
      const r = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }, resultTypes: ["violations"] });
      return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map((n) => n.target.join(" ")) }));
    });
    const label = `${viewport.name} ${p.split("?")[0].replace(pid, ":id")}`;
    report.push({ page: label, violations: res });
    const bad = res.filter((v) => v.impact === "serious" || v.impact === "critical");
    for (const v of bad) blocking.push(`${label}: ${v.id} (${v.impact}, ${v.nodes}×) — ${v.help} → ${v.targets.join(" ; ")}`);
    for (const v of res.filter((x) => !bad.includes(x))) advisory.push(`${label}: ${v.id} (${v.impact}, ${v.nodes}×) — ${v.help}`);
    console.log(`  ${bad.length ? "✗" : "✓"} ${label}${res.length ? ` — ${res.map((v) => `${v.id}:${v.impact}`).join(", ")}` : ""}`);
  }
}

// keyboard: the skip link is the first tab stop and moves focus to the main content
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(`${BASE}/dashboard`);
await page.keyboard.press("Tab");
const firstFocus = await page.evaluate(() => ({ text: document.activeElement?.textContent?.trim(), href: document.activeElement?.getAttribute("href") }));
if (firstFocus.href !== "#main") blocking.push(`keyboard: first tab stop is "${firstFocus.text}" (${firstFocus.href}), expected the skip link to #main`);
else console.log("  ✓ keyboard: skip link is the first tab stop");
// keyboard: ⌘K / Ctrl+K opens the command palette with focus in its input, Esc closes it
await page.keyboard.press("Control+k");
const paletteFocused = await page.locator('[data-testid="command-input"]').evaluate((el) => el === document.activeElement).catch(() => false);
if (!paletteFocused) blocking.push("keyboard: Ctrl+K didn't open the command palette with focus in its input");
else console.log("  ✓ keyboard: Ctrl+K opens the palette with focus in its input");
await page.keyboard.press("Escape");

await browser.close();
fs.writeFileSync(path.join(OUT, "a11y-report.json"), JSON.stringify({ blocking, advisory, report }, null, 2));
if (advisory.length) {
  console.log(`\nAdvisory (minor/moderate, ${advisory.length}):`);
  for (const a of advisory.slice(0, 30)) console.log(`  · ${a}`);
}
if (blocking.length) {
  console.log(`\nBlocking (serious/critical, ${blocking.length}):`);
  for (const b of blocking) console.log(`  ✗ ${b}`);
}
console.log(`\n${PAGES.length * 2} page audits · ${blocking.length} blocking · ${advisory.length} advisory`);
process.exit(blocking.length ? 1 : 0);
