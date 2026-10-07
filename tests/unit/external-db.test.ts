import { NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { schema, type Db } from "@/lib/db/client";
import { buildCaptureRequest } from "@/lib/ingestion/companion";
import { cacheClear } from "@/lib/external/cache";
import { itemsFor } from "@/lib/external/evidence";
import { resetRuntime, type ExternalHttpDeps } from "@/lib/external/http";
import { createTestDb } from "../helpers/test-db";

/**
 * External Intelligence end to end on an in-memory Postgres with MOCKED providers (a global
 * fetch that refuses any real network call): refresh → contract → per-user storage with dedupe
 * and history → connector status → the AI Analyst and the agents reading STORED observations →
 * the Evidence Auditor. Plus missing / invalid credentials, provider downtime and rate limits,
 * the shared FX cache, cross-user isolation (services and routes) and RLS on the new tables.
 */

const h = vi.hoisted(() => ({ db: null as unknown as Db, user: null as null | { id: string; email: string; displayName: null; authProvider: "local" } }));
vi.mock("@/lib/db/client", async (importOriginal) => ({ ...(await importOriginal<object>()), getDb: async () => h.db }));
vi.mock("@/lib/auth/session", async (importOriginal) => ({ ...(await importOriginal<object>()), getCurrentUser: async () => h.user }));

const { refreshProductExternal, fxRate, fxConvert, linkCompany, companySearch } = await import("@/lib/services/external/refresh-service");
const { listObservations, loadExternalBrief, deleteObservation, saveObservations } = await import("@/lib/services/external/observation-service");
const { getExternalStatus, checkConnection } = await import("@/lib/services/external/status-service");
const { getProductExternalView } = await import("@/lib/services/external/view-service");
const { captureRecord } = await import("@/lib/services/ingestion/import-service");
const { askAnalyst } = await import("@/lib/services/analyst/engine");
const { runMultiAgent } = await import("@/lib/services/agents/engine");
const { getCommandCenter } = await import("@/lib/services/command/command-center-service");
const statusRoute = await import("@/app/api/external/status/route");
const checkRoute = await import("@/app/api/external/check/route");
const refreshRoute = await import("@/app/api/external/refresh/route");
const observationsRoute = await import("@/app/api/external/observations/route");
const observationRoute = await import("@/app/api/external/observations/[id]/route");
const linkRoute = await import("@/app/api/external/companies/link/route");
const fxRoute = await import("@/app/api/external/fx/route");

const NOW = new Date("2026-10-06T12:00:00Z");
const DAY = 86_400_000;
const YT_KEY = "yt-DB-TEST-key-9876543210";
const CH_KEY = "ch-DB-TEST-key-fedcba";

let close: () => Promise<void>;
let A: string;
let B: string;
let fountain: string; // A, real product (supplier capture + research), GBP supplier
let mat: string; // A, real product with a USD supplier price
let demo: string; // A, DEMO product
let bProduct: string; // B, real product

// ---------------------------------------------------------------------------
// mocked providers
// ---------------------------------------------------------------------------

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

interface World {
  videos: number;
  views: number;
  gdeltStatus: number;
  articles: Array<{ url: string; title: string; seendate: string; domain: string }>;
  fx: { rate: number; date: string } | null;
  company: Record<string, unknown>;
  ytError: unknown;
}
const world: World = { videos: 3, views: 1000, gdeltStatus: 200, articles: [], fx: { rate: 0.7472, date: "2026-10-05" }, company: {}, ytError: null };
const calls: string[] = [];

function providerFetch(): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    calls.push(`${u.host}${u.pathname}`);
    if (u.host === "www.googleapis.com") {
      if (world.ytError) return json(403, world.ytError);
      if (u.pathname.endsWith("/i18nRegions")) return json(200, { items: [] });
      if (u.pathname.endsWith("/search")) return json(200, { pageInfo: { totalResults: 999 }, items: Array.from({ length: world.videos }, (_, i) => ({ id: { videoId: `vid${String(i).padStart(8, "0")}` }, snippet: { channelId: `c${i % 2}`, channelTitle: `Channel ${i % 2}`, title: `Pet fountain video ${i}`, publishedAt: "2026-10-01T00:00:00Z" } })) });
      return json(200, { items: Array.from({ length: world.videos }, (_, i) => ({ id: `vid${String(i).padStart(8, "0")}`, statistics: { viewCount: String(world.views), likeCount: "10", commentCount: "2" } })) });
    }
    if (u.host === "api.gdeltproject.org") return world.gdeltStatus === 200 ? json(200, { articles: world.articles }) : json(world.gdeltStatus, {}, world.gdeltStatus === 429 ? { "retry-after": "600" } : {});
    if (u.host === "api.frankfurter.dev") return world.fx ? json(200, { amount: 1, base: u.searchParams.get("base"), date: world.fx.date, rates: { [u.searchParams.get("symbols") ?? "GBP"]: world.fx.rate } }) : json(503, {});
    if (u.host === "world.openfoodfacts.org") return json(200, { status: 1, product: { product_name: "Fountain filter", brands: "Example" } });
    if (u.host === "api.company-information.service.gov.uk") {
      if (u.pathname.startsWith("/search")) return json(200, { items: [{ company_number: "01234567", title: "PETWARE SUPPLIES LTD", company_status: "active", date_of_creation: "2015-03-02" }] });
      return json(200, { company_number: "01234567", company_name: "PETWARE SUPPLIES LTD", company_status: "active", date_of_creation: "2015-03-02", type: "ltd", accounts: { overdue: false }, confirmation_statement: { overdue: false }, ...world.company });
    }
    throw new Error(`unexpected host ${u.host}`);
  }) as typeof fetch;
}
const deps = (): ExternalHttpDeps => ({ fetch: providerFetch(), sleep: async () => {}, random: () => 0 });

function resetWorld() {
  Object.assign(world, { videos: 3, views: 1000, gdeltStatus: 200, fx: { rate: 0.7472, date: "2026-10-05" }, company: {}, ytError: null });
  world.articles = [
    { url: "https://news.example.com/1", title: "Pet fountain makers face port delays", seendate: "20261005T100000Z", domain: "news.example.com" },
    { url: "https://news.example.com/2", title: "Quiet pet fountains reviewed", seendate: "20261004T100000Z", domain: "news.example.com" },
    { url: "https://news.example.com/2?utm_source=feed", title: "Quiet pet fountains reviewed", seendate: "20261004T100000Z", domain: "news.example.com" },
  ];
}

const asUser = (id: string | null) => (h.user = id ? { id, email: `${id}@example.com`, displayName: null, authProvider: "local" } : null);
const params = (p: Record<string, string> = {}) => ({ params: Promise.resolve(p) }) as never;
const post = (url: string, body: unknown) => new NextRequest(`http://localhost${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeAll(async () => {
  const t = await createTestDb();
  h.db = t.db;
  close = t.close;
  const [ua] = await h.db.insert(schema.users).values({ email: "ext-a@example.com", authProvider: "local" }).returning();
  const [ub] = await h.db.insert(schema.users).values({ email: "ext-b@example.com", authProvider: "local" }).returning();
  A = ua.id;
  B = ub.id;
  const sup = await captureRecord(A, buildCaptureRequest("supplier_products", { supplier: "Amazon UK", title: "Stainless Steel Pet Water Fountain 2L Quiet Pump", supplierRef: "B0EXTCAP01", productUrl: "https://www.amazon.co.uk/dp/B0EXTCAP01", price: "12.50", postage: "0", stock: "In stock", delivery: "2-3 days" }), h.db);
  fountain = sup.createdProducts[0].id;
  await captureRecord(A, buildCaptureRequest("product_research", { query: "pet water fountain 2l", period: "Last 90 days", avgSoldPrice: "27.99", sellThrough: "62%", totalSold: "540", sellerCount: "38", trend: "up" }, { productId: fountain }), h.db);
  await h.db.update(schema.products).set({ gtin: "3017620422003" }).where(sql`${schema.products.id} = ${fountain}`);
  const usd = await captureRecord(A, buildCaptureRequest("supplier_products", { supplier: "Global Wholesale", title: "Silicone Pet Feeding Mat Large Waterproof", supplierRef: "GW-MAT-01", productUrl: "https://wholesale.example.com/p/mat-01", price: "4.20", postage: "0", stock: "In stock", currency: "USD" }), h.db);
  mat = usd.createdProducts[0].id;
  await captureRecord(A, buildCaptureRequest("product_research", { query: "silicone pet feeding mat", period: "Last 90 days", avgSoldPrice: "12.99", sellThrough: "55%", totalSold: "310", sellerCount: "20", trend: "flat" }, { productId: mat }), h.db);
  const [d] = await h.db.insert(schema.products).values({ userId: A, sourceMarketplace: "AMAZON_UK", sourceUrl: "https://www.amazon.co.uk/dp/B0DEMO0002", sourceProductId: "B0DEMO0002", asin: "B0DEMO0002", title: "Breezo Portable Desk Fan", dataSource: "demo", isDemo: true }).returning();
  demo = d.id;
  const bs = await captureRecord(B, buildCaptureRequest("supplier_products", { supplier: "Amazon UK", title: "Ceramic Cat Water Fountain", supplierRef: "B0EXTCAPB1", productUrl: "https://www.amazon.co.uk/dp/B0EXTCAPB1", price: "15.00" }), h.db);
  bProduct = bs.createdProducts[0].id;
}, 120_000);
afterAll(async () => close());

beforeEach(() => {
  resetRuntime();
  cacheClear();
  resetWorld();
  calls.length = 0;
  vi.stubEnv("YOUTUBE_API_KEY", YT_KEY);
  vi.stubEnv("COMPANIES_HOUSE_API_KEY", CH_KEY);
  // no test may reach a real provider
  vi.stubGlobal("fetch", async (u: unknown) => {
    throw new Error(`network disabled in tests (${String(u)})`);
  });
});

// ---------------------------------------------------------------------------

describe("database: tables, constraints and RLS", () => {
  it("migration 0010 creates the three tables with RLS enabled", async () => {
    const res = (await h.db.execute(sql`select relname, relrowsecurity from pg_class where relname in ('external_observations', 'external_provider_status', 'external_fx_rates') order by relname`)) as unknown as { rows: Array<{ relname: string; relrowsecurity: boolean }> };
    expect(res.rows).toEqual([
      { relname: "external_fx_rates", relrowsecurity: true },
      { relname: "external_observations", relrowsecurity: true },
      { relname: "external_provider_status", relrowsecurity: true },
    ]);
  });

  it("the database refuses rows that break the contract", async () => {
    const row = { userId: A, productId: fountain, provider: "youtube", sourceType: "public_api", signalClass: "social_interest", metric: "recent_video_count", metricLabel: "x", query: "q", interpretation: "interpretation text", provenance: "EXTERNAL_API", provenanceLabel: "EXTERNAL API", confidence: 0.5, origin: "observed", capturedAt: NOW, dedupeKey: "k-constraint" };
    await expect(h.db.insert(schema.externalObservations).values({ ...row, provider: "scraper" })).rejects.toThrow();
    await expect(h.db.insert(schema.externalObservations).values({ ...row, provenance: "OWN_DATA" })).rejects.toThrow();
    await expect(h.db.insert(schema.externalObservations).values({ ...row, confidence: 1.5 })).rejects.toThrow();
    await expect(h.db.insert(schema.externalObservations).values({ ...row, rawNumber: 1, rawText: "x" })).rejects.toThrow();
    await expect(h.db.insert(schema.externalFxRates).values({ base: "USD", quote: "GBP", rate: 0, rateDate: "2026-10-05", source: "x" })).rejects.toThrow();
  });
});

describe("refresh: providers are independent, observations are stored with history", () => {
  it("collects YouTube, GDELT and Open Food Facts for a real product and skips FX when the currency matches", async () => {
    // nothing is CONNECTED until a real request has succeeded
    const initial = await getExternalStatus(A, { db: h.db, now: NOW });
    expect(initial.filter((c) => c.live).map((c) => c.status)).toEqual(["OPTIONAL", "OPTIONAL", "OPTIONAL", "OPTIONAL", "OPTIONAL"]);
    const out = await refreshProductExternal(A, { productId: fountain }, { db: h.db, now: NOW, deps: deps() });
    const after = await getExternalStatus(A, { db: h.db, now: NOW });
    for (const id of ["youtube", "gdelt", "open_food_facts"]) expect(after.find((c) => c.id === id)?.status).toBe("CONNECTED");
    expect(after.find((c) => c.id === "youtube")?.lastSuccessAt).toBe(NOW.toISOString());
    expect(after.find((c) => c.id === "youtube")?.freshness).toBe("FRESH");
    const by = Object.fromEntries(out.runs.map((r) => [r.provider, r]));
    expect(by.youtube.status).toBe("saved");
    expect(by.gdelt.status).toBe("saved");
    expect(by.open_food_facts.status).toBe("saved");
    expect(by.fx.status).toBe("skipped");
    expect(out.query.length).toBeGreaterThan(2);
    const stored = await listObservations(h.db, A, { productId: fountain });
    expect(stored.map((o) => o.metric).sort()).toEqual(["article_count", "product_record", "recent_video_count", "risk_article_count", "sample_engagement_count_sum", "sample_view_count_sum"]);
    const articles = stored.find((o) => o.metric === "article_count")!;
    expect(articles.rawValue).toBe(2); // the utm duplicate was counted once
    expect(articles.details.duplicatesRemoved).toBe(1);
    for (const o of stored) {
      expect(o.provenance).toBe(o.provider === "open_food_facts" ? "THIRD_PARTY" : "EXTERNAL_API");
      expect(o.capturedAt).toBe(NOW.toISOString());
      expect(o.productId).toBe(fountain);
    }
    expect(JSON.stringify(stored)).not.toContain(YT_KEY);
  });

  it("re-running within the cache window spends no quota; a same-day re-fetch is deduplicated", async () => {
    const again = await refreshProductExternal(A, { productId: fountain, providers: ["youtube", "gdelt"] }, { db: h.db, now: new Date(NOW.getTime() + 30 * 60_000), deps: deps() });
    expect(again.runs.map((r) => r.status)).toEqual(["cached", "cached"]);
    expect(calls).toHaveLength(0);
    const later = await refreshProductExternal(A, { productId: fountain, providers: ["youtube"] }, { db: h.db, now: new Date(NOW.getTime() + 7 * 3_600_000), deps: deps() });
    expect(later.runs[0].status).toBe("unchanged");
    expect(later.runs[0].duplicates).toBe(3);
  });

  it("a later day adds history: the brief carries the latest value and the previous one", async () => {
    world.videos = 5;
    const next = new Date(NOW.getTime() + 2 * DAY);
    const r = await refreshProductExternal(A, { productId: fountain, providers: ["youtube"] }, { db: h.db, now: next, deps: deps() });
    expect(r.runs[0].status).toBe("saved");
    const brief = await loadExternalBrief(h.db, A, [fountain], next);
    const vids = brief.items.find((i) => i.metric === "recent_video_count")!;
    expect(vids.rawValue).toBe(5);
    expect(vids.previousValue).toBe(3);
    expect(vids.previousCapturedAt).toBe(NOW.toISOString());
    expect(vids.freshness).toBe("FRESH");
    expect((await listObservations(h.db, A, { productId: fountain, provider: "youtube" })).filter((o) => o.metric === "recent_video_count")).toHaveLength(2);
  });

  it("refuses DEMO products so demo and real data never mix", async () => {
    await expect(refreshProductExternal(A, { productId: demo }, { db: h.db, now: NOW, deps: deps() })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(calls).toHaveLength(0);
  });

  it("missing credentials: YouTube is NOT CONFIGURED while the keyless providers still work", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "");
    const r = await refreshProductExternal(A, { productId: mat, providers: ["youtube", "gdelt"] }, { db: h.db, now: NOW, deps: deps() });
    expect(r.runs.map((x) => [x.provider, x.status])).toEqual([
      ["youtube", "not_configured"],
      ["gdelt", "saved"],
    ]);
    expect(calls.some((c) => c.startsWith("www.googleapis.com"))).toBe(false);
  });

  it("provider down / rate limited is reported per provider and never breaks the others", async () => {
    world.gdeltStatus = 503;
    const down = await refreshProductExternal(A, { productId: mat, providers: ["gdelt", "youtube"], query: "silicone feeding mat" }, { db: h.db, now: NOW, deps: deps() });
    expect(down.runs.find((x) => x.provider === "gdelt")).toMatchObject({ status: "error", code: "UNAVAILABLE" });
    expect(down.runs.find((x) => x.provider === "youtube")?.status).toBe("saved");
    const st = await getExternalStatus(A, { db: h.db, now: NOW });
    expect(st.find((s) => s.id === "gdelt")?.status).toBe("ERROR");
    resetRuntime();
    world.gdeltStatus = 429;
    const limited = await refreshProductExternal(A, { productId: mat, providers: ["gdelt"], query: "silicone mat waterproof" }, { db: h.db, now: NOW, deps: deps() });
    expect(limited.runs[0]).toMatchObject({ status: "rate_limited", code: "RATE_LIMITED" });
    const st2 = await getExternalStatus(A, { db: h.db, now: NOW });
    expect(st2.find((s) => s.id === "gdelt")?.status).toBe("RATE_LIMITED");
    expect(st2.find((s) => s.id === "gdelt")?.rateLimitedUntil).not.toBeNull();
  });

  it("invalid YouTube key → ERROR status with no key anywhere in the output", async () => {
    world.ytError = { error: { code: 400, message: `API key not valid (${YT_KEY})`, errors: [{ reason: "keyInvalid" }] } };
    const r = await refreshProductExternal(A, { productId: mat, providers: ["youtube"], query: "pet feeding mat" }, { db: h.db, now: NOW, deps: deps() });
    expect(r.runs[0]).toMatchObject({ status: "error", code: "AUTH_FAILED" });
    expect(JSON.stringify(r)).not.toContain(YT_KEY);
    const check = await checkConnection(A, "youtube", { db: h.db, now: NOW, deps: deps() });
    expect(check.status).toBe("ERROR");
    expect(check.detail).toMatch(/rejected the server's key/);
    expect(JSON.stringify(check)).not.toContain(YT_KEY);
    world.ytError = null;
    resetRuntime();
    expect((await checkConnection(A, "youtube", { db: h.db, now: new Date(NOW.getTime() + 1000), deps: deps() })).status).toBe("CONNECTED");
  });
});

describe("FX: shared public rate cache, dated, never silently current", () => {
  it("caches published rates for everyone and reuses them within the hour", async () => {
    const a = await fxRate("USD", "GBP", { db: h.db, now: NOW, deps: deps() });
    expect(a).toMatchObject({ base: "USD", quote: "GBP", rate: 0.7472, rateDate: "2026-10-05", stale: false, source: "Frankfurter" });
    const b = await fxRate("USD", "GBP", { db: h.db, now: new Date(NOW.getTime() + 10 * 60_000), deps: deps() });
    expect(b.source).toMatch(/cached/);
    expect(calls).toHaveLength(1);
  });

  it("provider down → the cached rate is used, labelled, and flagged stale when old", async () => {
    world.fx = null;
    const later = new Date(NOW.getTime() + 6 * DAY);
    const r = await fxRate("USD", "GBP", { db: h.db, now: later, deps: deps() });
    expect(r.source).toMatch(/provider unavailable/);
    expect(r.rateDate).toBe("2026-10-05");
    expect(r.stale).toBe(true);
    await expect(fxRate("CHF", "JPY", { db: h.db, now: later, deps: deps() })).rejects.toMatchObject({ code: "UNAVAILABLE" });
  });

  it("a conversion is kept as YOUR global FX observation (deduped per rate date); the product FX run uses the supplier currency", async () => {
    const c = await fxConvert("USD", "GBP", 4.2, { db: h.db, now: NOW, deps: deps(), userId: A });
    expect(c.converted).toBe(3.14);
    await fxConvert("USD", "GBP", 10, { db: h.db, now: NOW, deps: deps(), userId: A });
    const global = await listObservations(h.db, A, { productId: null, provider: "fx" });
    expect(global).toHaveLength(1);
    expect(global[0].observedAt).toBe("2026-10-05T00:00:00.000Z");
    expect(await listObservations(h.db, B, { provider: "fx" })).toEqual([]);
    const r = await refreshProductExternal(A, { productId: mat, providers: ["fx"] }, { db: h.db, now: NOW, deps: deps() });
    expect(r.runs[0].status).toBe("saved");
    expect(r.runs[0].message).toMatch(/1 USD = 0.7472 GBP \(reference rate dated 2026-10-05\)/);
  });
});

describe("Companies House link → evidence for one product only", () => {
  it("links a company to a product; global lookups never attach to unrelated products", async () => {
    const hits = await companySearch("petware", { db: h.db, now: NOW, deps: deps() });
    expect(hits[0].companyNumber).toBe("01234567");
    const linked = await linkCompany(A, { companyNumber: "1234567", productId: fountain, query: "PETWARE SUPPLIES LTD" }, { db: h.db, now: NOW, deps: deps() });
    expect(linked.run.status).toBe("saved");
    const again = await linkCompany(A, { companyNumber: "01234567", productId: fountain }, { db: h.db, now: NOW, deps: deps() });
    expect(again.run.status).toBe("unchanged");
    // a company stored without a product is NOT applied to every product
    await linkCompany(A, { companyNumber: "01234567", productId: null }, { db: h.db, now: NOW, deps: deps() });
    const brief = await loadExternalBrief(h.db, A, [mat], NOW, { includeGlobal: true });
    expect(itemsFor(brief, mat, true).some((i) => i.provider === "companies_house")).toBe(false);
    expect(itemsFor(brief, mat, true).some((i) => i.provider === "fx")).toBe(true);
  });

  it("another user can't link to (or read) your product", async () => {
    await expect(linkCompany(B, { companyNumber: "01234567", productId: fountain }, { db: h.db, now: NOW, deps: deps() })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("cross-user isolation", () => {
  it("services only ever return the signed-in user's observations", async () => {
    expect(await listObservations(h.db, B, {})).toEqual([]);
    const brief = await loadExternalBrief(h.db, B, [fountain, mat], NOW, { includeGlobal: true });
    expect(brief.items).toEqual([]);
    const [one] = await listObservations(h.db, A, { productId: fountain });
    expect(await deleteObservation(h.db, B, one.id)).toBe(false);
    expect((await listObservations(h.db, A, { productId: fountain })).some((o) => o.id === one.id)).toBe(true);
    await expect(refreshProductExternal(B, { productId: fountain }, { db: h.db, now: NOW, deps: deps() })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await getProductExternalView(B, fountain, { db: h.db, now: NOW })).toBeNull();
    // B's own (empty) status shows no "last success" from A's requests
    const st = await getExternalStatus(B, { db: h.db, now: NOW });
    expect(st.every((s) => s.lastSuccessAt === null)).toBe(true);
    // saving for B and reading back stays in B's space
    await saveObservations(h.db, B, bProduct, (await listObservations(h.db, A, { productId: fountain, provider: "gdelt" })).slice(0, 1));
    expect((await listObservations(h.db, B, {})).every((o) => o.productId === bProduct)).toBe(true);
  });

  it("routes: 401 signed out, 404 for another user's product or observation, status without secrets", async () => {
    asUser(null);
    expect((await statusRoute.GET(new NextRequest("http://localhost/api/external/status"), params())).status).toBe(401);
    expect((await refreshRoute.POST(post("/api/external/refresh", { productId: fountain }), params())).status).toBe(401);
    asUser(B);
    expect((await refreshRoute.POST(post("/api/external/refresh", { productId: fountain }), params())).status).toBe(404);
    expect((await observationsRoute.GET(new NextRequest(`http://localhost/api/external/observations?productId=${fountain}`), params())).status).toBe(404);
    expect((await linkRoute.POST(post("/api/external/companies/link", { companyNumber: "01234567", productId: fountain }), params())).status).toBe(404);
    const [aObs] = await listObservations(h.db, A, { productId: fountain });
    expect((await observationRoute.DELETE(new NextRequest(`http://localhost/api/external/observations/${aObs.id}`, { method: "DELETE" }), params({ id: aObs.id }))).status).toBe(404);
    expect((await observationRoute.DELETE(new NextRequest("http://localhost/api/external/observations/nope", { method: "DELETE" }), params({ id: "nope" }))).status).toBe(404);
    asUser(A);
    const res = await statusRoute.GET(new NextRequest("http://localhost/api/external/status"), params());
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).not.toContain(YT_KEY);
    expect(body).not.toContain(CH_KEY);
    const connectors = (JSON.parse(body) as { connectors: Array<{ id: string; status: string; settings: string[] }> }).connectors;
    expect(connectors.map((c) => c.id)).toEqual(["youtube", "companies_house", "gdelt", "fx", "open_food_facts", "ebay", "amazon_creators", "descripio", "pinterest"]);
    for (const c of connectors) expect(["CONNECTED", "NOT_CONFIGURED", "ERROR", "RATE_LIMITED", "OPTIONAL"]).toContain(c.status);
    expect(connectors.find((c) => c.id === "youtube")?.settings).toEqual(["YOUTUBE_API_KEY"]);
    const obs = await observationsRoute.GET(new NextRequest(`http://localhost/api/external/observations?productId=${fountain}`), params());
    expect(obs.status).toBe(200);
    // a placeholder check never calls anything and never claims CONNECTED
    const ck = await checkRoute.POST(post("/api/external/check", { provider: "descripio" }), params());
    expect(((await ck.json()) as { connector: { status: string } }).connector.status).toBe("OPTIONAL");
    expect((await checkRoute.POST(post("/api/external/check", { provider: "scraper" }), params())).status).toBe(400);
    // FX route goes through the (mocked) shared layer and returns the rate date
    vi.stubGlobal("fetch", providerFetch());
    const fx = await fxRoute.GET(new NextRequest("http://localhost/api/external/fx?base=EUR&quote=GBP&amount=10"), params());
    const fxBody = (await fx.json()) as { fx: { rateDate: string; converted: number } };
    expect(fxBody.fx.rateDate).toBe("2026-10-05");
    expect(fxBody.fx.converted).toBe(7.47);
    expect((await fxRoute.GET(new NextRequest("http://localhost/api/external/fx?base=XXX&quote=GBP"), params())).status).toBe(400);
    asUser(null);
  });
});

describe("AI Analyst and agents read stored external evidence — bounded by the existing rules", () => {
  it("the analyst cites external evidence with its limits and the verdict is unchanged by it", async () => {
    const q = "Should I sell the stainless steel pet water fountain?";
    // B sees only B's own external evidence, never A's
    const aIds = new Set((await listObservations(h.db, A, {})).map((o) => o.id));
    const bAns = await askAnalyst(B, { question: "Should I sell the ceramic cat water fountain?" }, { db: h.db, now: NOW, persist: false });
    expect(bAns.answer.evidence.filter((e) => e.recordId && aIds.has(e.recordId))).toEqual([]);
    const a = await askAnalyst(A, { question: q }, { db: h.db, now: NOW, persist: false });
    expect(a.plan.tools).toContain("getExternalEvidence");
    const ext = a.answer.evidence.filter((e) => e.provenance === "EXTERNAL_API");
    expect(ext.map((e) => e.kind)).toEqual(expect.arrayContaining(["external_social", "external_news", "external_company"]));
    const text = [...a.answer.why, ...a.answer.risks].map((s) => s.text).join("\n");
    expect(text).toMatch(/social interest only, never sales or demand/);
    expect(text).toMatch(/news volume is attention, never demand/);
    expect(text).toMatch(/Registration is never a guarantee of reliability/);
    // every external statement cites real evidence
    const ids = new Set(a.answer.evidence.map((e) => e.id));
    for (const s of [...a.answer.why, ...a.answer.risks, ...a.answer.missing]) for (const id of s.evidenceIds) expect(ids.has(id)).toBe(true);
    // the same question without the external tool's data gives the same verdict
    const tmp = await h.db.select().from(schema.externalObservations).where(sql`${schema.externalObservations.userId} = ${A}`);
    await h.db.delete(schema.externalObservations).where(sql`${schema.externalObservations.userId} = ${A}`);
    const without = await askAnalyst(A, { question: q }, { db: h.db, now: NOW, persist: false });
    await h.db.insert(schema.externalObservations).values(tmp);
    expect(a.answer.verdict?.code).toBe(without.answer.verdict?.code);
    // …and the same confidence: external context can't make Arbitra more sure about a product
    expect(a.answer.confidence.score).toBe(without.answer.confidence.score);
  });

  it("adversarial questions: social → sales, news → demand, registration → trust are answered UNAVAILABLE", async () => {
    const s = await askAnalyst(A, { question: "How many sales do the YouTube views mean for the pet water fountain?" }, { db: h.db, now: NOW, persist: false });
    expect(s.plan.factRequests.map((f) => f.type)).toContain("SOCIAL_TO_SALES");
    expect(s.answer.unavailable.map((u) => u.text).join(" ")).toMatch(/never converts them into sales/);
    const n = await askAnalyst(A, { question: "Do the news articles show demand for the pet water fountain?" }, { db: h.db, now: NOW, persist: false });
    expect(n.answer.unavailable.map((u) => u.text).join(" ")).toMatch(/never treated as demand/);
    const r = await askAnalyst(A, { question: "Is the supplier trustworthy because it's a registered company on Companies House?" }, { db: h.db, now: NOW, persist: false });
    expect(r.answer.unavailable.map((u) => u.text).join(" ")).toMatch(/not a guarantee of reliability/);
  });

  it("agents: Market Analyst and Product Hunter cite social / news context, the auditor passes the honest claims", async () => {
    const { result: r } = await runMultiAgent(A, { objective: "Should I sell the stainless steel pet water fountain?" }, { db: h.db, now: NOW });
    const market = r.results.find((x) => x.role === "MARKET_ANALYST")!;
    expect(market.toolsUsed).toContain("getExternalEvidence");
    expect(market.claims.map((c) => c.kind)).toEqual(expect.arrayContaining(["social_interest", "news_event"]));
    expect(r.results.find((x) => x.role === "PRODUCT_HUNTER")!.claims.some((c) => c.kind === "social_interest")).toBe(true);
    const risk = r.results.find((x) => x.role === "RISK_ANALYST")!;
    expect(risk.claims.some((c) => c.kind === "company_registration")).toBe(true);
    for (const code of ["SOCIAL_INTEREST_AS_SALES", "NEWS_AS_DEMAND", "REGISTRATION_AS_TRUST"]) expect(r.audit!.issues.some((i) => i.code === code), code).toBe(false);
    expect(r.evidence.some((e) => e.kind === "external_social")).toBe(true);
    // no agent was given network access: nothing was fetched during the run
    expect(calls).toHaveLength(0);
  });

  it("a dissolved supplier company can only make the Risk Analyst more cautious", async () => {
    const before = (await runMultiAgent(A, { objective: "What are the risks of the stainless steel pet water fountain?" }, { db: h.db, now: NOW })).result;
    world.company = { company_status: "dissolved", date_of_cessation: "2026-05-01" };
    await linkCompany(A, { companyNumber: "01234567", productId: fountain }, { db: h.db, now: new Date(NOW.getTime() + 1000), deps: deps() });
    const after = (await runMultiAgent(A, { objective: "What are the risks of the stainless steel pet water fountain?" }, { db: h.db, now: NOW })).result;
    const v = (r: typeof after) => r.results.find((x) => x.role === "RISK_ANALYST")!.subjects.find((s) => s.id === fountain)!.verdict;
    expect(v(after)).not.toBe("CLEAR");
    if (v(before) === "CLEAR") expect(v(after)).toBe("CAUTION");
    expect(after.results.find((x) => x.role === "RISK_ANALYST")!.risks.map((s) => s.text).join(" ")).toMatch(/dissolved — a supplier risk to check/);
    expect(after.audit!.issues.some((i) => i.code === "REGISTRATION_AS_TRUST")).toBe(false);
  });

  it("a supplier price in another currency makes the Profit Analyst cautious and cites the dated FX rate", async () => {
    const { result: r } = await runMultiAgent(A, { objective: "Is the silicone pet feeding mat profitable?" }, { db: h.db, now: NOW });
    const profit = r.results.find((x) => x.role === "PROFIT_ANALYST")!;
    expect(profit.subjects.find((s) => s.id === mat)?.stance).not.toBe("positive");
    expect(profit.risks.map((s) => s.text).join(" ")).toMatch(/captured in USD but the profit maths treats it as GBP/);
    expect(profit.findings.map((s) => s.text).join(" ")).toMatch(/Reference FX USD→GBP: 0.7472 GBP per USD dated 2026-10-05/);
    expect(profit.claims.find((c) => c.kind === "fx_rate")?.value).toBe(0.7472);
    expect(r.audit!.issues.filter((i) => i.severity === "block" && i.agent === "PROFIT_ANALYST")).toEqual([]);
  });

  it("the Command Center shows External intelligence freshness", async () => {
    const cc = await getCommandCenter(A, { db: h.db, now: NOW });
    const row = cc.freshness.find((f) => f.key === "external");
    expect(row?.at).not.toBeNull();
    expect(row?.note).toMatch(/never sales/);
    expect((await getCommandCenter(B, { db: h.db, now: NOW })).freshness.find((f) => f.key === "external")?.at).not.toBeNull(); // B saved one row above
  });
});
