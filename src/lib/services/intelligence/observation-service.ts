import "server-only";
import { loadUserSettings, memoForRequest } from "../request-cache";
import { realEvidence } from "@/lib/data-policy";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db/client";
import type { AnalysisResult } from "@/lib/domain/analysis";
import type { ResearchSettings } from "@/lib/domain/settings";
import type { DataSource, MarketplaceListing } from "@/lib/domain/types";
import type { Confidence } from "@/lib/intelligence/core";
import { factsFromAnalysis } from "@/lib/intelligence/context";
import { observationFromAnalysis } from "@/lib/intelligence/observation-builder";
import type { ProductObservation, SalesEvidence, Signal, SignalSeverity, SignalType } from "@/lib/intelligence/observations";
import { analyseOpportunity, type OpportunityIntelligence } from "@/lib/intelligence/opportunity";
import { productSeasonality } from "@/lib/intelligence/seasonal";
import { detectSignals } from "@/lib/intelligence/signals";
import type { ImportedEvidence } from "@/lib/intelligence/evidence";
import { loadImportedEvidence } from "../ingestion/evidence-service";

/**
 * Historical observation model (section 16) and signal persistence (section 17).
 *
 * Every analysis Arbitra stores also records one product observation; signals are then
 * detected ONLY by comparing that observation with the user's previous stored observation
 * of the same product (plus the seasonal calendar). Nothing is back-filled.
 */

type ObservationRow = typeof schema.productObservations.$inferSelect;
type SignalRow = typeof schema.intelligenceSignals.$inferSelect;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function rowToObservation(r: ObservationRow): ProductObservation {
  return {
    id: r.id,
    productId: r.productId,
    observedAt: r.observedAt.toISOString(),
    isDemo: r.isDemo,
    dataSource: r.dataSource as DataSource,
    supplierPrice: r.supplierPrice,
    supplierPriceSource: (r.supplierPriceSource as DataSource | null) ?? null,
    marketMedianPrice: r.marketMedianPrice,
    marketLowestPrice: r.marketLowestPrice,
    marketHighestPrice: r.marketHighestPrice,
    competitorCount: r.competitorCount,
    uniqueSellers: r.uniqueSellers,
    similarCount: r.similarCount,
    competitorListingIds: strings(r.competitorListingIds),
    competitorSellerKeys: strings(r.competitorSellerKeys),
    marginPct: r.marginPct,
    netProfit: r.netProfit,
    matchConfidence: r.matchConfidence,
    dataConfidence: r.dataConfidence,
    opportunityScore: r.opportunityScore,
    demandScore: r.demandScore,
    competitionScore: r.competitionScore,
    profitabilityScore: r.profitabilityScore,
    riskScore: r.riskScore,
    momentumScore: r.momentumScore,
    classification: r.classification,
    salesEvidence: r.salesEvidence as SalesEvidence,
    sellThroughPct: r.sellThroughPct,
    researchSellerCount: r.researchSellerCount,
    researchAvgSoldPrice: r.researchAvgSoldPrice,
    searchInterest: r.searchInterest,
    stockStatus: r.stockStatus,
    evidenceSources: strings(r.evidenceSources),
    trigger: r.trigger === "import" ? "import" : "analysis",
    reviewRating: r.reviewRating,
    reviewCount: r.reviewCount,
  };
}

export function rowToSignal(r: SignalRow): Signal {
  return {
    type: r.type as SignalType,
    severity: r.severity as SignalSeverity,
    productId: r.productId,
    key: r.signalKey,
    detectedAt: r.detectedAt.toISOString(),
    fromObservedAt: r.fromObservedAt?.toISOString() ?? null,
    toObservedAt: r.toObservedAt.toISOString(),
    title: r.title,
    detail: r.detail,
    before: r.before,
    after: r.after,
    change: r.change,
    changePct: r.changePct,
    eventId: r.eventId,
    evidence: strings(r.evidence),
    confidence: (r.confidence as Confidence) ?? { level: "INSUFFICIENT_DATA", score: 0, reasons: [] },
    isDemo: r.isDemo,
  };
}

export { loadUserSettings };

/** The user's observations of one product, oldest → newest. */
export async function loadProductObservations(db: Db, userId: string, productId: string, limit = 200): Promise<ProductObservation[]> {
  const rows = await db
    .select()
    .from(schema.productObservations)
    .where(and(and(eq(schema.productObservations.userId, userId), realEvidence(schema.productObservations.isDemo)), eq(schema.productObservations.productId, productId)))
    .orderBy(desc(schema.productObservations.observedAt))
    .limit(limit);
  return rows.reverse().map(rowToObservation);
}

/** All of the user's observations for many products, grouped (oldest → newest). */
export function loadObservationsByProduct(db: Db, userId: string, productIds: string[]): Promise<Map<string, ProductObservation[]>> {
  const ids = [...new Set(productIds)];
  return memoForRequest("observations", db, userId, [...ids].sort().join(","), Date.now(), () => loadObservationsUncached(db, userId, ids));
}

async function loadObservationsUncached(db: Db, userId: string, productIds: string[]): Promise<Map<string, ProductObservation[]>> {
  const out = new Map<string, ProductObservation[]>();
  if (!productIds.length) return out;
  for (let i = 0; i < productIds.length; i += 200) {
    const rows = await db
      .select()
      .from(schema.productObservations)
      .where(and(and(eq(schema.productObservations.userId, userId), realEvidence(schema.productObservations.isDemo)), inArray(schema.productObservations.productId, productIds.slice(i, i + 200))))
      .orderBy(asc(schema.productObservations.observedAt));
    for (const r of rows) {
      const arr = out.get(r.productId) ?? [];
      arr.push(rowToObservation(r));
      out.set(r.productId, arr);
    }
  }
  return out;
}

export async function loadSignals(db: Db, userId: string, opts: { productId?: string; sinceDays?: number; limit?: number } = {}): Promise<Signal[]> {
  const conds = [and(eq(schema.intelligenceSignals.userId, userId), realEvidence(schema.intelligenceSignals.isDemo))];
  if (opts.productId) conds.push(eq(schema.intelligenceSignals.productId, opts.productId));
  if (opts.sinceDays) conds.push(gte(schema.intelligenceSignals.detectedAt, new Date(Date.now() - opts.sinceDays * 86_400_000)));
  const rows = await db
    .select()
    .from(schema.intelligenceSignals)
    .where(and(...conds))
    .orderBy(desc(schema.intelligenceSignals.detectedAt))
    .limit(opts.limit ?? 200);
  return rows.map(rowToSignal);
}

async function sellerKeysFor(db: Db, result: AnalysisResult): Promise<string[]> {
  const competitors = result.listings.filter((l) => l.role === "competitor" && l.listing.seller.username);
  if (!competitors.length) return [];
  const marketplace = competitors[0].listing.marketplace;
  const names = [...new Set(competitors.map((c) => c.listing.seller.username.toLowerCase()))];
  const rows = await db
    .select({ id: schema.sellers.id })
    .from(schema.sellers)
    .where(and(eq(schema.sellers.marketplace, marketplace), inArray(schema.sellers.sellerId, names)));
  return rows.map((r) => r.id);
}

function observationValues(userId: string, analysisId: string | null, o: ProductObservation, importId: string | null = null) {
  return {
    userId,
    productId: o.productId,
    analysisId,
    importId,
    observedAt: new Date(o.observedAt),
    isDemo: o.isDemo,
    dataSource: o.dataSource,
    supplierPrice: o.supplierPrice,
    supplierPriceSource: o.supplierPriceSource,
    marketMedianPrice: o.marketMedianPrice,
    marketLowestPrice: o.marketLowestPrice,
    marketHighestPrice: o.marketHighestPrice,
    competitorCount: o.competitorCount,
    uniqueSellers: o.uniqueSellers,
    similarCount: o.similarCount,
    competitorListingIds: o.competitorListingIds,
    competitorSellerKeys: o.competitorSellerKeys,
    marginPct: o.marginPct,
    netProfit: o.netProfit,
    matchConfidence: o.matchConfidence,
    dataConfidence: o.dataConfidence,
    opportunityScore: o.opportunityScore,
    demandScore: o.demandScore,
    competitionScore: o.competitionScore,
    profitabilityScore: o.profitabilityScore,
    riskScore: o.riskScore,
    momentumScore: o.momentumScore,
    classification: o.classification,
    salesEvidence: o.salesEvidence,
    sellThroughPct: o.sellThroughPct ?? null,
    researchSellerCount: o.researchSellerCount ?? null,
    researchAvgSoldPrice: o.researchAvgSoldPrice ?? null,
    searchInterest: o.searchInterest === null || o.searchInterest === undefined ? null : Math.round(o.searchInterest),
    stockStatus: o.stockStatus ?? null,
    evidenceSources: o.evidenceSources ?? [],
    trigger: o.trigger ?? "analysis",
    reviewRating: o.reviewRating ?? null,
    reviewCount: o.reviewCount ?? null,
  };
}

/** Imported evidence for a product — best-effort (never breaks an analysis). */
async function evidenceFor(db: Db, userId: string, productId: string, now: Date): Promise<ImportedEvidence | null> {
  try {
    return await loadImportedEvidence(db, userId, productId, now);
  } catch (err) {
    console.warn(JSON.stringify({ event: "imported-evidence-load-failed", productId, error: err instanceof Error ? err.message : String(err) }));
    return null;
  }
}

export interface RecordedObservation {
  observation: ProductObservation;
  intel: OpportunityIntelligence;
  signals: Signal[];
}

/**
 * Record the observation for one stored analysis and persist any signals it triggers.
 * Re-recording the same analysis (e.g. after re-scoring) updates its observation in place.
 */
export async function recordProductObservation(
  db: Db,
  args: { userId: string; productId: string; analysisId: string; result: AnalysisResult; settings?: ResearchSettings; now?: Date },
): Promise<RecordedObservation> {
  const now = args.now ?? new Date();
  const settings = args.settings ?? (await loadUserSettings(db, args.userId));
  const all = await loadProductObservations(db, args.userId, args.productId);
  const observedAt = args.result.calculatedAt;
  // history = earlier observations of other analyses
  const history = all.filter((o) => o.observedAt < observedAt);
  const evidence = await evidenceFor(db, args.userId, args.productId, now);
  const intel = analyseOpportunity(args.result, history, settings, now, evidence);
  const observation = observationFromAnalysis({ productId: args.productId, result: args.result, intel, sellerKeys: await sellerKeysFor(db, args.result), evidence });

  const values = observationValues(args.userId, args.analysisId, observation);
  const [row] = await db
    .insert(schema.productObservations)
    .values(values)
    .onConflictDoUpdate({ target: schema.productObservations.analysisId, set: { ...values, analysisId: sql`excluded.analysis_id` } })
    .returning({ id: schema.productObservations.id });
  observation.id = row?.id;

  const prev = history.length ? history[history.length - 1] : null;
  const signals = await detectAndStoreSignals(db, { userId: args.userId, productId: args.productId, result: args.result, prev, observation, history, settings, now });
  const { tryRecordMonitoring } = await import("../monitoring/service");
  await tryRecordMonitoring(db, args.userId, args.productId, observation.id, now);
  return { observation, intel, signals };
}

async function detectAndStoreSignals(
  db: Db,
  args: { userId: string; productId: string; result: AnalysisResult; prev: ProductObservation | null; observation: ProductObservation; history: ProductObservation[]; settings: ResearchSettings; now: Date },
): Promise<Signal[]> {
  const { now, settings, history } = args;
  const facts = factsFromAnalysis(args.result);
  const seasonal = productSeasonality({ title: facts.title, category: facts.category, features: facts.features }, now).map((m) => ({
    eventId: m.eventId,
    name: m.name,
    researchStart: m.researchStart,
    sellingEnd: m.sellingEnd,
    relevance: m.relevance,
  }));
  const signals = detectSignals(args.prev, args.observation, { now, seasonal, history, currency: settings.currency });
  if (signals.length) {
    await db
      .insert(schema.intelligenceSignals)
      .values(
        signals.map((s) => ({
          userId: args.userId,
          productId: args.productId,
          signalKey: s.key,
          type: s.type,
          severity: s.severity,
          detectedAt: new Date(s.detectedAt),
          fromObservedAt: s.fromObservedAt ? new Date(s.fromObservedAt) : null,
          toObservedAt: new Date(s.toObservedAt),
          title: s.title,
          detail: s.detail,
          before: s.before,
          after: s.after,
          change: s.change,
          changePct: s.changePct,
          eventId: s.eventId ?? null,
          evidence: s.evidence,
          confidence: s.confidence,
          isDemo: s.isDemo,
        })),
      )
      .onConflictDoNothing({ target: [schema.intelligenceSignals.userId, schema.intelligenceSignals.signalKey] });
  }
  return signals;
}

/**
 * A data import / capture changed the evidence for a NON-demo product: record a NEW observation
 * (never overwriting earlier ones) from its latest analysis plus the imported evidence, then
 * detect signals against the previous observation. Demo products are skipped — imported real
 * data is never blended with demo data.
 */
export async function recordImportObservation(
  db: Db,
  args: { userId: string; productId: string; importId: string | null; settings?: ResearchSettings; now?: Date },
): Promise<RecordedObservation | null> {
  const now = args.now ?? new Date();
  const [latest] = await db
    .select({ result: schema.productAnalysis.result })
    .from(schema.productAnalysis)
    .where(and(and(eq(schema.productAnalysis.userId, args.userId), realEvidence(schema.productAnalysis.isDemo)), eq(schema.productAnalysis.productId, args.productId)))
    .orderBy(desc(schema.productAnalysis.calculatedAt))
    .limit(1);
  if (!latest) return null;
  const result = latest.result as AnalysisResult;
  if (result.isDemo) return null;
  const settings = args.settings ?? (await loadUserSettings(db, args.userId));
  const history = await loadProductObservations(db, args.userId, args.productId);
  const evidence = await loadImportedEvidence(db, args.userId, args.productId, now);
  const intel = analyseOpportunity(result, history, settings, now, evidence);
  const observation = observationFromAnalysis({ productId: args.productId, result, intel, sellerKeys: await sellerKeysFor(db, result), evidence, trigger: "import", observedAt: now.toISOString() });
  const [row] = await db.insert(schema.productObservations).values(observationValues(args.userId, null, observation, args.importId)).returning({ id: schema.productObservations.id });
  observation.id = row?.id;
  const prev = history.length ? history[history.length - 1] : null;
  const signals = await detectAndStoreSignals(db, { userId: args.userId, productId: args.productId, result, prev, observation, history, settings, now });
  const { tryRecordMonitoring } = await import("../monitoring/service");
  await tryRecordMonitoring(db, args.userId, args.productId, observation.id, now);
  return { observation, intel, signals };
}

/** Best-effort wrapper: an observation failure must never break an analysis. */
export async function tryRecordProductObservation(db: Db, args: Parameters<typeof recordProductObservation>[1]): Promise<RecordedObservation | null> {
  try {
    return await recordProductObservation(db, args);
  } catch (err) {
    console.warn(JSON.stringify({ event: "intelligence-observation-failed", productId: args.productId, error: err instanceof Error ? err.message : String(err) }));
    return null;
  }
}

/**
 * Record one look at a seller's listings during the user's seller research. Listings are
 * stored in the shared marketplace cache first (by the caller) so `listingIds` resolve later.
 */
export async function recordSellerObservation(
  db: Db,
  args: { userId: string; marketplace: string; username: string; feedbackScore: number | null; feedbackPercentage: number | null; listings: MarketplaceListing[]; source: DataSource },
): Promise<string | null> {
  if (!args.username) return null;
  const [seller] = await db
    .select({ id: schema.sellers.id })
    .from(schema.sellers)
    .where(and(eq(schema.sellers.marketplace, args.marketplace), eq(schema.sellers.sellerId, args.username.toLowerCase())))
    .limit(1);
  if (!seller) return null;
  const [row] = await db
    .insert(schema.sellerObservations)
    .values({
      userId: args.userId,
      sellerUuid: seller.id,
      feedbackScore: args.feedbackScore,
      feedbackPercentage: args.feedbackPercentage,
      activeListingsSeen: args.listings.length,
      listingIds: [...new Set(args.listings.map((l) => l.listingId))],
      isDemo: args.source === "demo",
      dataSource: args.source,
    })
    .returning({ id: schema.sellerObservations.id });
  return row?.id ?? null;
}
