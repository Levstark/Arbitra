// Measures real route performance on a running Arbitra server (production or dev) for a seeded account:
// server response (TTFB), first contentful paint, LCP, DOM ready, JS transferred, requests, and — when
// the server runs with ARBITRA_DB_PROFILE=1 and SERVER_LOG points at its log — DB queries per route
// and repeated (duplicate) statement shapes (hashed; no SQL is ever logged). Each route: one cold hard load, two warm loads,
// then a warm in-app (client-side) navigation from the Command Center.
//   Seed first with scripts/dev/seed-perf-catalogue.mjs (local disposable server only), then:
//   PLAYWRIGHT_MODULE=… CHROMIUM_PATH=… BASE_URL=… PERF_STATE=… SERVER_LOG=… PERF_OUT=… node scripts/dev/route-timings-seeded.mjs
import fs from "node:fs";
import path from "node:path";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3002";
const STATE = process.env.PERF_STATE ?? ".e2e/perf-state.json";
const OUT = process.env.PERF_OUT ?? ".e2e/perf";
const LOG = process.env.SERVER_LOG ?? null;
const RUNS = Number(process.env.PERF_RUNS ?? 3);
fs.mkdirSync(OUT, { recursive: true });
const { ids } = JSON.parse(fs.readFileSync(STATE.replace(/\.json$/, ".ids.json"), "utf8"));

const ROUTES = [
  ["Command Center", "/dashboard", "Command Center"],
  ["Opportunity Radar", "/discover", "Opportunity Radar"],
  ["Analyse Product", "/analyse", "Analyse Product"],
  ["Product (STATUS)", `/products/${ids.status}`, null],
  ["Product (Xylla)", `/products/${ids.xylla}`, null],
  ["Product (Tapo)", `/products/${ids.tapo}`, null],
  ["Product (Philips)", `/products/${ids.philips}`, null],
  ["Seller Intelligence", "/sellers?seller=powerpoint_uk", "Seller Intelligence"],
  ["Market Pulse", "/pulse", "Market Pulse"],
  ["Scanner", "/scanner", "Scanner"],
  ["Watchlist", "/watchlist", "Watchlist"],
  ["AI Analyst", "/analyst", "AI Analyst"],
  ["Multi-Agent", "/agents", "Multi-Agent"],
  ["Bulk Listing Studio", "/studio/bulk", "Bulk Listing Studio"],
  ["Listing Studio", `/studio/listing?product=${ids.status}`, "Listing Studio"],
  ["Data Inbox", "/data", "Data Inbox"],
  ["Settings", "/settings", "Settings"],
];
const ONLY = process.env.PERF_ONLY ? new RegExp(process.env.PERF_ONLY, "i") : null;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: STATE });
await context.route("https://m.media-amazon.com/**", (r) => r.fulfill({ status: 404, body: "" }));
// Link prefetches run their own server work; with PERF_NO_PREFETCH=1 they are dropped so the DB
// counts describe only the route being measured.
if (process.env.PERF_NO_PREFETCH === "1") await context.route("**/*", (r) => (r.request().headers()["next-router-prefetch"] ? r.abort() : r.continue()));
await context.addInitScript(() => {
  window.__lcp = 0;
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = Math.max(window.__lcp, e.startTime); }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch {}
});
const page = await context.newPage();

function dbStats(from, to) {
  if (!LOG || !fs.existsSync(LOG)) return null;
  const hits = [];
  for (const l of fs.readFileSync(LOG, "utf8").split("\n")) {
    if (!l.includes('"db-query-profile"')) continue;
    try {
      const e = JSON.parse(l.slice(l.indexOf("{")));
      if (e.at >= from && e.at <= to) hits.push(e.shape);
    } catch {}
  }
  const counts = new Map();
  for (const h of hits) counts.set(h, (counts.get(h) ?? 0) + 1);
  const dupes = [...counts.entries()].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]);
  return { queries: hits.length, duplicateStatements: dupes.reduce((s, [, n]) => s + n - 1, 0), topDuplicates: dupes.slice(0, 5).map(([shape, n]) => `${n}x ${shape}`) };
}

async function hardLoad(url) {
  const from = Date.now();
  await page.goto(`${BASE}${url}`, { waitUntil: "load", timeout: 120_000 });
  await page.locator("main h1").first().waitFor({ timeout: 60_000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => {});
  const m = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null;
    const res = performance.getEntriesByType("resource");
    const js = res.filter((r) => /\.js(\?|$)/.test(r.name));
    return {
      ttfb: Math.round(nav.responseStart - nav.requestStart),
      html: Math.round(nav.responseEnd - nav.requestStart),
      fcp: fcp === null ? null : Math.round(fcp),
      lcp: Math.round(window.__lcp || 0) || null,
      domReady: Math.round(nav.domContentLoadedEventEnd),
      load: Math.round(nav.loadEventEnd),
      jsKb: Math.round(js.reduce((s, r) => s + (r.encodedBodySize || r.transferSize || 0), 0) / 1024),
      requests: res.length,
      htmlKb: Math.round((nav.encodedBodySize || nav.transferSize || 0) / 1024),
    };
  });
  const to = Date.now();
  await new Promise((r) => setTimeout(r, 300));
  return { ...m, wall: to - from, db: dbStats(from - 50, to) };
}

async function softNav(url, h1) {
  await page.goto(`${BASE}/dashboard`, { waitUntil: "load" });
  await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => {});
  const target = url.split("?")[0];
  if (!h1 || target === "/dashboard") return null;
  const link = page.locator(`aside a[href="${target}"]`).first();
  if (!(await link.count())) return null;
  const t = Date.now();
  await link.click();
  await page.waitForURL(`**${target}**`, { timeout: 60_000 });
  await page.locator("main h1").first().waitFor({ timeout: 60_000 });
  return Date.now() - t;
}

const median = (xs) => { const s = xs.filter((x) => x !== null && x !== undefined).sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const results = [];
for (const [name, url, h1] of ROUTES) {
  if (ONLY && !ONLY.test(name)) continue;
  const runs = [];
  for (let i = 0; i < RUNS; i++) runs.push(await hardLoad(url));
  const warm = runs.slice(1);
  const soft = await softNav(url, h1);
  const r = {
    name, url,
    cold: { ttfb: runs[0].ttfb, fcp: runs[0].fcp, lcp: runs[0].lcp, wall: runs[0].wall, db: runs[0].db },
    warm: { ttfb: median(warm.map((x) => x.ttfb)), fcp: median(warm.map((x) => x.fcp)), lcp: median(warm.map((x) => x.lcp)), domReady: median(warm.map((x) => x.domReady)), wall: median(warm.map((x) => x.wall)), jsKb: runs[1]?.jsKb ?? runs[0].jsKb, htmlKb: runs[1]?.htmlKb ?? runs[0].htmlKb, requests: runs[1]?.requests ?? runs[0].requests, db: runs[1]?.db ?? null },
    softNav: soft,
  };
  results.push(r);
  console.log(`${name.padEnd(22)} cold TTFB ${String(r.cold.ttfb).padStart(5)}ms · warm TTFB ${String(r.warm.ttfb).padStart(5)} · FCP ${String(r.warm.fcp).padStart(5)} · LCP ${String(r.warm.lcp).padStart(5)} · soft ${String(soft ?? "-").padStart(5)} · JS ${r.warm.jsKb}KB · HTML ${r.warm.htmlKb}KB${r.warm.db ? ` · DB ${r.warm.db.queries}q dup ${r.warm.db.duplicateStatements}` : ""}`);
}
fs.writeFileSync(path.join(OUT, "route-timings.json"), JSON.stringify(results, null, 2));
await browser.close();
