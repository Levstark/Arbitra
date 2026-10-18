import "server-only";
import { realEvidence } from "@/lib/data-policy";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { getDb, schema, type Db } from "@/lib/db/client";
import type { AnalysisResult } from "@/lib/domain/analysis";
import type { DataSource } from "@/lib/domain/types";
import { isUuid } from "@/lib/validation/ids";
import { factsFromAnalysis } from "@/lib/intelligence/context";
import { buildMarketPulse, type MarketPulse, type PulseFilters, type PulseItem } from "@/lib/intelligence/market-pulse";
import type { ImportedEvidence } from "@/lib/intelligence/evidence";
import type { ProductObservation, Signal } from "@/lib/intelligence/observations";
import { analyseOpportunity, type OpportunityIntelligence } from "@/lib/intelligence/opportunity";
import { productSeasonality } from "@/lib/intelligence/seasonal";
import {
  buildSellerDossier,
  compareSellers,
  sellerProductPerformance,
  type SellerComparison,
  type SellerDossier,
  type SellerListingInput,
  type SellerObservationInput,
  type SellerPerformance,
} from "@/lib/intelligence/seller-intel";
import { loadEvidenceByProduct, loadImportedEvidence } from "../ingestion/evidence-service";
import { loadObservationsByProduct, loadProductObservations, loadSignals, loadUserSettings } from "./observation-service";

/**
 * Read models for the Commerce Intelligence pages. Everything is scoped to the signed-in user:
 * only their own analyses, observations, signals and the sellers that appear in THEIR research.
 */

// ---------------------------------------------------------------------------
// Product intelligence
// ---------------------------------------------------------------------------

export interface ProductIntelligence {
  intel: OpportunityIntelligence;
  observations: ProductObservation[];
  signals: Signal[];
  /** Imported evidence linked to this product (shown even when it can't be combined, e.g. demo). */
  evidence: ImportedEvidence | null;
}

/** Intelligence for the latest (or a given) analysis of one product, with its stored history. */
export async function getProductIntelligence(userId: string, productId: string, result: AnalysisResult, db?: Db): Promise<ProductIntelligence> {
  const d = db ?? (await getDb());
  const now = new Date();
  const [settings, observations, signals, evidence] = await Promise.all([
    loadUserSettings(d, userId),
    loadProductObservations(d, userId, productId),
    loadSignals(d, userId, { productId, limit: 50 }),
    loadImportedEvidence(d, userId, productId, now),
  ]);
  // History excludes this analysis; import observations made after it still count as history.
  const history = observations.filter((o) => o.observedAt < result.calculatedAt || o.trigger === "import");
  return { intel: analyseOpportunity(result, history, settings, now, evidence), observations, signals, evidence };
}

// ---------------------------------------------------------------------------
// Market Pulse
// ---------------------------------------------------------------------------

export async function getPulseItems(userId: string, db?: Db, now = new Date()): Promise<PulseItem[]> {
  const d = db ?? (await getDb());
  const settingsPromise = loadUserSettings(d, userId);
  // latest analysis per product
  const latestQuery = d
    .selectDistinctOn([schema.productAnalysis.productId], { productId: schema.productAnalysis.productId, result: schema.productAnalysis.result, calculatedAt: schema.productAnalysis.calculatedAt, imageUrl: schema.products.imageUrl, title: schema.products.title, category: schema.products.category })
    .from(schema.productAnalysis)
    .innerJoin(schema.products, eq(schema.productAnalysis.productId, schema.products.id))
    .where(and(eq(schema.productAnalysis.userId, userId), realEvidence(schema.productAnalysis.isDemo)))
    .orderBy(schema.productAnalysis.productId, desc(schema.productAnalysis.calculatedAt), desc(schema.productAnalysis.id)).as("latest_analysis");
  const [settings, rows] = await Promise.all([settingsPromise, d.select().from(latestQuery).orderBy(desc(latestQuery.calculatedAt)).limit(1000)]);
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!latest.has(r.productId)) latest.set(r.productId, r);
  const ids = [...latest.keys()].slice(0, 200);
  if (!ids.length) return [];
  const [obsBy, signals, watched, evidenceBy] = await Promise.all([
    loadObservationsByProduct(d, userId, ids),
    loadSignals(d, userId, { sinceDays: 30, limit: 1000 }),
    d.select({ productId: schema.watchlists.productId }).from(schema.watchlists).where(eq(schema.watchlists.userId, userId)),
    loadEvidenceByProduct(d, userId, ids, now),
  ]);
  const watchSet = new Set(watched.map((w) => w.productId));
  const items: PulseItem[] = [];
  for (const id of ids) {
    const row = latest.get(id)!;
    const result = row.result as AnalysisResult;
    const observations = obsBy.get(id) ?? [];
    const history = observations.filter((o) => o.observedAt < result.calculatedAt || o.trigger === "import");
    const evidence = evidenceBy.get(id) ?? null;
    const intel = analyseOpportunity(result, history, settings, now, evidence);
    const ep = intel.evidenceProfit;
    const facts = factsFromAnalysis(result);
    const seasons = productSeasonality({ title: facts.title, category: facts.category, features: facts.features }, now)
      .filter((m) => m.relevance >= 40)
      .map((m) => m.eventId);
    items.push({
      productId: id,
      title: row.title,
      imageUrl: row.imageUrl && !row.imageUrl.startsWith("data:") ? row.imageUrl : null,
      category: row.category ?? result.product.category,
      marketplace: result.listings[0]?.listing.marketplace ?? settings.ebayMarketplace,
      isDemo: result.isDemo,
      observedAt: result.calculatedAt,
      firstObservedAt: observations[0]?.observedAt ?? result.calculatedAt,
      observations: Math.max(observations.length, 1),
      supplierPrice: ep ? ep.supplierPrice : result.profit.supplierPrice.value,
      marginPct: ep ? ep.marginPct : (result.profit.result?.marginPct ?? null),
      uniqueSellers: result.listings.length ? result.competition.uniqueSellers : intel.importedEvidence.applied ? (evidence?.research?.sellerCount ?? null) : null,
      opportunity: intel.opportunity.score,
      confidenceLevel: intel.confidence.level,
      classification: intel.classification.code,
      momentum: intel.scores.momentum.score,
      signals: signals.filter((s) => s.productId === id),
      seasonalEventIds: seasons,
      watched: watchSet.has(id),
      historicalSalesUnavailable: intel.historicalSalesUnavailable,
      evidenceBadges: intel.evidenceBadges,
      sellThroughPct: intel.importedEvidence.applied ? (evidence?.research?.sellThroughPct ?? null) : null,
    });
  }
  return items;
}

export async function getMarketPulse(userId: string, filters: PulseFilters, now = new Date()): Promise<{ pulse: MarketPulse; anyDemo: boolean }> {
  const items = await getPulseItems(userId, undefined, now);
  return { pulse: buildMarketPulse(items, filters, now), anyDemo: items.some((i) => i.isDemo) };
}

// ---------------------------------------------------------------------------
// Seller intelligence
// ---------------------------------------------------------------------------

export interface KnownSeller {
  sellerKey: string;
  username: string;
  marketplace: string;
  feedbackScore: number | null;
  feedbackPercentage: number | null;
  isDemo: boolean;
  /** Distinct products of yours this seller competes on. */
  productsOverlapping: number;
  /** Times you researched this seller directly. */
  researchedTimes: number;
}

/** Sellers that appear in the user's own research (matched listings or seller research). */
export async function listKnownSellers(userId: string, db?: Db): Promise<KnownSeller[]> {
  const d = db ?? (await getDb());
  const matched = await d
    .select({ sellerId: schema.marketplaceListings.sellerId, marketplace: schema.marketplaceListings.marketplace, productId: schema.productListingMatches.productId })
    .from(schema.productListingMatches)
    .innerJoin(schema.products, eq(schema.productListingMatches.productId, schema.products.id))
    .innerJoin(schema.marketplaceListings, eq(schema.productListingMatches.listingUuid, schema.marketplaceListings.id))
    .where(and(and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)), inArray(schema.productListingMatches.role, ["competitor", "similar"])));
  const researched = await d
    .select({ sellerUuid: schema.sellerObservations.sellerUuid, n: sql<number>`count(*)::int` })
    .from(schema.sellerObservations)
    .where(and(eq(schema.sellerObservations.userId, userId), realEvidence(schema.sellerObservations.isDemo)))
    .groupBy(schema.sellerObservations.sellerUuid);
  const overlap = new Map<string, Set<string>>();
  for (const m of matched) {
    if (!m.sellerId) continue;
    const k = `${m.marketplace}:${m.sellerId}`;
    const set = overlap.get(k) ?? new Set<string>();
    set.add(m.productId);
    overlap.set(k, set);
  }
  const keys = [...overlap.keys()];
  const conds = [
    ...(keys.length ? [or(...keys.map((k) => and(eq(schema.sellers.marketplace, k.split(":")[0]), eq(schema.sellers.sellerId, k.slice(k.indexOf(":") + 1)))))] : []),
    ...(researched.length ? [inArray(schema.sellers.id, researched.map((r) => r.sellerUuid))] : []),
  ];
  if (!conds.length) return [];
  const sellers = await d.select().from(schema.sellers).where(and(or(...conds), realEvidence(schema.sellers.isDemo)));
  const researchedBy = new Map(researched.map((r) => [r.sellerUuid, Number(r.n)]));
  return sellers
    .map((s) => ({
      sellerKey: s.id,
      username: s.username,
      marketplace: s.marketplace,
      feedbackScore: s.feedbackScore,
      feedbackPercentage: s.feedbackPercentage,
      isDemo: s.isDemo,
      productsOverlapping: overlap.get(`${s.marketplace}:${s.sellerId}`)?.size ?? 0,
      researchedTimes: researchedBy.get(s.id) ?? 0,
    }))
    .sort((a, b) => b.productsOverlapping - a.productsOverlapping || b.researchedTimes - a.researchedTimes || a.username.localeCompare(b.username));
}

export interface SellerIntelligence {
  dossier: SellerDossier;
  performance: SellerPerformance;
  currency: string;
}

/** Build the dossier for one seller (by sellers.id), from the user's own research only. */
export async function getSellerIntelligence(userId: string, sellerKey: string, db?: Db, now = new Date()): Promise<SellerIntelligence | null> {
  if (!isUuid(sellerKey)) return null;
  const d = db ?? (await getDb());
  const [seller] = await d.select().from(schema.sellers).where(and(eq(schema.sellers.id, sellerKey), realEvidence(schema.sellers.isDemo))).limit(1);
  if (!seller) return null;
  const settings = await loadUserSettings(d, userId);

  // the user's own seller-research observations of this seller
  const obsRows = await d
    .select()
    .from(schema.sellerObservations)
    .where(and(and(eq(schema.sellerObservations.userId, userId), realEvidence(schema.sellerObservations.isDemo)), eq(schema.sellerObservations.sellerUuid, sellerKey)))
    .orderBy(schema.sellerObservations.observedAt);
  const observations: SellerObservationInput[] = obsRows.map((o) => ({
    observedAt: o.observedAt.toISOString(),
    feedbackScore: o.feedbackScore,
    activeListingsSeen: o.activeListingsSeen,
    listingIds: Array.isArray(o.listingIds) ? (o.listingIds as unknown[]).filter((x): x is string => typeof x === "string") : [],
  }));
  const researchedIds = new Set(observations.flatMap((o) => o.listingIds));

  // the user's matches against this seller's listings
  const matches = await d
    .select({
      listingUuid: schema.productListingMatches.listingUuid,
      productId: schema.productListingMatches.productId,
      role: schema.productListingMatches.role,
      matchConfidence: schema.productListingMatches.matchConfidence,
      title: schema.products.title,
    })
    .from(schema.productListingMatches)
    .innerJoin(schema.products, eq(schema.productListingMatches.productId, schema.products.id))
    .innerJoin(schema.marketplaceListings, eq(schema.productListingMatches.listingUuid, schema.marketplaceListings.id))
    .where(and(and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)), eq(schema.marketplaceListings.marketplace, seller.marketplace), eq(schema.marketplaceListings.sellerId, seller.sellerId)));
  const matchedUuids = new Set(matches.map((m) => m.listingUuid));
  if (!matches.length && !observations.length) return null; // not part of this user's research

  const listingRows = await d
    .select()
    .from(schema.marketplaceListings)
    .where(and(eq(schema.marketplaceListings.marketplace, seller.marketplace), eq(schema.marketplaceListings.sellerId, seller.sellerId)));
  const listings = listingRows.filter((l) => matchedUuids.has(l.id) || researchedIds.has(l.listingId));
  const uuids = listings.map((l) => l.id);

  const snaps = uuids.length
    ? await d.select().from(schema.listingSnapshots).where(inArray(schema.listingSnapshots.listingUuid, uuids)).orderBy(schema.listingSnapshots.capturedAt)
    : [];
  const sold = uuids.length
    ? await d
        .select()
        .from(schema.salesObservations)
        .where(and(inArray(schema.salesObservations.listingUuid, uuids), or(eq(schema.salesObservations.dataSource, "ebay_insights"), and(eq(schema.salesObservations.dataSource, "csv_import"), eq(schema.salesObservations.userId, userId)))))
        .orderBy(desc(schema.salesObservations.periodEnd))
    : [];

  // market prices for the matched products (latest observation, else latest analysis median)
  const productIds = [...new Set(matches.map((m) => m.productId))];
  const latestObs = productIds.length
    ? await d
        .select({ productId: schema.productObservations.productId, median: schema.productObservations.marketMedianPrice, lowest: schema.productObservations.marketLowestPrice, at: schema.productObservations.observedAt })
        .from(schema.productObservations)
        .where(and(and(eq(schema.productObservations.userId, userId), realEvidence(schema.productObservations.isDemo)), inArray(schema.productObservations.productId, productIds)))
        .orderBy(desc(schema.productObservations.observedAt))
    : [];
  const market = new Map<string, { median: number | null; lowest: number | null }>();
  for (const o of latestObs) if (!market.has(o.productId)) market.set(o.productId, { median: o.median, lowest: o.lowest });
  const missing = productIds.filter((p) => !market.has(p));
  if (missing.length) {
    const a = await d
      .select({ productId: schema.productAnalysis.productId, median: schema.productAnalysis.medianPrice })
      .from(schema.productAnalysis)
      .where(and(and(eq(schema.productAnalysis.userId, userId), realEvidence(schema.productAnalysis.isDemo)), inArray(schema.productAnalysis.productId, missing)))
      .orderBy(desc(schema.productAnalysis.calculatedAt));
    for (const r of a) if (!market.has(r.productId)) market.set(r.productId, { median: r.median, lowest: null });
  }

  const inputs: SellerListingInput[] = listings.map((l) => {
    const m = matches.filter((x) => x.listingUuid === l.id).sort((a, b) => b.matchConfidence - a.matchConfidence)[0];
    const s = sold.filter((x) => x.listingUuid === l.id);
    const w = (days: number) => s.find((x) => x.windowDays === days)?.soldQuantity ?? null;
    return {
      listingId: l.listingId,
      title: l.title,
      categoryName: l.categoryName,
      price: l.price,
      shipping: l.shipping,
      currency: l.currency,
      condition: l.condition,
      brand: l.brand,
      firstSeenAt: l.firstSeenAt.toISOString(),
      lastSeenAt: l.lastSeenAt.toISOString(),
      active: l.active,
      itemCreationDate: l.itemCreationDate?.toISOString() ?? null,
      lifetimeSoldQuantity: l.lifetimeSoldQuantity,
      source: l.dataSource as DataSource,
      snapshots: snaps.filter((x) => x.listingUuid === l.id).map((x) => ({ capturedAt: x.capturedAt.toISOString(), price: x.price, soldCounter: x.lifetimeSoldQuantity })),
      soldHistory: s.length ? { source: s[0].dataSource as "ebay_insights" | "csv_import", sold30: w(30), sold90: w(90), lastSoldAt: s[0].lastSoldAt?.toISOString() ?? null } : null,
      matchedProduct: m && (m.role === "competitor" || m.role === "similar") ? { productId: m.productId, title: m.title, role: m.role, matchScore: m.matchConfidence, marketMedian: market.get(m.productId)?.median ?? null, marketLowest: market.get(m.productId)?.lowest ?? null } : null,
    };
  });

  const dossier = buildSellerDossier({
    profile: {
      sellerKey: seller.id,
      username: seller.username,
      marketplace: seller.marketplace,
      feedbackScore: seller.feedbackScore,
      feedbackPercentage: seller.feedbackPercentage,
      topRated: seller.topRated,
      accountType: seller.accountType,
      isDemo: seller.isDemo,
      source: seller.dataSource as DataSource,
    },
    listings: inputs,
    observations,
    now,
  });
  return { dossier, performance: sellerProductPerformance(inputs, now), currency: settings.currency };
}

export async function compareKnownSellers(userId: string, sellerKeys: string[], now = new Date()): Promise<{ comparison: SellerComparison; currency: string } | null> {
  const db = await getDb();
  const keys = [...new Set(sellerKeys.filter(isUuid))].slice(0, 6);
  const out: SellerDossier[] = [];
  let currency = "GBP";
  for (const k of keys) {
    const s = await getSellerIntelligence(userId, k, db, now);
    if (s) {
      out.push(s.dossier);
      currency = s.currency;
    }
  }
  if (out.length < 2) return null;
  return { comparison: compareSellers(out), currency };
}

/** Find a seller in the user's research by username (used to link Seller Research → dossier). */
export async function findKnownSellerKey(userId: string, username: string, marketplace: string): Promise<string | null> {
  const db = await getDb();
  const [s] = await db
    .select({ id: schema.sellers.id })
    .from(schema.sellers)
    .where(and(eq(schema.sellers.marketplace, marketplace), eq(schema.sellers.sellerId, username.toLowerCase())))
    .limit(1);
  if (!s) return null;
  const known = await listKnownSellers(userId, db);
  return known.some((k) => k.sellerKey === s.id) ? s.id : null;
}
