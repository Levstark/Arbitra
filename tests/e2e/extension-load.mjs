// Loads extension/ into a real (headless) Chromium and checks the popup runs with the real
// chrome.* APIs: valid MV3 manifest, no errors, setup view shown when no token is saved.
// Usage: PLAYWRIGHT_MODULE=… node tests/e2e/extension-load.mjs
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const extDir = path.resolve("extension");
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), "arbitra-ext-"));
const results = [];
const step = async (name, fn) => {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name}`);
  } catch (err) {
    results.push({ name, ok: false });
    console.log(`  ✗ ${name}: ${String(err?.message ?? err).split("\n")[0]}`);
  }
};
// Chrome derives an unpacked extension's id from its absolute path.
const extId = [...createHash("sha256").update(extDir).digest("hex").slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");

// The headless *shell* can't run extensions; the full Chromium build ("chromium" channel) can, in new headless mode.
const ctx = await chromium.launchPersistentContext(userDir, {
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: "chromium" }),
  args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
});
// Prefer the id Chrome actually assigned (profile preferences), falling back to the path-derived id.
await new Promise((r) => setTimeout(r, 1500));
let realId = extId;
try {
  const prefs = JSON.parse(fs.readFileSync(path.join(userDir, "Default", "Secure Preferences"), "utf8"));
  const hit = Object.entries(prefs?.extensions?.settings ?? {}).find(([, v]) => v?.path === extDir);
  if (hit) realId = hit[0];
} catch {}
const errors = [];
try {
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await step("Chromium loads the unpacked MV3 extension and serves its popup", async () => {
    const r = await page.goto(`chrome-extension://${realId}/popup.html`);
    if (!r || !r.ok()) throw new Error(`popup HTTP ${r?.status()}`);
  });
  await step("popup runs with the real chrome.* APIs and asks to connect first", async () => {
    await page.getByText("CONNECT TO ARBITRA").waitFor({ timeout: 10000 });
    await page.locator("#token").waitFor();
    if (!(await page.locator("#app-url").inputValue()).startsWith("http://localhost:3000")) throw new Error("default Arbitra address missing");
  });
  await step("storage works and no script errors", async () => {
    await page.evaluate(() => chrome.storage.local.set({ probe: 1 }));
    const v = await page.evaluate(() => chrome.storage.local.get(["probe"]));
    if (v.probe !== 1) throw new Error("chrome.storage.local unavailable");
    await page.evaluate(() => chrome.storage.local.remove(["probe"]));
    if (errors.length) throw new Error(errors.join(" | "));
  });
} finally {
  await ctx.close();
  fs.rmSync(userDir, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} extension checks passed`);
process.exit(failed ? 1 : 0);
