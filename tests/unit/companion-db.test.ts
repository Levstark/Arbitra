import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { parseHTML } from "linkedom";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { schema, type Db } from "@/lib/db/client";
import { extractCapture, type CaptureDraft } from "@/lib/companion/adapters";
import { createTestDb } from "../helpers/test-db";

/**
 * Browser Companion end to end on an in-memory Postgres: tokens, the capture route (auth,
 * validation), product linking/creation, observations with provenance, duplicates, refresh +
 * signals, reviews/listings evidence, privacy, watchlist, demo separation and cross-user isolation.
 */

const h = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock("@/lib/db/client", async (importOriginal) => ({ ...(await importOriginal<object>()), getDb: async () => h.db }));
vi.mock("@/lib/auth/session", async (importOriginal) => ({ ...(await importOriginal<object>()), getCurrentUser: async () => null }));

const { createCompanionToken, listCompanionTokens, revokeCompanionToken, verifyCompanionToken, hashToken } = await import("@/lib/services/companion/token-service");
const { processBrowserCapture, listCaptures, getCaptureComparison, themesFromExcerpts } = await import("@/lib/services/companion/capture-service");
const { loadImportedEvidence } = await import("@/lib/services/ingestion/evidence-service");
const { getProductIntelligence } = await import("@/lib/services/intelligence/intelligence-service");
const { loadProductObservations, loadSignals } = await import("@/lib/services/intelligence/observation-service");
const { POST: capturePOST } = await import("@/app/api/companion/capture/route");
const { GET: sessionGET } = await import("@/app/api/companion/session/route");

let close: () => Promise<void>;
let userId: string;
let otherId: string;
let productId: string;
let demoProductId: string;
const fx = (name: string) => readFileSync(join(process.cwd(), "tests/fixtures/companion", name), "utf8");
const docOf = (html: string) => parseHTML(html).document as unknown as Document;

function draftOf(file: string, url: string, opts: { includeReviewExcerpts?: boolean; now?: Date } = {}): CaptureDraft {
  const r = extractCapture(docOf(fx(file)), url, { now: opts.now ?? new Date(), includeReviewExcerpts: opts.includeReviewExcerpts });
  if (!r.ok) throw new Error(r.reason);
  return r.draft;
}
function payload(d: CaptureDraft, over: Record<string, unknown> = {}) {
  const { adapter, ...rest } = d;
  return { contractVersion: 1, userInitiated: true, captureId: randomUUID(), ...rest, adapter: { id: adapter.id, version: adapter.version }, ...over };
}
const AMAZON_URL = "https://www.amazon.co.uk/PETLIBRO-Fountain/dp/B0PETLIB01/ref=sr_1_1?tag=aff-21";

beforeAll(async () => {
  const t = await createTestDb();
  h.db = t.db;
  close = t.close;
  const [u] = await h.db.insert(schema.users).values({ email: "companion@example.com", authProvider: "local" }).returning();
  const [o] = await h.db.insert(schema.users).values({ email: "companion-other@example.com", authProvider: "local" }).returning();
  userId = u.id;
  otherId = o.id;
  const [p] = await h.db.insert(schema.products).values({ userId, sourceMarketplace: "AMAZON_UK", sourceUrl: "https://www.amazon.co.uk/dp/B0DEMO0002", sourceProductId: "B0DEMO0002", title: "Breezo Portable Desk Fan", dataSource: "demo", isDemo: true }).returning();
  demoProductId = p.id;
});
afterAll(async () => close());

describe("companion tokens", () => {
  it("creates a token shown once, stores only its hash, verifies, revokes", async () => {
    const { token, info } = await createCompanionToken(userId, "Chrome on my Mac", h.db);
    expect(token).toMatch(/^arbc_[A-Za-z0-9_-]{43}$/);
    const [row] = await h.db.select().from(schema.companionTokens).where(eq(schema.companionTokens.id, info.id));
    expect(row.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(JSON.stringify(await listCompanionTokens(userId, h.db))).not.toContain(token);
    expect((await verifyCompanionToken(token, h.db))?.userId).toBe(userId);
    expect(await verifyCompanionToken("arbc_" + "x".repeat(43), h.db)).toBeNull();
    expect(await verifyCompanionToken("not-a-token", h.db)).toBeNull();
    expect(await verifyCompanionToken(token, h.db, new Date(Date.now() + 200 * 86_400_000))).toBeNull(); // expired
    await expect(revokeCompanionToken(otherId, info.id, h.db)).rejects.toThrow(/not found/i);
    await revokeCompanionToken(userId, info.id, h.db);
    expect(await verifyCompanionToken(token, h.db)).toBeNull();
  });
});

describe("capture route auth", () => {
  it("rejects missing or invalid credentials and accepts a valid capture token", async () => {
    const body = JSON.stringify(payload(draftOf("amazon-product.html", AMAZON_URL)));
    const noAuth = await capturePOST(new NextRequest("http://localhost/api/companion/capture", { method: "POST", body, headers: { "content-type": "application/json" } }));
    expect(noAuth.status).toBe(401);
    const bad = await capturePOST(new NextRequest("http://localhost/api/companion/capture", { method: "POST", body, headers: { "content-type": "application/json", authorization: "Bearer arbc_wrongwrongwrongwrongwrongwrongwrongwrongwro" } }));
    expect(bad.status).toBe(401);
    const { token } = await createCompanionToken(userId, "route test", h.db);
    const s = await sessionGET(new NextRequest("http://localhost/api/companion/session", { headers: { authorization: `Bearer ${token}` } }));
    expect(s.status).toBe(200);
    const sj = await s.json();
    expect(sj.account).toMatch(/^co•+@example\.com$/);
    const ok = await capturePOST(new NextRequest("http://localhost/api/companion/capture", { method: "POST", body, headers: { "content-type": "application/json", authorization: `Bearer ${token}` } }));
    expect(ok.status).toBe(200);
    const out = await ok.json();
    expect(out.status).toBe("saved");
    expect(out.product.created).toBe(true);
    productId = out.product.id;
    const [cap] = await h.db.select().from(schema.companionCaptures).where(eq(schema.companionCaptures.id, out.captureRowId));
    expect(cap.tokenId).not.toBeNull();
    const malformed = await capturePOST(new NextRequest("http://localhost/api/companion/capture", { method: "POST", body: JSON.stringify({ hello: "world" }), headers: { "content-type": "application/json", authorization: `Bearer ${token}` } }));
    expect(malformed.status).toBe(400);
  });
});

describe("Amazon capture → Arbitra", () => {
  it("created a real product with supplier + review observations and provenance", async () => {
    const [prod] = await h.db.select().from(schema.products).where(eq(schema.products.id, productId));
    expect(prod.isDemo).toBe(false);
    expect(prod.asin).toBe("B0PETLIB01");
    expect(prod.imageUrl).toContain("SL1500");
    const [sup] = await h.db.select().from(schema.supplierObservations).where(eq(schema.supplierObservations.productId, productId));
    expect(sup).toMatchObject({ supplier: "Amazon UK", price: 24.99, postage: 0, stockStatus: "low_stock" });
    expect(sup.provenance).toMatchObject({ sourceType: "companion", historical: true });
    const [rev] = await h.db.select().from(schema.reviewObservations).where(eq(schema.reviewObservations.productId, productId));
    expect(rev).toMatchObject({ averageRating: 4.4, reviewCount: 12483, sourceDomain: "amazon.co.uk" });
    expect(rev.provenance).toMatchObject({ source: "browser_observed", sourceType: "companion" });
    const [cap] = await listCaptures(userId, { productId }, h.db);
    expect(cap.provenanceCategory).toBe("DIRECTLY_OBSERVED");
    expect(cap.fieldOrigins["product.price"]).toBe("observed");
    expect(cap.fieldOrigins["product.availability"]).toBe("inferred");
    expect(cap.sourceUrl).toBe("https://www.amazon.co.uk/dp/B0PETLIB01");
  });

  it("refreshes intelligence: observation with review strength and DIRECTLY OBSERVED provenance", async () => {
    const obs = await loadProductObservations(h.db, userId, productId);
    expect(obs.length).toBeGreaterThanOrEqual(1);
    const last = obs[obs.length - 1];
    expect(last.isDemo).toBe(false);
    expect(last.reviewRating).toBe(4.4);
    expect(last.reviewCount).toBe(12483);
    expect(last.evidenceSources).toEqual(expect.arrayContaining(["SUPPLIER_OBSERVATION", "DIRECTLY_OBSERVED"]));
    const ev = await loadImportedEvidence(h.db, userId, productId);
    expect(ev?.supplier?.viaCompanion).toBe(true);
    expect(ev?.indicators?.[0].text).toBe("1K+ bought in past month");
  });

  it("is idempotent per capture id and records same-day identical captures as duplicates", async () => {
    const before = (await loadProductObservations(h.db, userId, productId)).length;
    const p = payload(draftOf("amazon-product.html", AMAZON_URL));
    const first = await processBrowserCapture(userId, p, { db: h.db });
    expect(first.status).toBe("duplicate"); // same values as the route test capture today
    const again = await processBrowserCapture(userId, p, { db: h.db });
    expect(again.status).toBe("duplicate");
    expect(again.captureRowId).toBe(first.captureRowId);
    expect((await loadProductObservations(h.db, userId, productId)).length).toBe(before);
    expect((await h.db.select().from(schema.supplierObservations).where(eq(schema.supplierObservations.productId, productId))).length).toBe(1);
  });

  it("a later capture with a lower price adds a NEW observation and a supplier price-drop signal", async () => {
    const d = draftOf("amazon-product.html", AMAZON_URL, { now: new Date(Date.now() + 60_000) });
    const p = payload(d, { product: { ...d.product, price: 22.49 }, supplier: { ...d.supplier, price: 22.49 } });
    const before = (await loadProductObservations(h.db, userId, productId)).length;
    const out = await processBrowserCapture(userId, p, { db: h.db, now: new Date(Date.now() + 120_000) });
    expect(out.status).toBe("saved");
    expect(out.refreshed).toBe(true);
    expect(out.opportunity).not.toBeNull();
    expect((await loadProductObservations(h.db, userId, productId)).length).toBe(before + 1);
    const signals = await loadSignals(h.db, userId, { productId });
    expect(signals.some((s) => s.type === "SUPPLIER_PRICE_DROP")).toBe(true);
  });

  it("captured reviews with recurring problems feed risk and a return-risk concern (themes INFERRED)", async () => {
    expect(themesFromExcerpts(["Pump stopped working after a month", "Stopped working after 3 weeks, returned it", "Lovely and quiet"]).recurringProblems.length).toBeGreaterThan(0);
    const d = draftOf("amazon-product.html", AMAZON_URL, { includeReviewExcerpts: true, now: new Date(Date.now() + 180_000) });
    const p = payload(d, { reviews: { ...d.reviews, averageRating: 3.6, excerpts: ["Pump stopped working after a month, had to return it", "Stopped working after 3 weeks and leaked water", "Broke after two weeks — returned for a refund", "Quiet and pretty"] } });
    const out = await processBrowserCapture(userId, p, { db: h.db, now: new Date(Date.now() + 240_000) });
    expect(out.saved.reviewObservation).toBe(true);
    const [latest] = await h.db.select({ result: schema.productAnalysis.result }).from(schema.productAnalysis).where(eq(schema.productAnalysis.productId, productId)).orderBy(schema.productAnalysis.calculatedAt);
    const pi = await getProductIntelligence(userId, productId, latest.result as never, h.db);
    expect(pi.evidence?.reviews?.themesOrigin).toBe("inferred");
    expect(pi.evidence?.reviews?.recurringProblems.length).toBeGreaterThan(0);
    expect(pi.intel.scores.risk.reasons.some((r) => r.label === "Weak reviews (DIRECTLY OBSERVED)")).toBe(true);
    expect(pi.intel.classification.concerns.some((c) => c.title === "Recurring problems in reviews")).toBe(true);
  });

  it("an eBay listing linked to the product is kept as a current asking price — never as the selling price", async () => {
    const d = draftOf("ebay-listing.html", "https://www.ebay.co.uk/itm/Cat-Water-Fountain/123456789012");
    const out = await processBrowserCapture(userId, payload(d, { options: { productId } }), { db: h.db });
    expect(out.saved.listingObservation).toBe(true);
    expect(out.product?.id).toBe(productId);
    const ev = await loadImportedEvidence(h.db, userId, productId);
    expect(ev?.listings).toMatchObject({ count: 1, sellers: 1, medianTotalPrice: 21.99 });
    expect(ev?.indicators?.some((i) => i.text.includes("47 sold"))).toBe(true);
    const [latest] = await h.db.select({ result: schema.productAnalysis.result }).from(schema.productAnalysis).where(eq(schema.productAnalysis.productId, productId)).orderBy(schema.productAnalysis.calculatedAt);
    const pi = await getProductIntelligence(userId, productId, latest.result as never, h.db);
    // an asking price is competition, not what a buyer paid: it never prices the sale for profit
    expect(pi.intel.evidenceProfit).toBeNull();
    expect(pi.intel.scores.profitability.reasons.some((r) => /listings you viewed/i.test(r.label))).toBe(false);
    // visible indicators never become demand
    expect(pi.intel.scores.demand.score).toBeNull();
    expect(pi.intel.scores.demand.reasons.some((r) => r.label === "Visible page indicator (not sales data)")).toBe(true);
  });

  it("compare view shows earlier captures of the same product", async () => {
    const [latest] = await listCaptures(userId, { productId }, h.db);
    const cmp = await getCaptureComparison(userId, latest.id, h.db);
    expect(cmp?.product?.id).toBe(productId);
    expect(cmp!.earlier.length).toBeGreaterThanOrEqual(3);
  });
});

describe("privacy, validation and other capture types", () => {
  it("strips personal data and unknown fields before storage", async () => {
    const d = draftOf("shop-jsonld.html", "https://shop.example.co.uk/p/bamboo-bowl");
    const p = payload(d, {
      product: { ...d.product, deliveryEstimate: "Arrives Friday. Deliver to Jane Testperson, London W1A 1AA", seller: "Happy Paws Ltd (call 07700 900123)", buyerEmail: "jane@example.com" },
      notes: "my email is jane@example.com",
      cardNumber: "4111111111111111",
    });
    const out = await processBrowserCapture(userId, p, { db: h.db });
    const [row] = await h.db.select().from(schema.companionCaptures).where(eq(schema.companionCaptures.id, out.captureRowId));
    const stored = JSON.stringify(row);
    for (const bad of ["Jane", "W1A 1AA", "07700 900123", "jane@example.com", "4111111111111111", "buyerEmail"]) expect(stored, bad).not.toContain(bad);
    expect(out.product?.created).toBe(true);
  });

  it("refuses sensitive pages, private hosts, future or stale capture times", async () => {
    const d = draftOf("shop-jsonld.html", "https://shop.example.co.uk/p/bamboo-bowl");
    await expect(processBrowserCapture(userId, payload(d, { source: { ...d.source, url: "https://shop.example.co.uk/checkout/payment" } }), { db: h.db })).rejects.toThrow(/can't be captured/);
    await expect(processBrowserCapture(userId, payload(d, { source: { ...d.source, url: "http://192.168.0.4/item" } }), { db: h.db })).rejects.toThrow(/can't be captured/);
    await expect(processBrowserCapture(userId, payload(d, { capturedAt: new Date(Date.now() + 3_600_000).toISOString() }), { db: h.db })).rejects.toThrow(/future/);
    await expect(processBrowserCapture(userId, payload(d, { capturedAt: new Date(Date.now() - 40 * 86_400_000).toISOString() }), { db: h.db })).rejects.toThrow(/within 30 days/);
    await expect(processBrowserCapture(userId, { ...payload(d), userInitiated: false }, { db: h.db })).rejects.toThrow();
  });

  it("manual (generic) capture is USER SUPPLIED throughout and still analysed", async () => {
    const now = new Date().toISOString();
    const out = await processBrowserCapture(
      userId,
      { contractVersion: 1, userInitiated: true, captureId: randomUUID(), capturedAt: now, captureMethod: "manual_entry", adapter: { id: "manual", version: 1 }, pageType: "generic", source: { url: "https://smallshop.example.com/item/42", domain: "smallshop.example.com" }, product: { title: "Hand-thrown Ceramic Pet Bowl", price: 9.5, currency: "GBP", seller: "Small Shop", shippingCost: 3.2, reviewCount: 18, starRating: 4.8 }, fieldOrigins: { "product.price": "observed" }, confidence: 0.6, options: { addToWatchlist: true } },
      { db: h.db },
    );
    expect(out.provenanceCategory).toBe("USER_SUPPLIED");
    expect(out.product?.created).toBe(true);
    expect(out.watchlisted).toBe(true);
    const [cap] = await listCaptures(userId, { productId: out.product!.id }, h.db);
    expect(Object.values(cap.fieldOrigins).every((o) => o === "user_supplied")).toBe(true);
    const [w] = await h.db.select().from(schema.watchlists).where(eq(schema.watchlists.productId, out.product!.id));
    expect(w).toBeTruthy();
  });

  it("captures linked to a demo product are stored but never combined", async () => {
    const d = draftOf("shop-opengraph.html", "https://potshop.example.com/pot-green");
    const before = (await loadProductObservations(h.db, userId, demoProductId)).length;
    const out = await processBrowserCapture(userId, payload(d, { options: { productId: demoProductId } }), { db: h.db });
    expect(out.refreshed).toBe(false);
    expect(out.warnings.join(" ")).toMatch(/never combined with demo/);
    expect((await loadProductObservations(h.db, userId, demoProductId)).length).toBe(before);
  });

  it("Google Trends capture with pasted values becomes a trend observation", async () => {
    const values = Array.from({ length: 8 }, (_, i) => ({ date: `2026-0${(i % 8) + 1}-01`, value: 30 + i * 8 }));
    const out = await processBrowserCapture(userId, { contractVersion: 1, userInitiated: true, captureId: randomUUID(), capturedAt: new Date().toISOString(), captureMethod: "page_adapter", adapter: { id: "google_trends", version: 1 }, pageType: "trend", source: { url: "https://trends.google.co.uk/trends/explore?q=pet+water+fountain&geo=GB", domain: "trends.google.co.uk" }, trend: { query: "pet water fountain", region: "GB", period: "today 12-m", values }, fieldOrigins: { "trend.query": "observed", "trend.values": "user_supplied" }, confidence: 1 }, { db: h.db });
    expect(out.saved.trendObservation).toBe(true);
    const [t] = await h.db.select().from(schema.trendObservations).where(eq(schema.trendObservations.keyword, "pet water fountain"));
    expect(t.direction).toBe("rising");
  });
});

describe("cross-user isolation", () => {
  it("another user can't link to, list or compare someone else's captures", async () => {
    const d = draftOf("shop-opengraph.html", "https://potshop.example.com/pot-green");
    await expect(processBrowserCapture(otherId, payload(d, { options: { productId } }), { db: h.db })).rejects.toThrow(/not found/i);
    expect(await listCaptures(otherId, {}, h.db)).toEqual([]);
    const [mine] = await listCaptures(userId, {}, h.db);
    expect(await getCaptureComparison(otherId, mine.id, h.db)).toBeNull();
    expect(await loadImportedEvidence(h.db, otherId, productId)).toBeNull();
    // B's own identical Amazon capture creates B's own product, never A's
    const out = await processBrowserCapture(otherId, payload(draftOf("amazon-product.html", AMAZON_URL)), { db: h.db });
    expect(out.product?.id).not.toBe(productId);
  });
});
