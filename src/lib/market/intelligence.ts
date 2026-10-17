import { competitionIntelligence, type CompetitionIntel } from "./competition";
import { marketConfidence, type MarketConfidence } from "./confidence";
import { allWindows, historyDepthDays, monthlyCounts } from "./history";
import { cleanObservations, soldCoverage } from "./observations";
import { priceIntelligence, type PriceIntel } from "./price";
import type { RankInput } from "./ranking";
import { seasonality, type CalendarContext, type SeasonalityIntel } from "./seasonality";
import { DEMAND_ORDER, PERIOD_DAYS, PERIODS, isSameProduct, type DemandLevel, type EvidenceLevel, type EvidenceScope, type MarketRow, type MarketSnapshot, type Period, type QualityIssue, type TrendLevel } from "./types";
import { levelFor, salesVelocity, thresholds, type VelocityResult, type VelocityView } from "./velocity";
import { deriveResearchState, type MarketResearchState } from "./research";

/**
 * MarketIntelligence — ONE calculation for a product's eBay market picture, per period.
 *
 * Input: the public eBay pages the user captured for this product (search / sold / completed
 * results and listings, each row already identity-matched), optional Product Research and the
 * UK calendar. Output: velocity, price, competition, seasonality and evidence confidence for
 * 7D / 30D / 3M / 6M / 1Y, plus a compact summary that feeds the single product decision.
 * Pure and deterministic for a given `now`.
 */

export interface ResearchInput {
  query: string;
  totalSold: number | null;
  periodDays: number | null;
  sellerCount: number | null;
  observedAt: string;
}

export interface MarketIntelligenceInput {
  identity?: { title: string; brand?: string | null; model?: string | null };
  decision?: string;
  sessionStartedAt?: string;
  productId: string;
  category: string | null;
  snapshots: MarketSnapshot[];
  rows: MarketRow[];
  now: Date;
  strongSales30?: number;
  research?: ResearchInput | null;
  calendar?: CalendarContext | null;
}

export interface PeriodView {
  period: Period;
  velocity: VelocityView;
  price: PriceIntel;
  competition: CompetitionIntel;
}

export interface MarketIntelligence {
  research: MarketResearchState;
  productId: string;
  generatedAt: string;
  hasMarketData: boolean;
  periods: Record<Period, PeriodView>;
  velocity: VelocityResult;
  seasonality: SeasonalityIntel;
  confidence: MarketConfidence;
  issues: QualityIssue[];
  counts: { captures: number; captureDays: number; rows: number; sameProductRows: number; sales: number; listings: number; possibleMatches: number };
  historyDays: number;
  sampleCaptures: number;
  latestObservedAt: string | null;
  /** Research vs observed disagreement, when there is one. */
  contradiction: string | null;
}

/** The compact summary the product decision consumes (one source for every page). */
export interface MarketEvidence {
  research?: MarketResearchState;
  sellingNowPer30: number | null;
  sellingNowAtLeast: boolean;
  demandLevel: DemandLevel | null;
  demandScope: EvidenceScope | null;
  sales30: number;
  sales90: number;
  trend30: TrendLevel | null;
  /** Typical price buyers paid (median sold total of the last 30 days, else 3 months). */
  typicalPrice: number | null;
  /** False when most sold rows didn't show postage: the typical price is the item price only. */
  typicalPriceIncludesPostage: boolean;
  priceBasis: "sold" | "asking" | "none";
  priceStability: PriceIntel["stability"];
  competition: { level: CompetitionIntel["level"]; sellers: number | null; listings: number | null; topSellerShare: number | null; scope: EvidenceScope | null };
  confidence: EvidenceLevel;
  confidenceScore: number;
  independentCaptures: number;
  sameProductSales: number;
  latestObservedAt: string | null;
  contradiction: string | null;
}

const RESEARCH_PERIOD_FALLBACK = null;

export function buildMarketIntelligence(i: MarketIntelligenceInput): MarketIntelligence {
  const clean = cleanObservations(i.snapshots, i.rows, { now: i.now });
  const coverage = soldCoverage(clean.snapshots, clean.rows);
  const windows = allWindows(clean.soldEvents, coverage, i.now);
  const historyDays = historyDepthDays(coverage, i.now);
  const research = i.research && i.research.totalSold !== null && i.research.periodDays ? { ratePer30: Math.round((i.research.totalSold / i.research.periodDays) * 300) / 10, periodDays: i.research.periodDays, query: i.research.query } : RESEARCH_PERIOD_FALLBACK;

  // first pass without seasonality (it needs the velocity patterns)
  const v0 = salesVelocity(windows, { strongSales30: i.strongSales30, research, historyDays });
  const season = seasonality(monthlyCounts(clean.soldEvents), historyDays, v0.patterns, i.calendar ?? null);
  const velocity = season.seasonClass === "SEASONAL" || season.seasonClass === "EVENT_DRIVEN" ? (season.possible ? v0 : salesVelocity(windows, { strongSales30: i.strongSales30, research, historyDays, seasonal: true })) : v0;

  let contradiction: string | null = null;
  if (research && velocity.scope === "product" && velocity.sellingNowPer30 !== null && !velocity.sellingNowAtLeast) {
    const obs = velocity.sellingNowPer30;
    if (obs > research.ratePer30 * 3 && obs - research.ratePer30 >= 5) contradiction = `matched eBay sales (≈ ${obs}/30 days) are far above your Product Research for the whole search (≈ ${research.ratePer30}/30 days)`;
    else if (research.ratePer30 > Math.max(obs, 1) * 10) contradiction = `Product Research for the search (≈ ${research.ratePer30}/30 days) is far above the matched sales Arbitra saw (≈ ${obs}/30 days) — the search may mostly be other items`;
  }

  const periods = Object.fromEntries(
    PERIODS.map((p) => {
      const days = PERIOD_DAYS[p];
      const price = priceIntelligence(clean.soldEvents, clean.active, i.now, days);
      const vw = velocity.windows[p];
      const competition = competitionIntelligence(clean.active, clean.soldEvents, i.now, days, { salesPer30: vw.scope === "product" ? vw.ratePer30 : null, researchSellers: i.research?.sellerCount ? { count: i.research.sellerCount, query: i.research.query } : null });
      return [p, { period: p, velocity: vw, price, competition }];
    }),
  ) as Record<Period, PeriodView>;

  const confidence = marketConfidence({ snapshots: clean.snapshots, rows: clean.rows, soldEvents: clean.soldEvents, active: clean.active, now: i.now, historyDays, hasResearch: Boolean(i.research), contradiction });
  const sameRows = clean.rows.filter((r) => isSameProduct(r.matchClass));
  const latest = clean.snapshots.map((s) => s.capturedAt).sort().at(-1) ?? null;
  return {
    research: deriveResearchState({ ...i, active: clean.active, sold: clean.soldEvents, snapshots: clean.snapshots, rows: clean.rows, windows }),
    productId: i.productId,
    generatedAt: i.now.toISOString(),
    hasMarketData: sameRows.length > 0,
    periods,
    velocity,
    seasonality: season,
    confidence,
    issues: clean.issues,
    counts: {
      captures: clean.snapshots.length,
      captureDays: new Set(clean.snapshots.map((s) => s.capturedAt.slice(0, 10))).size,
      rows: clean.rows.length,
      sameProductRows: sameRows.length,
      sales: clean.soldEvents.filter((e) => isSameProduct(e.matchClass)).length,
      listings: clean.active.filter((a) => isSameProduct(a.matchClass)).length,
      possibleMatches: clean.rows.filter((r) => r.matchClass === "POSSIBLE").length,
    },
    historyDays,
    sampleCaptures: coverage.sampleSnapshots,
    latestObservedAt: latest,
    contradiction,
  };
}

export function marketEvidence(m: MarketIntelligence): MarketEvidence {
  const p30 = m.periods["30d"];
  const p90 = m.periods["3m"];
  const price = p30.price.basis === "sold" ? p30.price : p90.price.basis === "sold" ? p90.price : p30.price.basis !== "none" ? p30.price : p90.price;
  const c = p30.competition;
  return {
    research: m.research,
    sellingNowPer30: m.velocity.sellingNowPer30,
    sellingNowAtLeast: m.velocity.sellingNowAtLeast,
    demandLevel: m.velocity.sellingNowLevel,
    demandScope: m.velocity.scope,
    sales30: p30.velocity.scope === "product" ? p30.velocity.soldCount : 0,
    sales90: p90.velocity.scope === "product" ? p90.velocity.soldCount : 0,
    trend30: p30.velocity.trend,
    // buyer total when postage was shown on most rows, else the item price (never price + "free" postage)
    typicalPrice: price.medianTotal ?? price.median,
    typicalPriceIncludesPostage: price.medianTotal !== null,
    priceBasis: price.basis,
    priceStability: price.stability,
    competition: { level: c.level, sellers: c.sellers, listings: c.listings, topSellerShare: c.topSellerShare, scope: c.scope },
    confidence: m.confidence.level,
    confidenceScore: m.confidence.score,
    independentCaptures: m.confidence.independentCaptures,
    sameProductSales: m.confidence.sameProductSales,
    latestObservedAt: m.latestObservedAt,
    contradiction: m.contradiction,
  };
}

/** Ranking input for one period (the service ranks against the other observed products). */
export function rankInputFor(m: MarketIntelligence, category: string | null, period: Period, strongSales30 = 30): RankInput {
  const pv = m.periods[period];
  const t = thresholds(strongSales30);
  const measured = PERIODS.map((p) => m.periods[p].velocity).filter((v) => v.ratePer30 !== null && v.scope === "product" && !v.atLeast);
  const consistency = measured.length ? measured.filter((v) => DEMAND_ORDER.indexOf(levelFor(v.ratePer30!, t)) >= DEMAND_ORDER.indexOf("MODERATE")).length / measured.length : 0;
  return {
    productId: m.productId,
    category,
    ratePer30: pv.velocity.ratePer30,
    atLeast: pv.velocity.atLeast,
    scope: pv.velocity.scope === "product" || pv.velocity.scope === "search" ? pv.velocity.scope : null,
    consistency,
    competition: pv.competition.level,
    listingsPerMonthlySale: pv.competition.listingsPerMonthlySale,
    priceStability: pv.price.stability,
    evidence: m.confidence.level,
    soldCount: pv.velocity.soldCount,
  };
}
