import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schema, type Db } from "@/lib/db/client";
import type { AnalysisResult } from "@/lib/domain/analysis";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { compareProducts, explainScoreChange, findProducts, productsNeedingAttention, researchThisMonth, sellersBecomingStronger } from "@/lib/intelligence/analyst";
import { accountDeletionNotificationSchema } from "@/lib/providers/ebay/notifications";
import { processAccountDeletion } from "@/lib/services/ebay-account-deletion-service";
import { getPulseItems, getSellerIntelligence, listKnownSellers } from "@/lib/services/intelligence/intelligence-service";
import { loadProductObservations, loadSignals, recordProductObservation, recordSellerObservation } from "@/lib/services/intelligence/observation-service";
import { insertListingSnapshots, upsertListings } from "@/lib/services/listing-repository";
import { demoAnalysis } from "../helpers/analysis-fixture";
import { samplePayload } from "../helpers/ebay-notify";
import { createTestDb } from "../helpers/test-db";

/**
 * The historical observation model end to end on a real (in-memory) Postgres: analyses record
 * observations, signals come only from comparing stored observations, re-recording is
 * idempotent, seller research builds seller history, and eBay account deletion removes the
 * seller's traces from the intelligence tables too.
 */

let db: Db;
let close: () => Promise<void>;
let userId: string;
let otherUserId: string;
let productId: string;
let r1: AnalysisResult;

const T1 = new Date("2026-09-20T10:00:00Z");
const T2 = new Date("2026-10-04T10:00:00Z");

async function storeAnalysis(uid: string, pid: string, result: AnalysisResult) {
  const ids = await upsertListings(db, result.listings.map((l) => l.listing));
  for (const l of result.listings) {
    const uuid = ids.get(l.listing.listingId);
    if (uuid) await db.insert(schema.productListingMatches).values({ productId: pid, listingUuid: uuid, matchConfidence: l.match.score, band: l.match.band, role: l.role }).onConflictDoNothing();
  }
  const [a] = await db
    .insert(schema.productAnalysis)
    .values({ productId: pid, userId: uid, verdict: result.verdict.code, dataConfidence: result.dataConfidence.score, opportunityScore: result.opportunity, medianPrice: result.competition.medianPrice, isDemo: result.isDemo, result, calculatedAt: new Date(result.calculatedAt) })
    .returning({ id: schema.productAnalysis.id });
  return a.id;
}

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  const [u] = await db.insert(schema.users).values({ email: "intel@example.com", authProvider: "local" }).returning();
  const [o] = await db.insert(schema.users).values({ email: "other@example.com", authProvider: "local" }).returning();
  userId = u.id;
  otherUserId = o.id;
  const [p] = await db.insert(schema.products).values({ userId, sourceMarketplace: "AMAZON_UK", sourceUrl: "https://www.amazon.co.uk/dp/B0DEMO0002", sourceProductId: "B0DEMO0002", title: "Breezo Portable Desk Fan", dataSource: "demo", isDemo: true }).returning();
  productId = p.id;
  r1 = await demoAnalysis("B0DEMO0002", DEFAULT_SETTINGS, T1);
});
afterAll(async () => close());

describe("product observations + signals", () => {
  let firstAnalysisId: string;

  it("records one observation per analysis, with no signals on the first one", async () => {
    firstAnalysisId = await storeAnalysis(userId, productId, r1);
    const out = await recordProductObservation(db, { userId, productId, analysisId: firstAnalysisId, result: r1, settings: DEFAULT_SETTINGS, now: T1 });
    expect(out.observation.id).toBeTruthy();
    expect(out.signals.filter((s) => !s.type.startsWith("SEASONAL"))).toEqual([]);
    const rows = await loadProductObservations(db, userId, productId);
    expect(rows).toHaveLength(1);
    expect(rows[0].isDemo).toBe(true);
    expect(rows[0].competitorSellerKeys.length).toBeGreaterThan(0);
    expect(rows[0].competitorSellerKeys.every((k) => /^[0-9a-f-]{36}$/.test(k))).toBe(true); // ids, never usernames
  });

  it("detects signals only from the stored previous observation", async () => {
    const r2: AnalysisResult = structuredClone(r1);
    r2.calculatedAt = T2.toISOString();
    r2.profit.supplierPrice = { ...r2.profit.supplierPrice, value: (r1.profit.supplierPrice.value ?? 10) * 1.2 };
    r2.profit.result = r2.profit.result ? { ...r2.profit.result, marginPct: r2.profit.result.marginPct - 6, profit: r2.profit.result.profit - 2 } : null;
    const id2 = await storeAnalysis(userId, productId, r2);
    const out = await recordProductObservation(db, { userId, productId, analysisId: id2, result: r2, settings: DEFAULT_SETTINGS, now: T2 });
    const types = out.signals.map((s) => s.type);
    expect(types).toContain("SUPPLIER_PRICE_INCREASE");
    expect(types).toContain("MARGIN_COMPRESSION");
    const stored = await loadSignals(db, userId, { productId });
    expect(stored.map((s) => s.type)).toEqual(expect.arrayContaining(["SUPPLIER_PRICE_INCREASE", "MARGIN_COMPRESSION"]));

    // re-recording the same analysis (e.g. after re-scoring) updates in place and never duplicates signals
    await recordProductObservation(db, { userId, productId, analysisId: id2, result: r2, settings: DEFAULT_SETTINGS, now: T2 });
    expect(await loadProductObservations(db, userId, productId)).toHaveLength(2);
    expect((await loadSignals(db, userId, { productId })).length).toBe(stored.length);

    // the "why did this change" tool explains it from those two observations
    const why = explainScoreChange(await loadProductObservations(db, userId, productId), await loadSignals(db, userId, { productId }), T2);
    expect(why.data.changes.map((c) => c.field)).toEqual(expect.arrayContaining(["supplierPrice", "marginPct"]));
    expect(why.evidence.filter((e) => e.kind === "observation")).toHaveLength(2);
  });

  it("keeps observations private to their user", async () => {
    expect(await loadProductObservations(db, otherUserId, productId)).toEqual([]);
    expect(await loadSignals(db, otherUserId)).toEqual([]);
    expect(await getPulseItems(otherUserId, db, T2)).toEqual([]);
  });

  it("feeds Market Pulse and the analyst query layer", async () => {
    const items = await getPulseItems(userId, db, T2);
    expect(items).toHaveLength(1);
    expect(items[0].observations).toBe(2);
    expect(items[0].signals.length).toBeGreaterThan(0);
    expect(items[0].isDemo).toBe(true);
    expect(findProducts(items, { maxSupplierCost: 1 }, T2).data.matches).toEqual([]);
    expect(findProducts(items, { maxSupplierCost: 1000 }, T2).data.matches).toHaveLength(1);
    expect(compareProducts(items, [productId], T2).confidence.level).toBe("INSUFFICIENT_DATA");
    expect(researchThisMonth(items, T2).notes.join(" ")).toMatch(/not demand figures/);
    expect(productsNeedingAttention(items, T2).data.items.length).toBeGreaterThanOrEqual(1);
  });
});

describe("seller observations, dossier and account deletion", () => {
  it("builds seller history from the user's own research and lists known sellers", async () => {
    const listings = r1.listings.filter((l) => l.listing.seller.username).map((l) => l.listing);
    const seller = listings[0].seller;
    const own = listings.filter((l) => l.seller.username === seller.username);
    const ids = await upsertListings(db, own);
    await insertListingSnapshots(db, own, ids);
    await recordSellerObservation(db, { userId, marketplace: "EBAY_GB", username: seller.username, feedbackScore: seller.feedbackScore, feedbackPercentage: seller.feedbackPercentage, listings: own, source: "demo" });
    await recordSellerObservation(db, { userId, marketplace: "EBAY_GB", username: seller.username, feedbackScore: (seller.feedbackScore ?? 0) + 25, feedbackPercentage: seller.feedbackPercentage, listings: own, source: "demo" });

    const known = await listKnownSellers(userId, db);
    const me = known.find((k) => k.username === seller.username)!;
    expect(me.researchedTimes).toBe(2);
    expect(await listKnownSellers(otherUserId, db)).toEqual([]);

    const intel = await getSellerIntelligence(userId, me.sellerKey, db, T2);
    expect(intel?.dossier.identity.username).toBe(seller.username);
    expect(intel?.dossier.matchedProducts.length).toBeGreaterThan(0);
    // another user who never researched this seller gets nothing
    expect(await getSellerIntelligence(otherUserId, me.sellerKey, db, T2)).toBeNull();

    const trend = sellersBecomingStronger(
      [{ sellerKey: me.sellerKey, username: me.username, isDemo: true, observations: [{ observedAt: T1.toISOString(), feedbackScore: 100, activeListingsSeen: 3 }, { observedAt: T2.toISOString(), feedbackScore: 125, activeListingsSeen: 5 }], competitorAppearances: [] }],
      T2,
    );
    expect(trend.data.sellers[0].signals).toEqual(expect.arrayContaining(["Feedback +25", "+2 listings seen"]));
  });

  it("an eBay account-deletion notice removes the seller's traces from the intelligence tables", async () => {
    const seller = r1.listings.find((l) => l.listing.seller.username)!.listing.seller;
    const [row] = await db.select().from(schema.sellers).where(eq(schema.sellers.sellerId, seller.username.toLowerCase()));
    const before = await loadProductObservations(db, userId, productId);
    expect(before.some((o) => o.competitorSellerKeys.includes(row.id))).toBe(true);

    const notice = accountDeletionNotificationSchema.parse(samplePayload({ id: "n-intel", username: seller.username, userId: "u-none" }));
    const out = await processAccountDeletion(db, notice);
    expect(out.status).toBe("processed");

    expect(await db.select().from(schema.sellerObservations).where(eq(schema.sellerObservations.sellerUuid, row.id))).toEqual([]);
    const after = await loadProductObservations(db, userId, productId);
    expect(after.some((o) => o.competitorSellerKeys.includes(row.id))).toBe(false);
    const sellerListing = r1.listings.find((l) => l.listing.seller.username === seller.username)!.listing.listingId;
    expect(after.some((o) => o.competitorListingIds.includes(sellerListing))).toBe(false);
    expect(JSON.stringify(await db.select().from(schema.intelligenceSignals))).not.toContain(seller.username);
  });
});
