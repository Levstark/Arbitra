import { formatMoney } from "./format";
import { matchProducts, type MatchResult, type MatchSubject } from "./matcher";
import { priceHistoryStats, type PriceHistoryStats, type PricePoint } from "./price-history";
import { calculateProfit, targetPrices, type ProfitResult, type TargetPrices } from "./profit";
import type { QueryPlan } from "./query-builder";
import { salesTrend, summarizeSales, type TrendCode } from "./sales";
import {
  computeCompetition,
  computeDataConfidence,
  decideVerdict,
  median,
  opportunityScore,
  scoreCompetition,
  scoreDemand,
  scoreProfit,
  scoreRisk,
  type CompetitionMetrics,
  type DataConfidence,
  type ScoreResult,
  type VerdictCode,
} from "./scoring";
import type { ResearchSettings } from "./settings";
import {
  sourced,
  unavailable,
  type DataSource,
  type ListingSales,
  type MarketplaceListing,
  type SalesSummary,
  type SourceProduct,
  type Sourced,
} from "./types";

/**
 * Pure analysis pipeline: given a source product, candidate marketplace
 * listings, their sales data and our price history, produce the complete
 * product-intelligence result. No I/O happens here, which keeps it testable and
 * lets the same logic serve live analysis, scans and re-scoring.
 */

export type ListingRole = "competitor" | "similar" | "excluded";

export interface AnalysedListing {
  listing: MarketplaceListing;
  match: MatchResult;
  role: ListingRole;
  excludedReason: string | null;
  sales: ListingSales | null;
  estimatedMarginPct: number | null;
}

export interface ProfitSection {
  supplierPrice: Sourced<number>;
  supplierShipping: Sourced<number>;
  targetSalePrice: Sourced<number>;
  result: ProfitResult | null;
  targets: TargetPrices | null;
}

export interface AnalysisResult {
  version: 1;
  calculatedAt: string;
  product: SourceProduct;
  queryPlan: QueryPlan;
  listings: AnalysedListing[];
  sales: SalesSummary;
  trend: { code: TrendCode | null; reason: string };
  competition: CompetitionMetrics;
  profit: ProfitSection;
  scores: {
    demand: ScoreResult;
    competition: ScoreResult;
    profit: ScoreResult;
    risk: ScoreResult & { warnings: string[] };
  };
  dataConfidence: DataConfidence;
  opportunity: number | null;
  verdict: { code: VerdictCode; reason: string };
  why: string[];
  risks: string[];
  priceHistory: PriceHistoryStats;
  matchConfidence: number | null;
  sources: DataSource[];
  isDemo: boolean;
  notes: string[];
}

export interface AnalysisInput {
  product: SourceProduct;
  queryPlan: QueryPlan;
  candidates: MarketplaceListing[];
  salesByListing: Map<string, ListingSales>;
  priceHistory: PricePoint[];
  settings: ResearchSettings;
  /** User overrides from the profit calculator. */
  overrides?: { supplierPrice?: number | null; targetSalePrice?: number | null; shippingCost?: number | null; otherCosts?: number | null };
  competitorDataFetchedAt?: string;
  now?: Date;
}

export function subjectFromProduct(p: SourceProduct): MatchSubject {
  return {
    title: p.title,
    brand: p.brand,
    model: p.model,
    mpn: p.mpn,
    gtin: p.gtin,
    color: p.specs["Colour"] ?? p.specs["Color"] ?? null,
    size: p.specs["Size"] ?? null,
    material: p.specs["Material"] ?? null,
    aspects: p.specs,
    condition: "new",
  };
}

export function subjectFromListing(l: MarketplaceListing): MatchSubject {
  return {
    title: l.title,
    brand: l.brand,
    mpn: l.mpn,
    gtin: l.gtin,
    gtins: l.gtins ?? null,
    color: l.color,
    size: l.size,
    material: l.material ?? null,
    aspects: l.aspects,
    condition: l.condition,
  };
}

export function classifyListings(
  product: SourceProduct,
  candidates: MarketplaceListing[],
  settings: ResearchSettings,
): Array<Omit<AnalysedListing, "sales" | "estimatedMarginPct">> {
  const src = subjectFromProduct(product);
  const seen = new Set<string>();
  const out: Array<Omit<AnalysedListing, "sales" | "estimatedMarginPct">> = [];
  for (const listing of candidates) {
    if (seen.has(listing.listingId)) continue;
    seen.add(listing.listingId);
    const match = matchProducts(src, subjectFromListing(listing));
    let role: ListingRole;
    let excludedReason: string | null = null;
    if (match.isAccessory) {
      role = "excluded";
      excludedReason = "Accessory or part, not the product";
    } else if (listing.condition !== "new" && listing.condition !== "unknown") {
      role = "excluded";
      excludedReason = `Condition: ${listing.condition.replace("_", " ")}`;
    } else if (match.score >= settings.competitorMatchThreshold) {
      role = "competitor";
    } else if (match.score >= settings.similarMatchThreshold) {
      role = "similar";
    } else {
      role = "excluded";
      excludedReason = "Low match confidence";
    }
    out.push({ listing, match, role, excludedReason });
  }
  return out.sort((a, b) => b.match.score - a.match.score || a.listing.price - b.listing.price);
}

function hoursSince(iso: string | undefined | null, now: Date): number | null {
  if (!iso) return null;
  return Math.max(0, (now.getTime() - new Date(iso).getTime()) / 3_600_000);
}

export function runAnalysis(input: AnalysisInput): AnalysisResult {
  const now = input.now ?? new Date();
  const { product, settings } = input;
  const currency = settings.currency;
  const notes: string[] = [];

  // 1. Matching & classification -------------------------------------------------
  const classified = classifyListings(product, input.candidates, settings);
  const competitorsRaw = classified.filter((c) => c.role === "competitor");
  const similarRaw = classified.filter((c) => c.role === "similar");

  // 2. Sales (direct competitors only) ----------------------------------------------
  const competitorSales = competitorsRaw.map(
    (c) =>
      input.salesByListing.get(c.listing.listingId) ?? {
        listingId: c.listing.listingId,
        windows: {},
        lastSoldAt: null,
        source: "unavailable" as DataSource,
        confidence: 0,
        method: "none" as const,
      },
  );
  const sales = summarizeSales(competitorSales, now);
  const trend = salesTrend(sales);
  const sales30 = sales.windows[30].value;

  // 3. Profit -------------------------------------------------------------------------
  const ov = input.overrides ?? {};
  const supplierPrice: Sourced<number> =
    ov.supplierPrice !== undefined && ov.supplierPrice !== null ? sourced(ov.supplierPrice, "user") : product.price;
  const supplierShipping: Sourced<number> = product.shipping;

  const competitorTotals = competitorsRaw.map((c) => c.listing.price + (c.listing.shipping ?? 0));
  const similarTotals = similarRaw.map((c) => c.listing.price + (c.listing.shipping ?? 0));
  let targetSalePrice: Sourced<number>;
  if (ov.targetSalePrice !== undefined && ov.targetSalePrice !== null) {
    targetSalePrice = sourced(ov.targetSalePrice, "user");
  } else if (competitorTotals.length) {
    targetSalePrice = sourced(median(competitorTotals)!, competitorsRaw[0].listing.source, { note: "Median price of closely matched competitors" });
  } else if (similarTotals.length) {
    targetSalePrice = sourced(median(similarTotals)!, "estimated", { confidence: 0.4, note: "Median price of similar (not identical) listings" });
  } else {
    targetSalePrice = unavailable("No comparable listings to price against — enter a target price");
  }

  let profitResult: ProfitResult | null = null;
  let targets: TargetPrices | null = null;
  if (supplierPrice.value !== null && supplierShipping.value !== null) {
    const base = {
      supplierPrice: supplierPrice.value,
      supplierShipping: supplierShipping.value ?? 0,
      shippingCost: ov.shippingCost ?? settings.fees.postageCostPerOrder ?? 0,
      otherCosts: ov.otherCosts ?? settings.fees.otherCostsPerOrder,
      postageCharged: 0,
      fees: settings.fees,
    };
    targets = targetPrices(base, { minProfit: settings.minProfit, minMarginPct: settings.minMarginPct });
    if (targetSalePrice.value !== null) profitResult = calculateProfit({ ...base, salePrice: targetSalePrice.value });
  }
  const breakEven = targets?.breakEven ?? null;

  // per-listing margin at that listing's price
  const listingMargin = (l: MarketplaceListing): number | null => {
    if (supplierPrice.value === null || supplierShipping.value === null || l.shipping === null) return null;
    const r = calculateProfit({
      supplierPrice: supplierPrice.value,
      supplierShipping: supplierShipping.value ?? 0,
      salePrice: l.price + (l.shipping ?? 0),
      shippingCost: ov.shippingCost ?? settings.fees.postageCostPerOrder ?? 0,
      otherCosts: ov.otherCosts ?? settings.fees.otherCostsPerOrder,
      fees: settings.fees,
    });
    return r.marginPct;
  };

  const listings: AnalysedListing[] = classified.map((c) => ({
    ...c,
    sales: input.salesByListing.get(c.listing.listingId) ?? null,
    estimatedMarginPct: c.role === "excluded" ? null : listingMargin(c.listing),
  }));

  // 4. Competition ----------------------------------------------------------------------
  const competition = computeCompetition(
    competitorsRaw.map((c) => ({
      listingId: c.listing.listingId,
      seller: c.listing.seller.username,
      price: c.listing.price,
      shipping: c.listing.shipping,
      matchScore: c.match.score,
      sellerFeedbackScore: c.listing.seller.feedbackScore,
      topRated: c.listing.seller.topRated,
    })),
    similarRaw.length,
    sales30,
    breakEven,
    settings,
  );

  // 5. Price history (our own observations) ---------------------------------------------
  const priceHistory = priceHistoryStats(input.priceHistory, now);

  // 6. Confidence ---------------------------------------------------------------------------
  const gtinMatched = competitorsRaw.some((c) => c.match.signals.some((s) => s.key === "gtin" && s.status === "match"));
  const avgMatch = competitorsRaw.length ? competitorsRaw.reduce((s, c) => s + c.match.score, 0) / competitorsRaw.length : null;
  const dataConfidence = computeDataConfidence({
    gtinMatched,
    avgDirectMatchScore: avgMatch,
    directCompetitors: competitorsRaw.length,
    sales,
    competitorDataAgeHours: hoursSince(input.competitorDataFetchedAt, now) ?? 0,
    supplierPriceSource: supplierPrice.source,
    supplierCheckedAgeHours: hoursSince(product.checkedAt, now),
    supplierPriceAvailable: supplierPrice.value !== null,
  });

  // 7. Scores --------------------------------------------------------------------------------
  const demand = scoreDemand(sales, settings);
  const competitionScore = scoreCompetition(competition, sales30);
  const profitScore = scoreProfit(profitResult, settings);
  const topSeller = competitorsRaw.length
    ? competitorsRaw.reduce((a, b) => ((a.listing.seller.feedbackScore ?? 0) > (b.listing.seller.feedbackScore ?? 0) ? a : b))
    : null;
  const variationConflicts = classified.filter((c) => c.match.variationConflict).length;
  const risk = scoreRisk({
    bestMatchScore: classified.length ? classified[0].match.score : null,
    directCompetitors: competitorsRaw.length,
    brand: product.brand,
    supplierAvailability: product.availability.value ?? "unknown",
    priceVolatilityPct: priceHistory.volatilityPct,
    recentPriceChangePct: priceHistory.change7dPct,
    dataConfidence: dataConfidence.score,
    topSellerShare: competition.topSellerShare,
    topSellerFeedback: topSeller?.listing.seller.feedbackScore ?? null,
    variationMismatchShare: classified.length ? variationConflicts / classified.length : 0,
    pricedBelowBreakEven: competition.pricedBelowBreakEven,
    pricedNearBreakEven: competition.pricedNearBreakEven,
  });

  if (product.source === "unavailable" || (product.price.value === null && !product.brand && (!product.availability.value || product.availability.value === "unknown"))) { risk.score = null; risk.factors = [{ label: "Risk", value: "UNAVAILABLE - product facts not captured", impact: "neutral" }]; }
  const opportunity = opportunityScore(
    { demand: demand.score, competition: competitionScore.score, profit: profitScore.score, risk: risk.score },
    settings.weights,
  );
  const verdict = decideVerdict({
    opportunity,
    dataConfidence: dataConfidence.score,
    directCompetitors: competitorsRaw.length,
    sales30,
    salesIsEstimated: sales.isEstimated,
    ratio: competition.salesToCompetitionRatio,
    profitAvailable: profitResult !== null,
    belowProfitMinimums: profitResult !== null && (profitResult.profit < settings.minProfit || profitResult.marginPct < settings.minMarginPct),
    settings,
  });

  // 8. Explanation ---------------------------------------------------------------------------
  const why: string[] = [];
  const risks: string[] = [];
  if (sales30 !== null) {
    const kind = sales.isEstimated ? "estimated" : "reported";
    if (sales30 >= settings.minSales) why.push(`${sales30} ${kind} sales across matched listings in 30 days`);
    else risks.push(`Only ${sales30} ${kind} sale(s) in 30 days (your minimum is ${settings.minSales})`);
  } else {
    risks.push("Sold data unavailable — demand can't be confirmed");
  }
  if (competitorsRaw.length > 0) {
    if (competition.uniqueSellers <= Math.min(5, settings.maxCompetitors)) why.push(`Only ${competition.uniqueSellers} closely matched competing seller(s)`);
    else if (competition.uniqueSellers > settings.maxCompetitors) risks.push(`${competition.uniqueSellers} closely matched sellers (your maximum is ${settings.maxCompetitors})`);
  }
  if (competition.salesToCompetitionRatio !== null) {
    if (competition.salesToCompetitionRatio >= settings.ratioThresholds.healthy) why.push(`Sales-to-competition ratio ${competition.salesToCompetitionRatio.toFixed(2)} — ${competition.ratioLabel?.toLowerCase()}`);
    else if (competition.salesToCompetitionRatio < settings.ratioThresholds.moderate) risks.push(`Sales-to-competition ratio ${competition.salesToCompetitionRatio.toFixed(2)} — ${competition.ratioLabel?.toLowerCase()}`);
  }
  if (competition.lowestPrice !== null && competition.highestPrice !== null && competition.medianPrice) {
    const spread = (competition.highestPrice - competition.lowestPrice) / competition.medianPrice;
    if (spread >= 0.15 && competitorsRaw.length >= 2) why.push(`Healthy selling-price spread (${formatMoney(competition.lowestPrice, currency)}–${formatMoney(competition.highestPrice, currency)})`);
    if (competition.priceConcentration !== null && competition.priceConcentration >= 0.6 && competitorsRaw.length >= 3) risks.push("Most competitors are clustered at the lowest price — possible price war");
  }
  if (profitResult) {
    if (profitResult.profit >= settings.minProfit) why.push(`Estimated ${formatMoney(profitResult.profit, currency)} profit per sale`);
    else risks.push(`Estimated profit ${formatMoney(profitResult.profit, currency)} is below your minimum of ${formatMoney(settings.minProfit, currency)}`);
    if (profitResult.marginPct >= settings.minMarginPct) why.push(`Healthy estimated margin (${profitResult.marginPct.toFixed(1)}%)`);
    else risks.push(`Estimated margin ${profitResult.marginPct.toFixed(1)}% is below your minimum of ${settings.minMarginPct}%`);
  } else if (supplierPrice.value === null) {
    risks.push("Supplier price unavailable — enter it to calculate profit");
  }
  if (trend.code === "RAPIDLY_INCREASING" || trend.code === "GROWING") why.push("Demand increased during the last 7 days");
  if (trend.code === "DECLINING") risks.push("Demand is declining compared with the 30-day pace");
  if (sales.daysSinceLastSale.value !== null && sales.daysSinceLastSale.value <= 3) why.push("Sales occurring recently");
  if (classified[0]?.match.score >= 90 && competitorsRaw.length) why.push("Excellent product-match confidence");
  risks.push(...risk.warnings);
  if (targetSalePrice.source === "estimated") risks.push("Target price is based on similar (not identical) listings");

  // 9. Sources & notes --------------------------------------------------------------------
  const sources = new Set<DataSource>();
  [product.source, ...input.candidates.map((c) => c.source), sales.source, supplierPrice.source].forEach((s) => {
    if (s && s !== "unavailable") sources.add(s);
  });
  notes.push(...sales.notes);
  if (!input.candidates.length) notes.push("No eBay listings were returned for the generated searches.");

  return {
    version: 1,
    calculatedAt: now.toISOString(),
    product,
    queryPlan: input.queryPlan,
    listings,
    sales,
    trend,
    competition,
    profit: { supplierPrice, supplierShipping, targetSalePrice, result: profitResult, targets },
    scores: { demand, competition: competitionScore, profit: profitScore, risk },
    dataConfidence,
    opportunity,
    verdict,
    why: [...new Set(why)],
    risks: [...new Set(risks)],
    priceHistory,
    matchConfidence: competitorsRaw.length ? competitorsRaw[0].match.score : classified[0]?.match.score ?? null,
    sources: [...sources],
    isDemo: sources.has("demo"),
    notes,
  };
}
