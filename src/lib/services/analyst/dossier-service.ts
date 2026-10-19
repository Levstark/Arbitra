import "server-only";
import { realEvidence } from "@/lib/data-policy";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db/client";
import type { AnalysisResult } from "@/lib/domain/analysis";
import type { DataSource } from "@/lib/domain/types";
import { explainScoreChange } from "@/lib/intelligence/analyst";
import { analyseOpportunity } from "@/lib/intelligence/opportunity";
import { computeProfitIntelligence } from "@/lib/intelligence/profit-intel";
import type { OwnListingBrief, ProductDossier } from "@/lib/analyst/dossier";
import { loadEvidenceByProduct } from "../ingestion/evidence-service";
import { loadObservationsByProduct, loadSignals, loadUserSettings } from "../intelligence/observation-service";

/**
 * Builds analyst case files (ProductDossier) for the user's products by REUSING the existing
 * engines — analyseOpportunity (scores, Sell/Avoid, seasonal, product checks), Profit
 * Intelligence, explainScoreChange (history) and the evidence loaders. No business logic is
 * re-implemented here; this is orchestration and shaping only. Always scoped to one user.
 */

export interface DossierBundle {
  dossiers: ProductDossier[];
  /** The latest stored analysis per product (for Listing / Creative Studio tools). */
  results: Map<string, AnalysisResult>;
  /** Analysed products the user has in total. */
  total: number;
  catalog: Array<{ productId: string; title: string; isDemo: boolean; opportunity: number | null; analysedAt: string; sourceProductId: string | null; category: string | null }>;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export async function buildDossiers(db: Db, userId: string, opts: { productIds?: string[] | null; limit?: number; now: Date }): Promise<DossierBundle> {
  const now = opts.now;
  const settingsPromise = loadUserSettings(db, userId);
  const filter = opts.productIds?.length ? inArray(schema.productAnalysis.productId, opts.productIds.slice(0, 50)) : undefined;
  const latestQuery = db
    .selectDistinctOn([schema.productAnalysis.productId], {
      productId: schema.productAnalysis.productId,
      result: schema.productAnalysis.result,
      calculatedAt: schema.productAnalysis.calculatedAt,
      opportunity: schema.productAnalysis.opportunityScore,
      isDemo: schema.productAnalysis.isDemo,
      title: schema.products.title,
      category: schema.products.category,
      sourceMarketplace: schema.products.sourceMarketplace,
      sourceProductId: schema.products.sourceProductId,
      asin: schema.products.asin,
    })
    .from(schema.productAnalysis)
    .innerJoin(schema.products, eq(schema.productAnalysis.productId, schema.products.id))
    .where(filter ? and(and(eq(schema.productAnalysis.userId, userId), realEvidence(schema.productAnalysis.isDemo)), and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)), filter) : and(and(eq(schema.productAnalysis.userId, userId), realEvidence(schema.productAnalysis.isDemo)), and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo))))
    .orderBy(schema.productAnalysis.productId, desc(schema.productAnalysis.calculatedAt), desc(schema.productAnalysis.id)).as("latest_analysis");
  // settings and the latest analyses are independent: one round trip, not two
  const [settings, rows] = await Promise.all([settingsPromise, db.select().from(latestQuery).orderBy(desc(latestQuery.calculatedAt)).limit(3000)]);
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!latest.has(r.productId)) latest.set(r.productId, r);
  const catalog = [...latest.values()].map((r) => ({ productId: r.productId, title: r.title, isDemo: r.isDemo, opportunity: r.opportunity, analysedAt: r.calculatedAt.toISOString(), sourceProductId: r.sourceProductId, category: r.category ?? null }));
  const ids = (opts.productIds?.length ? opts.productIds.filter((id) => latest.has(id)) : [...latest.keys()]).slice(0, opts.limit ?? 60);
  const results = new Map<string, AnalysisResult>();
  if (!ids.length) return { dossiers: [], results, total: latest.size, catalog };

  const refsBy = new Map<string, string[]>();
  for (const id of ids) {
    const r = latest.get(id)!;
    refsBy.set(id, [...new Set([r.asin, r.sourceProductId, id].filter((x): x is string => Boolean(x)).map((x) => x.toLowerCase()))]);
  }
  const allRefs = [...new Set([...refsBy.values()].flat())];
  const [obsBy, signals, watched, evidenceBy, captureRows, ownListings] = await Promise.all([
    loadObservationsByProduct(db, userId, ids),
    loadSignals(db, userId, { sinceDays: 90, limit: 2000 }),
    db.select({ productId: schema.watchlists.productId }).from(schema.watchlists).where(and(eq(schema.watchlists.userId, userId), inArray(schema.watchlists.productId, ids))),
    loadEvidenceByProduct(db, userId, ids, now),
    db
      .select({ productId: schema.companionCaptures.productId, n: sql<number>`count(*)::int`, latest: sql<string>`max(${schema.companionCaptures.capturedAt})` })
      .from(schema.companionCaptures)
      .where(and(eq(schema.companionCaptures.userId, userId), inArray(schema.companionCaptures.productId, ids), eq(schema.companionCaptures.status, "saved")))
      .groupBy(schema.companionCaptures.productId),
    db
      .select()
      .from(schema.ownListingSnapshots)
      .where(and(eq(schema.ownListingSnapshots.userId, userId), or(inArray(schema.ownListingSnapshots.productId, ids), inArray(sql`lower(${schema.ownListingSnapshots.sku})`, allRefs))))
      .orderBy(desc(schema.ownListingSnapshots.observedAt))
      .limit(5000),
  ]);
  const watchSet = new Set(watched.map((w) => w.productId));
  const captures = new Map(captureRows.map((c) => [c.productId ?? "", { count: Number(c.n), latestAt: c.latest ? new Date(c.latest).toISOString() : null }]));

  const dossiers: ProductDossier[] = [];
  for (const id of ids) {
    const row = latest.get(id)!;
    const result = row.result as AnalysisResult;
    results.set(id, result);
    const observations = obsBy.get(id) ?? [];
    const history = observations.filter((o) => o.observedAt < result.calculatedAt || o.trigger === "import");
    const evidence = evidenceBy.get(id) ?? null;
    const intel = analyseOpportunity(result, history, settings, now, evidence);
    const mySignals = signals.filter((s) => s.productId === id);
    const change = explainScoreChange(observations, mySignals, now);
    const currency = result.product.currency ?? settings.currency;

    // ---- prices: the same choice the opportunity engine made (never invented) ----
    const ep = intel.evidenceProfit;
    const analysisSupplier = result.profit.supplierPrice;
    const supplierPrice = ep ? ep.supplierPrice : analysisSupplier.value;
    const supplierFromCapture = Boolean(ep && evidence?.supplier && ep.supplierPrice !== analysisSupplier.value);
    const supplierPriceSource: DataSource | null = supplierPrice === null ? null : supplierFromCapture ? "supplier_observation" : (analysisSupplier.source as DataSource);
    // selling price for profit, strongest first: matched eBay SOLD results → Product Research SOLD
    // price → your own target → unavailable. Asking prices (API listings or listings you viewed)
    // never price a sale — they describe current competition, not what buyers paid.
    const target = result.profit.targetSalePrice;
    let salePrice: number | null = null;
    let salePriceBasis: ProductDossier["profit"]["salePriceBasis"] = "none";
    if (evidence?.market?.priceBasis === "sold" && evidence.market.demandScope === "product" && evidence.market.typicalPrice != null) {
      salePrice = evidence.market.typicalPrice;
      salePriceBasis = "observed_sold";
    } else if (evidence?.research?.avgSoldPrice != null) {
      salePrice = ep?.salePriceSource === "research" ? ep.salePrice : evidence.research.avgSoldPrice;
      salePriceBasis = "research_sold";
    } else if (target.value !== null && target.source === "user") {
      salePrice = target.value;
      salePriceBasis = "target";
    }
    const supplierShipping = supplierFromCapture ? (evidence?.supplier?.postage ?? null) : result.profit.supplierShipping.value;
    const pi = computeProfitIntelligence({
      supplierCost: supplierPrice,
      supplierShipping,
      salePrice,
      postageCharged: 0,
      // unset postage stays unset: profit is reported as excluding it, never as "free"
      ownPostageCost: settings.fees.postageCostPerOrder ?? null,
      otherCosts: settings.fees.otherCostsPerOrder,
      fees: settings.fees,
      minProfit: settings.minProfit,
      minMarginPct: settings.minMarginPct,
      currency,
    });

    // ---- own Seller Hub listing linked by product id or custom label = ASIN / id ----
    const refs = new Set(refsBy.get(id) ?? []);
    const ol = ownListings.find((l) => l.productId === id || (l.sku && refs.has(l.sku.toLowerCase())));
    const ownListing: OwnListingBrief | null = ol
      ? { title: ol.title, price: ol.price, currency: ol.currency, impressions: ol.impressions, pageViews: ol.pageViews, clickThroughPct: ol.clickThroughPct, salesConversionPct: ol.salesConversionPct, watchers: ol.watchers, quantitySold: ol.quantitySold, observedAt: (ol.periodEnd ?? ol.observedAt).toISOString() }
      : null;

    const seasonal = intel.seasonal;
    const s = intel.scores;
    const sc = (x: { score: number | null; summary: string }) => ({ score: x.score, summary: x.summary });
    dossiers.push({
      productId: id,
      title: row.title,
      category: row.category ?? result.product.category ?? null,
      href: `/products/${id}`,
      isDemo: result.isDemo,
      isCaptureProduct: row.sourceMarketplace === "SUPPLIER_CAPTURE",
      currency,
      analysedAt: result.calculatedAt,
      marketSource: (result.listings[0]?.listing.source as DataSource | undefined) ?? (result.isDemo ? "demo" : null),
      opportunity: sc(intel.opportunity),
      classification: {
        code: intel.classification.code,
        label: intel.classification.label,
        summary: intel.classification.summary,
        concerns: intel.classification.concerns.map((c) => ({ code: c.code, dimension: c.dimension, severity: c.severity, title: c.title, detail: c.detail, evidenceId: c.evidenceId })),
        supports: intel.classification.supports,
        checks: intel.classification.checks,
      },
      scores: { demand: sc(s.demand), competition: sc(s.competition), profitability: sc(s.profitability), risk: sc(s.risk), momentum: sc(s.momentum), dataConfidence: sc(s.dataConfidence) },
      intelConfidence: { level: intel.confidence.level, score: intel.confidence.score },
      salesEvidence: intel.salesEvidence,
      historicalSalesUnavailable: intel.historicalSalesUnavailable,
      market: {
        medianPrice: result.listings.length ? result.competition.medianPrice : null,
        lowestPrice: result.listings.length ? result.competition.lowestPrice : null,
        uniqueSellers: result.listings.length ? result.competition.uniqueSellers : intel.importedEvidence.applied ? (evidence?.research?.sellerCount ?? null) : null,
        competitorCount: result.listings.length ? result.competition.matchedListings : null,
        freeShippingPct: result.listings.length ? result.competition.freeShippingPct : null,
        topSellerShare: result.listings.length ? result.competition.topSellerShare : null,
        priceConcentration: result.listings.length ? result.competition.priceConcentration : null,
        source: (result.listings[0]?.listing.source as DataSource | undefined) ?? null,
      },
      profit: {
        supplierPrice,
        supplierPriceSource,
        salePrice,
        salePriceBasis,
        netProfit: supplierShipping === null ? null : num(pi.estimatedNetProfit),
        marginPct: supplierShipping === null ? null : num(pi.marginPct),
        roiPct: supplierShipping === null ? null : num(pi.roiPct),
        breakEven: supplierShipping === null ? null : num(pi.breakEvenPrice),
        minViable: supplierShipping === null ? null : num(pi.minimumViablePrice),
        riskAdjusted: supplierShipping === null ? null : num(pi.riskAdjustedProfit),
        meetsMinProfit: supplierShipping === null ? null : pi.meetsMinProfit,
        meetsMinMargin: supplierShipping === null ? null : pi.meetsMinMargin,
        missing: supplierShipping === null ? [...pi.missing, "Supplier delivery"] : pi.missing,
        warnings: pi.warnings.filter((w) => w.code !== "MISSING_SUPPLIER_COST" && w.code !== "MISSING_SALE_PRICE" && w.code !== "NO_GOALS").map((w) => w.message),
        assumptions: pi.assumptions.slice(0, 4),
        ownPostage: settings.fees.postageCostPerOrder ?? null,
      },
      evidence,
      importedApplied: intel.importedEvidence.applied,
      importedNote: intel.importedEvidence.note,
      ownListing,
      seasonal: seasonal
        ? {
            score: seasonal.score,
            summary: seasonal.summary,
            evergreen: seasonal.evergreen,
            openingSoon: seasonal.windowOpeningSoon,
            closingSoon: seasonal.windowClosingSoon,
            best: seasonal.best ? { eventId: seasonal.best.eventId, name: seasonal.best.name, phase: seasonal.best.phase, lateEntryRisk: seasonal.best.lateEntryRisk, daysRemaining: seasonal.best.daysRemaining, relevance: seasonal.best.relevance, researchStart: seasonal.best.researchStart, sellingStart: seasonal.best.sellingStart, sellingEnd: seasonal.best.sellingEnd } : null,
            eventIds: seasonal.matches.filter((m) => m.relevance >= 40).map((m) => m.eventId),
          }
        : null,
      productRisks: intel.productRisks.map((r) => ({ code: r.code, label: r.title, severity: r.severity, detail: r.detail })),
      signals: mySignals,
      history: {
        count: observations.length,
        first: observations[0]?.observedAt ?? null,
        latest: observations.at(-1)?.observedAt ?? null,
        previousAt: change.data.from,
        changes: change.data.changes.map((c) => ({ label: c.label, before: c.before, after: c.after, change: c.change, kind: c.kind })),
        classificationChange: change.data.classificationChange,
      },
      watched: watchSet.has(id),
      captures: captures.get(id) ?? { count: 0, latestAt: null },
      evidenceBadges: intel.evidenceBadges,
    });
  }
  return { dossiers, results, total: latest.size, catalog };
}
