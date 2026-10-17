import type { ProfitResult } from "./profit";
import type { ResearchSettings } from "./settings";
import type { SalesSummary } from "./types";
import { formatMoney } from "./format";
import { isGenericBrand, normalizeBrand } from "./text";

/**
 * Opportunity scoring.
 *
 * Demand and competition are scored SEPARATELY. "Sold 3 times" is demand
 * information, not saturation; saturation only exists when competition is high
 * *relative to* demand. Every score comes with the factors that produced it so
 * the UI can explain the number instead of just showing it.
 */

export interface Factor {
  label: string;
  value: string;
  impact: "positive" | "negative" | "neutral";
  weight?: number;
}

export interface ScoreResult {
  score: number | null;
  factors: Factor[];
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const logScale = (value: number, reference: number) => clamp01(Math.log1p(Math.max(0, value)) / Math.log1p(Math.max(1, reference)));
const pct = (n: number) => `${Math.round(n * 100)}%`;

// ---------------------------------------------------------------------------
// Competition metrics
// ---------------------------------------------------------------------------

export interface CompetitorListing {
  listingId: string;
  seller: string;
  price: number;
  shipping: number | null;
  matchScore: number;
  sellerFeedbackScore: number | null;
  topRated: boolean | null;
}

export interface CompetitionMetrics {
  matchedListings: number;
  uniqueSellers: number;
  veryHighConfidenceSellers: number;
  similarListings: number;
  lowestPrice: number | null;
  highestPrice: number | null;
  medianPrice: number | null;
  averagePrice: number | null;
  freeShippingPct: number | null;
  /** Share of competitors priced within 5% of the cheapest — a price war indicator. */
  priceConcentration: number | null;
  /** Herfindahl index of listing share per seller (0–1; 1 = one seller has everything). */
  sellerConcentration: number | null;
  topSellerShare: number | null;
  pricedBelowBreakEven: number;
  pricedNearBreakEven: number;
  salesToCompetitionRatio: number | null;
  ratioLabel: string | null;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function ratioInterpretation(ratio: number | null, t: ResearchSettings["ratioThresholds"]): string | null {
  if (ratio === null) return null;
  if (ratio >= t.veryStrong) return "Very strong demand relative to competition";
  if (ratio >= t.healthy) return "Healthy demand relative to competition";
  if (ratio >= t.moderate) return "Moderate competition";
  if (ratio >= t.crowded) return "Crowded";
  return "Potentially oversaturated";
}

export function computeCompetition(
  competitors: CompetitorListing[],
  similarListings: number,
  sales30: number | null,
  breakEvenPrice: number | null,
  settings: ResearchSettings,
): CompetitionMetrics {
  const totals = competitors.map((c) => c.price + (c.shipping ?? 0));
  const sellers = new Map<string, number>();
  competitors.forEach((c) => sellers.set(c.seller.toLowerCase(), (sellers.get(c.seller.toLowerCase()) ?? 0) + 1));
  const uniqueSellers = sellers.size;
  const lowest = totals.length ? Math.min(...totals) : null;
  const withKnownShipping = competitors.filter((c) => c.shipping !== null);
  const hhi = competitors.length
    ? [...sellers.values()].reduce((s, n) => s + (n / competitors.length) ** 2, 0)
    : null;
  const ratio = sales30 === null ? null : round2(sales30 / Math.max(uniqueSellers, 1));
  return {
    matchedListings: competitors.length,
    uniqueSellers,
    veryHighConfidenceSellers: new Set(competitors.filter((c) => c.matchScore >= 90).map((c) => c.seller.toLowerCase())).size,
    similarListings,
    lowestPrice: lowest === null ? null : round2(lowest),
    highestPrice: totals.length ? round2(Math.max(...totals)) : null,
    medianPrice: totals.length ? round2(median(totals)!) : null,
    averagePrice: totals.length ? round2(totals.reduce((a, b) => a + b, 0) / totals.length) : null,
    freeShippingPct: withKnownShipping.length
      ? Math.round((withKnownShipping.filter((c) => (c.shipping ?? 0) === 0).length / withKnownShipping.length) * 100)
      : null,
    priceConcentration:
      lowest !== null && totals.length > 1 ? round2(totals.filter((p) => p <= lowest * 1.05).length / totals.length) : null,
    sellerConcentration: hhi === null ? null : round2(hhi),
    topSellerShare: competitors.length ? round2(Math.max(...sellers.values()) / competitors.length) : null,
    pricedBelowBreakEven: breakEvenPrice === null ? 0 : totals.filter((p) => p < breakEvenPrice).length,
    pricedNearBreakEven:
      breakEvenPrice === null ? 0 : totals.filter((p) => p >= breakEvenPrice && p <= breakEvenPrice * 1.05).length,
    salesToCompetitionRatio: ratio,
    ratioLabel: ratioInterpretation(ratio, settings.ratioThresholds),
  };
}

// ---------------------------------------------------------------------------
// Demand score
// ---------------------------------------------------------------------------

export function scoreDemand(sales: SalesSummary, settings: ResearchSettings): ScoreResult {
  const s30 = sales.windows[30].value;
  const s7 = sales.windows[7].value;
  if (s30 === null) {
    return { score: null, factors: [{ label: "Sold data", value: "Data unavailable", impact: "neutral" }] };
  }
  const factors: Factor[] = [];
  const v30 = logScale(s30, settings.strongSales30);
  factors.push({ label: "30-day sales", value: `${s30}${sales.isEstimated ? " (est.)" : ""}`, impact: v30 >= 0.5 ? "positive" : "negative", weight: 0.35 });

  const v7 = s7 === null ? v30 : logScale(s7, settings.strongSales7);
  factors.push({ label: "7-day sales", value: s7 === null ? "Data unavailable" : `${s7}`, impact: v7 >= 0.5 ? "positive" : "negative", weight: 0.2 });

  let accel = 0.5;
  if (s7 !== null && s30 > 0 && sales.method !== "lifetime_average") {
    const ratio = s7 / 7 / (s30 / 30);
    accel = clamp01(0.1 + 0.6 * ratio);
    factors.push({ label: "Sales acceleration", value: `${ratio.toFixed(2)}× 30-day pace`, impact: ratio >= 1 ? "positive" : "negative", weight: 0.15 });
  } else {
    factors.push({ label: "Sales acceleration", value: "Not measured yet", impact: "neutral", weight: 0.15 });
  }

  let recency: number;
  const days = sales.daysSinceLastSale.value;
  if (days !== null) {
    recency = Math.exp(-days / 10);
    factors.push({ label: "Last known sale", value: days < 1 ? "Today" : `${Math.round(days)} day(s) ago`, impact: days <= 7 ? "positive" : "negative", weight: 0.15 });
  } else {
    recency = s7 !== null && s7 > 0 ? 0.6 : sales.method === "lifetime_average" ? 0.35 : 0.3;
    factors.push({ label: "Last known sale", value: "No sale seen yet", impact: "neutral", weight: 0.15 });
  }

  // Consistency: share of disjoint periods that had sales
  const w = sales.windows;
  const buckets: Array<number | null> = [
    w[7].value,
    w[14].value !== null && w[7].value !== null ? w[14].value - w[7].value : null,
    w[30].value !== null && w[14].value !== null ? w[30].value - w[14].value : null,
    w[60].value !== null && w[30].value !== null ? w[60].value - w[30].value : null,
    w[90].value !== null && w[60].value !== null ? w[90].value - w[60].value : null,
  ];
  const known = buckets.filter((b): b is number => b !== null);
  let consistency = 0.5;
  if (sales.method === "lifetime_average") {
    factors.push({ label: "Consistency", value: "Not measured yet (average pace only)", impact: "neutral", weight: 0.15 });
  } else if (known.length >= 2) {
    consistency = known.filter((b) => b > 0.5).length / known.length;
    factors.push({ label: "Consistency", value: `Sales in ${known.filter((b) => b > 0.5).length}/${known.length} periods`, impact: consistency >= 0.6 ? "positive" : "negative", weight: 0.15 });
  } else {
    factors.push({ label: "Consistency", value: "Not enough history", impact: "neutral", weight: 0.15 });
  }

  let score = 100 * (0.35 * v30 + 0.2 * v7 + 0.15 * accel + 0.15 * recency + 0.15 * consistency);
  // Estimates can suggest demand but shouldn't produce top scores on their own.
  if (sales.isEstimated) score = Math.min(score, 75);
  return { score: Math.round(score), factors };
}

// ---------------------------------------------------------------------------
// Competition score (higher = MORE competition)
// ---------------------------------------------------------------------------

export function scoreCompetition(m: CompetitionMetrics, sales30: number | null): ScoreResult {
  if (!m.matchedListings) return { score: null, factors: [{ label: "Competition", value: "UNAVAILABLE — no matched marketplace evidence", impact: "neutral" }] };
  const factors: Factor[] = [];
  const parts: Array<{ w: number; v: number }> = [];

  const sellers = logScale(m.uniqueSellers, 25);
  parts.push({ w: 0.35, v: sellers });
  factors.push({ label: "Closely matched sellers", value: `${m.uniqueSellers}`, impact: m.uniqueSellers <= 5 ? "positive" : "negative" });

  parts.push({ w: 0.15, v: logScale(m.matchedListings, 40) });
  factors.push({ label: "Matched active listings", value: `${m.matchedListings}`, impact: m.matchedListings <= 8 ? "positive" : "negative" });

  parts.push({ w: 0.1, v: logScale(m.similarListings, 100) });
  factors.push({ label: "Similar (non-identical) listings", value: `${m.similarListings}`, impact: m.similarListings <= 15 ? "neutral" : "negative" });

  if (m.priceConcentration !== null && m.matchedListings > 1) {
    parts.push({ w: 0.15, v: m.priceConcentration });
    factors.push({ label: "Price clustering near the lowest price", value: pct(m.priceConcentration), impact: m.priceConcentration > 0.5 ? "negative" : "positive" });
  }
  if (m.sellerConcentration !== null && m.matchedListings > 1) {
    parts.push({ w: 0.05, v: m.sellerConcentration });
    factors.push({ label: "Seller concentration (HHI)", value: m.sellerConcentration.toFixed(2), impact: m.sellerConcentration > 0.5 ? "negative" : "neutral" });
  }
  if (m.salesToCompetitionRatio !== null && sales30 !== null) {
    const pressure = 1 - clamp01(m.salesToCompetitionRatio / 3);
    parts.push({ w: 0.2, v: pressure });
    factors.push({ label: "Sales-to-competition ratio", value: m.salesToCompetitionRatio.toFixed(2), impact: m.salesToCompetitionRatio >= 1.5 ? "positive" : "negative" });
  }
  const total = parts.reduce((s, p) => s + p.w, 0);
  const score = total ? (100 * parts.reduce((s, p) => s + p.w * p.v, 0)) / total : 0;
  return { score: Math.round(score), factors };
}

// ---------------------------------------------------------------------------
// Profit score
// ---------------------------------------------------------------------------

export function scoreProfit(p: ProfitResult | null, settings: ResearchSettings): ScoreResult {
  if (!p) return { score: null, factors: [{ label: "Profit", value: "Supplier or selling price unavailable", impact: "neutral" }] };
  const factors: Factor[] = [];
  const minMargin = Math.max(1, settings.minMarginPct);
  const minProfit = Math.max(0.5, settings.minProfit);
  const marginScore = p.marginPct <= 0 ? 0 : clamp01(p.marginPct / (2 * minMargin));
  const profitScore = p.profit <= 0 ? 0 : clamp01(p.profit / (minProfit * 3));
  const roiScore = p.roiPct <= 0 ? 0 : clamp01(p.roiPct / 100);
  factors.push({ label: "Estimated profit / sale", value: formatMoney(p.profit, settings.currency), impact: p.profit >= minProfit ? "positive" : "negative" });
  factors.push({ label: "Estimated margin", value: `${p.marginPct.toFixed(1)}%`, impact: p.marginPct >= minMargin ? "positive" : "negative" });
  factors.push({ label: "ROI", value: `${p.roiPct.toFixed(0)}%`, impact: p.roiPct >= 30 ? "positive" : "neutral" });
  let score = 100 * (0.4 * marginScore + 0.4 * profitScore + 0.2 * roiScore);
  if (p.profit < minProfit || p.marginPct < minMargin) {
    score = Math.min(score, 40);
    factors.push({ label: "Below your minimums", value: `min ${formatMoney(minProfit, settings.currency)} / ${minMargin}%`, impact: "negative" });
  }
  return { score: Math.round(score), factors };
}

// ---------------------------------------------------------------------------
// Risk score (higher = riskier)
// ---------------------------------------------------------------------------

/** Brands widely reported to enforce IP strictly on marketplaces (heuristic, not legal advice). */
const IP_SENSITIVE_BRANDS = [
  "apple", "samsung", "sony", "nike", "adidas", "disney", "marvel", "lego", "dyson", "bose", "beats", "gucci",
  "louis vuitton", "chanel", "rolex", "pokemon", "nintendo", "playstation", "xbox", "microsoft", "canon",
  "nikon", "gopro", "fitbit", "garmin", "philips", "oral-b", "braun", "ghd", "nespresso", "stanley", "yeti",
  "the north face", "ugg", "ray-ban", "oakley", "michael kors", "pandora", "swarovski", "barbie", "mattel",
  "hasbro", "peppa pig", "paw patrol", "harry potter", "star wars", "otterbox", "anker", "jbl", "logitech",
];

export interface RiskInput {
  bestMatchScore: number | null;
  directCompetitors: number;
  brand: string | null;
  supplierAvailability: "in_stock" | "limited" | "out_of_stock" | "unknown";
  priceVolatilityPct: number | null; // coefficient of variation of our observed source prices
  recentPriceChangePct: number | null; // change vs ~7 days ago
  dataConfidence: number; // 0–100
  topSellerShare: number | null;
  topSellerFeedback: number | null;
  variationMismatchShare: number; // share of candidate listings that were variation conflicts
  pricedBelowBreakEven: number;
  pricedNearBreakEven: number;
}

export function scoreRisk(r: RiskInput): ScoreResult & { warnings: string[] } {
  const factors: Factor[] = [];
  const warnings: string[] = [];
  let points = 0;
  const add = (n: number, label: string, value: string, warning?: string) => {
    points += n;
    factors.push({ label, value, impact: "negative" });
    if (warning) warnings.push(warning);
  };

  if (r.bestMatchScore === null || r.directCompetitors === 0) {
    add(15, "Product match", "No high-confidence match", "No closely matched eBay listing — the market for this exact item is unproven");
  } else if (r.bestMatchScore < 75) {
    add(20, "Product match", `${r.bestMatchScore}%`, "Best product match is below high confidence — verify listings are the same item");
  } else if (r.bestMatchScore < 90) {
    add(6, "Product match", `${r.bestMatchScore}%`);
  }

  if (r.priceVolatilityPct !== null && r.priceVolatilityPct > 10) {
    add(15, "Source price volatility", `${r.priceVolatilityPct.toFixed(0)}%`, "Source price has been unstable across our observations");
  } else if (r.priceVolatilityPct !== null && r.priceVolatilityPct > 5) {
    add(8, "Source price volatility", `${r.priceVolatilityPct.toFixed(0)}%`);
  }
  if (r.recentPriceChangePct !== null && Math.abs(r.recentPriceChangePct) >= 5) {
    add(
      8,
      "Recent source price change",
      `${r.recentPriceChangePct > 0 ? "+" : ""}${r.recentPriceChangePct.toFixed(0)}%`,
      `Source price changed ${Math.abs(r.recentPriceChangePct).toFixed(0)}% recently`,
    );
  }

  const brand = normalizeBrand(r.brand);
  if (brand && IP_SENSITIVE_BRANDS.some((b) => brand === b || brand.startsWith(`${b} `))) {
    add(20, "Brand / IP", r.brand ?? brand, `${r.brand} is a brand known for strict IP enforcement — verify you are allowed to sell it before listing`);
  } else if (brand && !isGenericBrand(r.brand)) {
    add(6, "Brand / IP", "Branded item", "Branded item — verify marketplace/IP restrictions");
  }

  if (r.supplierAvailability === "out_of_stock") add(25, "Supplier stock", "Out of stock", "Supplier shows the item as unavailable");
  else if (r.supplierAvailability === "limited") add(10, "Supplier stock", "Limited", "Supplier stock is limited");
  else if (r.supplierAvailability === "unknown") add(5, "Supplier stock", "Not shown", "Verify stock before making any selling decision");

  if (r.dataConfidence < 75) {
    const n = Math.round((75 - r.dataConfidence) * 0.3);
    add(n, "Data confidence", `${r.dataConfidence}%`, r.dataConfidence < 50 ? "Low data confidence — treat scores as indicative only" : undefined);
  }

  if (r.topSellerShare !== null && r.topSellerShare >= 0.5 && r.directCompetitors >= 3) {
    const strong = (r.topSellerFeedback ?? 0) >= 10_000;
    add(strong ? 12 : 6, "Dominant seller", `${Math.round(r.topSellerShare * 100)}% of listings`, strong ? "A very large seller dominates these listings" : undefined);
  }

  if (r.variationMismatchShare >= 0.4) {
    add(6, "Mixed variations", `${Math.round(r.variationMismatchShare * 100)}% of results`, "Many search results are different variations (size/pack/colour) — double-check the exact variant");
  }

  if (r.pricedBelowBreakEven > 0) {
    add(Math.min(15, r.pricedBelowBreakEven * 5), "Aggressive pricing", `${r.pricedBelowBreakEven} below your break-even`, `${r.pricedBelowBreakEven} competitor(s) are priced below your break-even price`);
  } else if (r.pricedNearBreakEven > 0) {
    add(Math.min(8, r.pricedNearBreakEven * 3), "Tight pricing", `${r.pricedNearBreakEven} within 5% of break-even`, `${r.pricedNearBreakEven} competitor(s) are within 5% of your break-even price`);
  }

  return { score: Math.min(100, Math.round(points)), factors, warnings };
}

// ---------------------------------------------------------------------------
// Data confidence
// ---------------------------------------------------------------------------

export interface ConfidenceInput {
  gtinMatched: boolean;
  avgDirectMatchScore: number | null;
  directCompetitors: number;
  sales: SalesSummary;
  competitorDataAgeHours: number;
  supplierPriceSource: string;
  supplierCheckedAgeHours: number | null;
  supplierPriceAvailable: boolean;
}

export interface DataConfidence {
  score: number;
  level: "HIGH" | "MEDIUM" | "LOW";
  reasons: Array<{ ok: boolean; text: string }>;
}

export function computeDataConfidence(c: ConfidenceInput): DataConfidence {
  const reasons: DataConfidence["reasons"] = [];
  // match quality (35)
  let match = 0.2;
  if (c.gtinMatched) {
    match = 1;
    reasons.push({ ok: true, text: "Exact GTIN/EAN match found" });
  } else if (c.avgDirectMatchScore !== null && c.directCompetitors > 0) {
    match = clamp01(c.avgDirectMatchScore / 100);
    reasons.push({ ok: match >= 0.85, text: `No GTIN match — matched on brand/model/title (avg ${Math.round(c.avgDirectMatchScore)}%)` });
  } else {
    reasons.push({ ok: false, text: "No closely matched listings found" });
  }

  // sales evidence (35)
  let sales = 0;
  if (c.sales.listingsWithData === 0) {
    reasons.push({ ok: false, text: "No sold data available from the connected providers" });
  } else {
    const sufficiency = clamp01(c.sales.listingsWithData / Math.max(1, Math.min(3, c.directCompetitors || 1)));
    sales = c.sales.confidence * sufficiency;
    if (c.sales.isEstimated) reasons.push({ ok: false, text: "Sales figures are estimates (lifetime average), not observed sales" });
    else if (sales >= 0.7) reasons.push({ ok: true, text: "Sufficient sales observations" });
    else reasons.push({ ok: false, text: "Limited sales history" });
  }

  // competitor freshness (15)
  const comp = c.competitorDataAgeHours <= 24 ? 1 : c.competitorDataAgeHours <= 72 ? 0.6 : 0.3;
  reasons.push({ ok: comp === 1, text: comp === 1 ? "Current competitor data" : `Competitor data is ${Math.round(c.competitorDataAgeHours)}h old` });

  // supplier freshness (15)
  let supplier = 0;
  if (!c.supplierPriceAvailable) {
    reasons.push({ ok: false, text: "Supplier price unavailable" });
  } else if (c.supplierPriceSource === "user") {
    supplier = 0.9;
    reasons.push({ ok: true, text: "Supplier price entered by you" });
  } else if (c.supplierCheckedAgeHours !== null) {
    supplier = c.supplierCheckedAgeHours <= 24 ? 1 : c.supplierCheckedAgeHours <= 72 ? 0.6 : 0.3;
    reasons.push({ ok: supplier === 1, text: supplier === 1 ? "Supplier price checked today" : "Supplier data older than 24 hours" });
  }

  const score = Math.round(100 * (0.35 * match + 0.35 * sales + 0.15 * comp + 0.15 * supplier));
  return { score, level: score >= 75 ? "HIGH" : score >= 50 ? "MEDIUM" : "LOW", reasons };
}

// ---------------------------------------------------------------------------
// Opportunity & verdict
// ---------------------------------------------------------------------------

export type VerdictCode =
  | "EXCELLENT"
  | "STRONG"
  | "PROMISING"
  | "COMPETITIVE"
  | "AVOID"
  | "OVERSATURATED"
  | "LOW_DEMAND"
  | "INSUFFICIENT_DATA";

export const VERDICTS: Record<VerdictCode, { label: string; emoji: string; tone: "excellent" | "good" | "ok" | "warn" | "bad" | "muted" }> = {
  EXCELLENT: { label: "Excellent opportunity", emoji: "🔥", tone: "excellent" },
  STRONG: { label: "Strong opportunity", emoji: "🟢", tone: "good" },
  PROMISING: { label: "Promising — research further", emoji: "🟡", tone: "ok" },
  COMPETITIVE: { label: "Competitive", emoji: "🟠", tone: "warn" },
  AVOID: { label: "Avoid / low opportunity", emoji: "🔴", tone: "bad" },
  OVERSATURATED: { label: "Oversaturated", emoji: "🔴", tone: "bad" },
  LOW_DEMAND: { label: "Low demand", emoji: "❄", tone: "bad" },
  INSUFFICIENT_DATA: { label: "Insufficient data", emoji: "⚪", tone: "muted" },
};

export function opportunityScore(
  scores: { demand: number | null; competition: number | null; profit: number | null; risk: number | null },
  weights: ResearchSettings["weights"],
): number | null {
  if (scores.demand === null || scores.competition === null || scores.profit === null || scores.risk === null) return null;
  const total = weights.demand + weights.competition + weights.profit + weights.risk;
  if (total <= 0) return null;
  const v =
    (scores.demand * weights.demand +
      (100 - scores.competition) * weights.competition +
      scores.profit * weights.profit +
      (100 - scores.risk) * weights.risk) /
    total;
  return Math.round(v);
}

export function labelForScore(score: number): VerdictCode {
  if (score >= 85) return "EXCELLENT";
  if (score >= 70) return "STRONG";
  if (score >= 55) return "PROMISING";
  if (score >= 40) return "COMPETITIVE";
  return "AVOID";
}

export function decideVerdict(input: {
  opportunity: number | null;
  dataConfidence: number;
  directCompetitors: number;
  sales30: number | null;
  salesIsEstimated: boolean;
  ratio: number | null;
  profitAvailable: boolean;
  /** Profit or margin below the user's minimums. */
  belowProfitMinimums?: boolean;
  settings: ResearchSettings;
}): { code: VerdictCode; reason: string } {
  const s = input.settings;
  if (input.sales30 === null) {
    return { code: "INSUFFICIENT_DATA", reason: "No sold data is available, so demand can't be measured. Competition and profit are still shown." };
  }
  if (input.directCompetitors === 0 && input.sales30 === 0) {
    return { code: "INSUFFICIENT_DATA", reason: "No closely matched eBay listings were found, so there is no demand evidence for this exact item." };
  }
  if (!input.profitAvailable) {
    return { code: "INSUFFICIENT_DATA", reason: "Supplier price is unavailable, so profit can't be calculated. Enter it manually to complete the analysis." };
  }
  if (input.dataConfidence < s.minDataConfidence) {
    return { code: "INSUFFICIENT_DATA", reason: `Data confidence (${input.dataConfidence}%) is below your minimum of ${s.minDataConfidence}%.` };
  }
  if (input.sales30 <= s.lowDemandMaxSales30 && !input.salesIsEstimated) {
    return { code: "LOW_DEMAND", reason: `Only ${input.sales30} matched sale(s) in the last 30 days.` };
  }
  if (input.ratio !== null && input.ratio < s.ratioThresholds.crowded && input.directCompetitors >= s.oversaturatedMinCompetitors) {
    return {
      code: "OVERSATURATED",
      reason: `${input.directCompetitors} closely matched sellers share ${input.sales30} sales — a ratio of ${input.ratio.toFixed(2)}.`,
    };
  }
  if (input.opportunity === null) return { code: "INSUFFICIENT_DATA", reason: "Not enough data to score this product." };
  const code = labelForScore(input.opportunity);
  if (input.belowProfitMinimums && (code === "EXCELLENT" || code === "STRONG" || code === "PROMISING")) {
    return {
      code: "COMPETITIVE",
      reason: `Opportunity score ${input.opportunity}/100, but estimated profit or margin is below your minimums, so it is capped at Competitive.`,
    };
  }
  return { code, reason: `Opportunity score ${input.opportunity}/100.` };
}
