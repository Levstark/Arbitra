// Seeds a disposable REAL-EVIDENCE account with a representative catalogue for performance work:
// the four products the user researches most (STATUS extension lead, Xylla ear cleaner, Tapo bulb,
// Philips lint remover) with sold + active eBay captures, 36 more captured supplier products, and
// unlinked eBay searches / a seller's pages / an Amazon Best Sellers list for the Opportunity Radar.
// Controlled fixtures only, read by the real Companion capture script. Nothing is fetched.
//   PLAYWRIGHT_MODULE=… CHROMIUM_PATH=… BASE_URL=http://localhost:3002 PERF_STATE=/tmp/perf-state.json node scripts/dev/seed-perf-catalogue.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3002";
assert(["localhost", "127.0.0.1"].includes(new URL(BASE).hostname), "Local disposable server only");
const STATE = process.env.PERF_STATE ?? ".e2e/perf-state.json";
const FILLERS = Number(process.env.PERF_FILLERS ?? 36);
const DAY = 86_400_000;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fillDates = (html, at) => html.replace(/\{\{D:(\d+)\}\}/g, (_, n) => { const d = new Date(at.getTime() - Number(n) * DAY); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; });
const FX = (f) => fs.readFileSync(path.resolve("tests/fixtures/companion", f), "utf8");
const NOW = new Date();

/** Rewrite the STATUS fixtures into another product (titles, model, ASIN, price, brand, breadcrumb). */
function variant(html, v) {
  let out = html;
  for (const [a, b] of v.replace) out = out.split(a).join(b);
  return out;
}
const PRODUCTS = [
  { key: "status", asin: "B0STATUS41", replace: [] },
  { key: "xylla", asin: "B0XYLLAX71", replace: [["STATUS 4 Way Socket Extension Lead, 1m Cable, White (4WS1M20)", "Xylla Ear Wax Removal Tool, Ear Cleaner with 1080P Camera and 6 LED Lights (X7)"], ["4WS1MB20", "X7BLK"], ["4WS5M20", "X9PRO"], ["4WS1M20", "X7"], ["4 Way Socket Extension Lead 1m Cable White", "Ear Cleaner Camera 1080P Wax Removal"], ["4 Way Extension Lead 1m White", "Ear Wax Removal Tool Camera 1080P"], ["4-Way 13A Extension Lead 1 Metre White", "Ear Cleaner 1080P Camera Kit"], ["4 Gang Extension Lead 1m White", "Ear Cleaning Camera 6 LED"], ["4 Way Extension Lead 5m White", "Ear Wax Removal Tool Pro 2K"], ["4 Way Extension Lead 1m Black", "Ear Wax Removal Tool Camera Black"], ["Extension Lead", "Ear Cleaner"], ["STATUS", "Xylla"], ["Status", "Xylla"], ["B0STATUS41", "B0XYLLAX71"], ["£4.98", "£19.99"], ["Power Strips &amp; Extension Leads", "Ear Care"], ["DIY &amp; Tools", "Health &amp; Personal Care"], ["Electrical", "Personal Care"]] },
  { key: "tapo", asin: "B0TAPOL530", replace: [["STATUS 4 Way Socket Extension Lead, 1m Cable, White (4WS1M20)", "Tapo Smart Light Bulb E27 Multicolour Wi-Fi Dimmable, L530E"], ["4WS1MB20", "L510E"], ["4WS5M20", "L630"], ["4WS1M20", "L530E"], ["4 Way Socket Extension Lead 1m Cable White", "Smart Bulb E27 Multicolour Wi-Fi"], ["4 Way Extension Lead 1m White", "Smart Light Bulb E27 Colour"], ["4-Way 13A Extension Lead 1 Metre White", "Smart Bulb E27 8.7W Wi-Fi Colour"], ["4 Gang Extension Lead 1m White", "Wi-Fi Bulb E27 Dimmable Colour"], ["4 Way Extension Lead 5m White", "Smart Spotlight GU10 Colour"], ["4 Way Extension Lead 1m Black", "Smart Bulb E27 Warm White"], ["Extension Lead", "Smart Bulb"], ["STATUS", "Tapo"], ["Status", "Tapo"], ["B0STATUS41", "B0TAPOL530"], ["£4.98", "£9.99"], ["Power Strips &amp; Extension Leads", "Smart Bulbs"], ["DIY &amp; Tools", "Lighting"]] },
  { key: "philips", asin: "B0PHILGC26", replace: [["STATUS 4 Way Socket Extension Lead, 1m Cable, White (4WS1M20)", "Philips Lint Remover Fabric Shaver, Battery Operated, GC026/80"], ["4WS1MB20", "GC027"], ["4WS5M20", "GCA2100"], ["4WS1M20", "GC026"], ["4 Way Socket Extension Lead 1m Cable White", "Lint Remover Fabric Shaver Battery"], ["4 Way Extension Lead 1m White", "Lint Remover Fabric Shaver"], ["4-Way 13A Extension Lead 1 Metre White", "Fabric Shaver Lint Remover Bobble"], ["4 Gang Extension Lead 1m White", "Lint Remover Shaver Purple"], ["4 Way Extension Lead 5m White", "Fabric Shaver Rechargeable"], ["4 Way Extension Lead 1m Black", "Lint Remover Grey"], ["Extension Lead", "Lint Remover"], ["STATUS", "Philips"], ["Status", "Philips"], ["B0STATUS41", "B0PHILGC26"], ["£4.98", "£12.99"], ["Power Strips &amp; Extension Leads", "Lint Removers"], ["DIY &amp; Tools", "Home &amp; Kitchen"]] },
];
const FILLER_NAMES = ["Bamboo Cutting Board Set", "Stainless Steel Water Bottle 750ml", "Silicone Baking Mat Pair", "LED Desk Lamp Dimmable", "Microfibre Cleaning Cloths 12 Pack", "Wireless Mouse Silent", "Phone Stand Adjustable", "Cable Ties Reusable 50 Pack", "Kitchen Scales Digital", "Shoe Rack 4 Tier", "Yoga Mat 6mm", "Resistance Bands Set", "Bike Light Set USB", "Car Phone Holder Vent", "Electric Toothbrush Heads 8 Pack", "Draught Excluder Door", "Plant Pots Self Watering", "Garden Kneeler Pad", "Lunch Box Bento", "Coffee Grinder Manual", "Ice Cube Tray Silicone", "Measuring Spoons Set", "Mop Bucket Spin", "Laundry Basket Collapsible", "Hangers Velvet 30 Pack", "Torch LED Rechargeable", "Extension Reel 4 Socket", "Bluetooth Speaker Mini", "Webcam 1080P", "Keyboard Cover", "Pet Hair Remover Roller", "Dog Lead Retractable", "Cat Scratching Post", "Bird Feeder Hanging", "Thermal Socks 3 Pack", "Hand Warmers Rechargeable"];

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.route("https://m.media-amazon.com/**", (r) => r.fulfill({ status: 404, body: "" }));
const page = await context.newPage();

async function extract(html, url) {
  const p = await context.newPage();
  await p.route(`${new URL(url).origin}/**`, (route) => route.fulfill({ status: 200, contentType: "text/html", body: html }));
  await p.goto(url);
  await p.addScriptTag({ path: path.resolve("extension/build/capture.js") });
  const r = await p.evaluate(() => window.__arbitraCapture({ includeReviewExcerpts: false }));
  await p.close();
  assert(r?.ok, r?.reason ?? "no draft");
  return r.draft;
}
let token = "";
async function send(draft, options = {}) {
  const { adapter, ...rest } = draft;
  for (let attempt = 0; attempt < 30; attempt++) {
    const r = await page.request.post(`${BASE}/api/companion/capture`, { data: { contractVersion: 1, userInitiated: true, captureId: crypto.randomUUID(), ...rest, adapter: { id: adapter.id, version: adapter.version }, options }, headers: { authorization: `Bearer ${token}` } });
    if (r.status() === 429) { await new Promise((res) => setTimeout(res, 2500)); continue; }
    const out = await r.json();
    assert.equal(r.ok(), true, JSON.stringify(out).slice(0, 200));
    return out;
  }
  throw new Error("rate limited too long");
}

const email = `perf-${Date.now()}@example.com`;
await page.goto(`${BASE}/signup`);
await page.fill("#email", email);
await page.fill("#password", "correct-horse-battery");
await page.locator("form button[type=submit]").click();
await page.waitForURL("**/dashboard");
await page.goto(`${BASE}/companion`);
await page.locator('[data-testid="token-create"]').click();
token = (await page.locator('[data-testid="token-value"]').innerText({ timeout: 20000 })).trim();

const ids = {};
const t0 = Date.now();
for (const v of PRODUCTS) {
  const amazon = await extract(variant(FX("amazon-status-extension.html"), v), `https://www.amazon.co.uk/dp/${v.asin}`);
  const out = await send(amazon, { createProduct: true });
  ids[v.key] = out.product.id;
  const q = encodeURIComponent(amazon.product.title.split(",")[0]).replace(/%20/g, "+");
  await send(await extract(fillDates(variant(FX("ebay-status-sold.html"), v), NOW), `https://www.ebay.co.uk/sch/i.html?_nkw=${q}&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240`), { productId: out.product.id });
  await send(await extract(fillDates(variant(FX("ebay-status-active.html"), v), NOW), `https://www.ebay.co.uk/sch/i.html?_nkw=${q}&_ipg=240`), { productId: out.product.id });
}
for (let i = 0; i < FILLERS; i++) {
  const name = FILLER_NAMES[i % FILLER_NAMES.length];
  const asin = `B0FIL${String(i).padStart(5, "0")}`;
  const html = variant(FX("amazon-status-extension.html"), { replace: [["STATUS 4 Way Socket Extension Lead, 1m Cable, White (4WS1M20)", `HomeBasics ${name} (HB${100 + i})`], ["B0STATUS41", asin], ["£4.98", `£${(3 + (i % 17) * 1.37).toFixed(2)}`], ["4WS1M20", `HB${100 + i}`], ["STATUS", "HomeBasics"]] });
  const out = await send(await extract(html, `https://www.amazon.co.uk/dp/${asin}`), { createProduct: true });
  if (i < 2) await page.request.post(`${BASE}/api/watchlist`, { data: { productId: out.product.id } });
}
// radar inputs: a wider eBay search, a seller's pages, an Amazon Best Sellers list
await send(await extract(fillDates(FX("ebay-status-sold.html"), NOW), "https://www.ebay.co.uk/sch/i.html?_nkw=4+way+extension+lead&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240"));
await send(await extract(fillDates(FX("ebay-status-sold.html"), NOW), "https://www.ebay.co.uk/sch/i.html?_ssn=powerpoint_uk&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240"));
await send(await extract(FX("amazon-bestsellers.html"), "https://www.amazon.co.uk/gp/bestsellers/diy/1938954031"));
await page.request.post(`${BASE}/api/watchlist`, { data: { productId: ids.status } });

fs.mkdirSync(path.dirname(STATE), { recursive: true });
await context.storageState({ path: STATE });
fs.writeFileSync(STATE.replace(/\.json$/, ".ids.json"), JSON.stringify({ email, ids }, null, 2));
console.log(`seeded ${email}: ${PRODUCTS.length + FILLERS} products, 3 radar captures in ${Math.round((Date.now() - t0) / 1000)}s`);
await browser.close();
