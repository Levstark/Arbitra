import type { AnalysisResult } from "@/lib/domain/analysis";
import { calculateProfit, type ProfitResult } from "@/lib/domain/profit";
import { scoreProfit, type Factor } from "@/lib/domain/scoring";
import type { ResearchSettings } from "@/lib/domain/settings";
import { SOLD_HISTORY_SOURCES, type DataSource } from "@/lib/domain/types";
import { classifyOpportunity, type Classification } from "./classification";
import {
  capConfidence,
  clamp,
  computeConfidence,
  confidenceLevelForScore,
  daysBetween,
  HISTORICAL_SALES_UNAVAILABLE,
  insufficient,
  logScale,
  providerReliability,
  round1,
  SCOPE_CAP_LOW,
  SCOPE_CAP_MEDIUM,
  type Confidence,
  type ExplainedScore,
  type Reason,
} from "./core";
import { factsFromAnalysis, marketContextFromAnalysis } from "./context";
import {
  ageDays,
  badgeForSource,
  hasImportedEvidence,
  isStale,
  ownSalesDemand,
  researchDemand,
  researchSold30,
  type EvidenceBadge,
  type ImportedEvidence,
} from "./evidence";
import { competitorListingQuality } from "./listing-studio";
import type { ProductObservation, SalesEvidence } from "./observations";
import { productRisksFromAnalysis, type ProductRiskFinding } from "./product-risk";
import { seasonalRelevance, type SeasonalRelevance } from "./seasonal";

/**
 * Opportunity Intelligence Engine (section 1).
 *
 * Builds six explainable scores — DEMAND, COMPETITION, PROFITABILITY, RISK, MOMENTUM and
 * DATA CONFIDENCE — from a stored analysis and Arbitra's own observation history, then
 * blends them into one OPPORTUNITY SCORE (0–100) whose every point is attributable.
 *
 * Demand is only ever scored from sold data a source actually reported (or our own
 * observed counters / labelled estimates). Without it, demand is null and the result says
 * HISTORICAL SALES DATA UNAVAILABLE; the opportunity score is then capped.
 */

export interface OpportunityInput {
  result: AnalysisResult;
  /** Previous observations of this product, oldest → newest, excluding the current one. */
  history: ProductObservation[];
  now: Date;
  settings: ResearchSettings;
  seasonal?: SeasonalRelevance | null;
  competitorListingQuality?: { score: number | null; reasons: Reason[]; summary: string } | null;
  /**
   * Imported evidence (Seller Hub, Product Research, supplier captures, Google Trends) for this
   * product. Only combined with NON-demo analyses — demo data and real imports never mix.
   */
  evidence?: ImportedEvidence | null;
}

export interface OpportunityIntelligence {
  opportunity: ExplainedScore;
  scores: {
    demand: ExplainedScore;
    competition: ExplainedScore;
    profitability: ExplainedScore;
    risk: ExplainedScore;
    momentum: ExplainedScore;
    dataConfidence: ExplainedScore;
  };
  classification: Classification;
  salesEvidence: SalesEvidence;
  historicalSalesUnavailable: boolean;
  productRisks: ProductRiskFinding[];
  seasonal: SeasonalRelevance | null;
  headline: string;
  confidence: Confidence;
  isDemo: boolean;
  computedAt: string;
  /** Provenance badges behind this result (always shown — never hidden). */
  evidenceBadges: EvidenceBadge[];
  /** Whether imported evidence was combined into the scores, and why not when it wasn't. */
  importedEvidence: { present: boolean; applied: boolean; note: string | null };
  /** Profit computed from imported supplier / Product Research values (when the analysis had none or a newer capture exists). */
  evidenceProfit: { profit: number; marginPct: number; roiPct: number; salePrice: number; supplierPrice: number; salePriceSource?: "analysis" | "market" | "research" | "listings"; excludesPostage?: boolean } | null;
}

/** Caps applied to the blended score (documented in the reasons when they bite). */
export const OPPORTUNITY_CAPS = { noDemand: 60, lowConfidence: 70, estimatedDemand: 65, researchDemand: 80 } as const;

const factorReasons = (factors: Factor[], source?: DataSource): Reason[] =>
  factors.map((f) => ({ label: f.label, detail: f.value, impact: f.impact, ...(f.weight !== undefined ? { weight: f.weight } : {}), ...(source ? { source } : {}) }));

const hoursSince = (iso: string | null | undefined, now: Date) => (iso ? Math.max(0, (now.getTime() - new Date(iso).getTime()) / 3_600_000) : null);

export function salesEvidenceOf(result: AnalysisResult): SalesEvidence {
  const s = result.sales;
  if (s.listingsWithData === 0 || s.windows[30].value === null) return "none";
  if (s.source === "observed") return "observed";
  if (s.source === "estimated" || s.isEstimated) return "estimated";
  if (SOLD_HISTORY_SOURCES.includes(s.source) || s.source === "demo") return "real"; // demo is flagged separately via isDemo
  return "estimated";
}

function competitorsOf(result: AnalysisResult) {
  return result.listings.filter((l) => l.role === "competitor");
}

function listingSource(result: AnalysisResult): DataSource {
  return result.listings[0]?.listing.source ?? "unavailable";
}

// ---------------------------------------------------------------------------
// Dimension scores
// ---------------------------------------------------------------------------

function demandScore(result: AnalysisResult, evidence: SalesEvidence, now: Date, observations: number): ExplainedScore {
  const comps = competitorsOf(result);
  if (evidence === "none") {
    const supply: Reason[] = [
      {
        label: "Sold data",
        detail: "No connected source reports sold quantities for the matched listings",
        impact: "neutral",
      },
    ];
    if (comps.length) {
      supply.push({
        label: "Market presence (supply, not demand)",
        detail: `${comps.length} closely matched active listing${comps.length === 1 ? "" : "s"} from ${result.competition.uniqueSellers} seller${result.competition.uniqueSellers === 1 ? "" : "s"} — this shows supply, it doesn't measure sales`,
        impact: "neutral",
      });
    }
    return {
      key: "demand",
      label: "Demand",
      score: null,
      direction: "higher-better",
      summary: HISTORICAL_SALES_UNAVAILABLE,
      reasons: supply,
      confidence: insufficient("No sold data from any connected source"),
    };
  }
  let score = result.scores.demand.score;
  const reasons = factorReasons(result.scores.demand.factors, result.sales.source);
  if (score !== null && evidence === "estimated" && score > OPPORTUNITY_CAPS.estimatedDemand) {
    score = OPPORTUNITY_CAPS.estimatedDemand;
    reasons.push({ label: "Estimate cap", detail: `Estimated sales can't score above ${OPPORTUNITY_CAPS.estimatedDemand}`, impact: "neutral" });
  }
  const kind = evidence === "real" ? (result.isDemo ? "demo sold data" : "reported sold data") : evidence === "observed" ? "Arbitra's own observed sold counters" : "an ESTIMATE (lifetime sold ÷ listing age)";
  const avgMatch = comps.length ? comps.reduce((t, c) => t + c.match.score, 0) / comps.length : null;
  const confidence = computeConfidence({
    freshnessHours: hoursSince(result.calculatedAt, now),
    supportingPoints: result.sales.listingsWithData,
    pointsForFullSupport: 3,
    matchQuality: avgMatch,
    observations,
    providerReliability: providerReliability(result.sales.source),
  });
  const s30 = result.sales.windows[30].value;
  return {
    key: "demand",
    label: "Demand",
    score: score === null ? null : Math.round(score),
    direction: "higher-better",
    summary: s30 === null ? "Sold data incomplete" : `${s30} sales in 30 days across matched listings, from ${kind}`,
    reasons,
    confidence,
  };
}

function sellerStrength(result: AnalysisResult): { score: number | null; detail: string } {
  const comps = competitorsOf(result);
  const known = comps.filter((c) => c.listing.seller.feedbackScore !== null);
  if (!known.length) return { score: null, detail: "Competitor feedback unknown" };
  const per = known.map((c) => 0.7 * logScale(c.listing.seller.feedbackScore ?? 0, 50_000) + 0.3 * (c.listing.seller.topRated ? 1 : 0));
  const score = Math.round((100 * per.reduce((a, b) => a + b, 0)) / per.length);
  const topRated = known.filter((c) => c.listing.seller.topRated).length;
  const maxFb = Math.max(...known.map((c) => c.listing.seller.feedbackScore ?? 0));
  return { score, detail: `${topRated}/${known.length} competitors are Top Rated; largest has ${maxFb.toLocaleString("en-GB")} feedback` };
}

function competitionScore(result: AnalysisResult, now: Date, listingQuality: OpportunityInput["competitorListingQuality"]): ExplainedScore {
  const base = result.scores.competition.score;
  const m = result.competition;
  const reasons = factorReasons(result.scores.competition.factors, listingSource(result));
  const parts: Array<{ w: number; v: number }> = [];
  if (base !== null) parts.push({ w: 0.75, v: base });
  const strength = sellerStrength(result);
  if (strength.score !== null) {
    parts.push({ w: 0.15, v: strength.score });
    reasons.push({ label: "Competitor seller strength", detail: `${strength.score}/100 — ${strength.detail}`, impact: strength.score >= 60 ? "negative" : "positive", weight: 0.15 });
  }
  if (listingQuality && listingQuality.score !== null) {
    parts.push({ w: 0.1, v: listingQuality.score });
    reasons.push({ label: "Competitor listing quality", detail: `${listingQuality.score}/100 — ${listingQuality.summary}`, impact: listingQuality.score >= 70 ? "negative" : "positive", weight: 0.1 });
  }
  if (m.lowestPrice !== null && m.highestPrice !== null && m.medianPrice && m.matchedListings >= 2) {
    const spread = (m.highestPrice - m.lowestPrice) / m.medianPrice;
    reasons.push({ label: "Price dispersion", detail: `${Math.round(spread * 100)}% spread between lowest and highest competitor price`, impact: spread >= 0.15 ? "positive" : "negative" });
  }
  const total = parts.reduce((t, p) => t + p.w, 0);
  const score = total ? Math.round(parts.reduce((t, p) => t + p.w * p.v, 0) / total) : null;
  const comps = competitorsOf(result);
  const avgMatch = comps.length ? comps.reduce((t, c) => t + c.match.score, 0) / comps.length : null;
  const confidence = computeConfidence({
    freshnessHours: hoursSince(result.calculatedAt, now),
    supportingPoints: m.matchedListings + Math.min(m.similarListings, 5),
    pointsForFullSupport: 6,
    minimumPoints: 0,
    matchQuality: avgMatch,
    providerReliability: providerReliability(listingSource(result)),
  });
  const summary =
    m.matchedListings === 0
      ? "No closely matched competitors found — the market for this exact item is unproven"
      : `${m.uniqueSellers} closely matched seller${m.uniqueSellers === 1 ? "" : "s"} across ${m.matchedListings} listing${m.matchedListings === 1 ? "" : "s"}${m.ratioLabel ? ` — ${m.ratioLabel.toLowerCase()}` : ""}`;
  return { key: "competition", label: "Competition", score, direction: "lower-better", summary, reasons, confidence: m.matchedListings === 0 && result.listings.length === 0 ? insufficient("No marketplace listings returned") : confidence };
}

function profitabilityScore(result: AnalysisResult, now: Date): ExplainedScore {
  const p = result.profit.result;
  const cur = result.product.currency;
  const fmt = (n: number) => `${cur === "GBP" ? "£" : `${cur} `}${n.toFixed(2)}`;
  if (!p || result.scores.profit.score === null) {
    return {
      key: "profitability",
      label: "Profitability",
      score: null,
      direction: "higher-better",
      summary: result.profit.supplierPrice.value === null ? "Supplier price unavailable — enter it to calculate profit" : "No comparable selling price — enter a target price",
      reasons: factorReasons(result.scores.profit.factors),
      confidence: insufficient("Profit can't be calculated without both a supplier price and a selling price"),
    };
  }
  let score = result.scores.profit.score;
  const reasons = factorReasons(result.scores.profit.factors);
  if (result.profit.supplierPrice.value !== null) reasons.unshift({ label: "Supplier cost", detail: fmt(result.profit.supplierPrice.value), impact: "neutral", source: result.profit.supplierPrice.source });
  if (result.profit.targetSalePrice.value !== null)
    reasons.unshift({ label: "Marketplace price", detail: `${fmt(result.profit.targetSalePrice.value)} (${result.profit.targetSalePrice.note ?? "target price"})`, impact: "neutral", source: result.profit.targetSalePrice.source });
  const below = result.competition.pricedBelowBreakEven;
  if (below > 0) {
    const penalty = Math.min(15, below * 5);
    score = Math.max(0, score - penalty);
    reasons.push({ label: "Competitors below your break-even", detail: `${below} listing${below === 1 ? "" : "s"} priced under ${result.profit.targets?.breakEven === null || !result.profit.targets ? "break-even" : fmt(result.profit.targets.breakEven)} (−${penalty})`, impact: "negative" });
  }
  const stable = result.priceHistory;
  if (stable.observations >= 3 && stable.volatilityPct !== null) {
    reasons.push({ label: "Supplier-price stability", detail: `${stable.volatilityPct.toFixed(1)}% variation over ${stable.observations} observations`, impact: stable.volatilityPct <= 5 ? "positive" : "negative" });
  } else {
    reasons.push({ label: "Supplier-price stability", detail: `Needs 3+ observations (have ${stable.observations})`, impact: "neutral" });
  }
  const confidence = computeConfidence({
    freshnessHours: hoursSince(result.product.checkedAt, now),
    supportingPoints: (result.profit.supplierPrice.value !== null ? 1 : 0) + (result.profit.targetSalePrice.value !== null ? 1 : 0) + Math.min(3, result.competition.matchedListings),
    pointsForFullSupport: 4,
    providerReliability: Math.min(providerReliability(result.profit.supplierPrice.source), providerReliability(result.profit.targetSalePrice.source)),
  });
  return {
    key: "profitability",
    label: "Profitability",
    score: Math.round(score),
    direction: "higher-better",
    summary: `Estimated ${fmt(p.profit)} net profit per sale (${Math.round(p.marginPct)}% margin, ${Math.round(p.roiPct)}% ROI)`,
    reasons,
    confidence,
  };
}

function riskScore(result: AnalysisResult, now: Date, risks: ProductRiskFinding[], seasonal: SeasonalRelevance | null): ExplainedScore {
  let score = result.scores.risk.score ?? 0;
  const reasons = factorReasons(result.scores.risk.factors);
  const triggers = new Set<string>();
  let added = 0;
  for (const f of risks) {
    if (triggers.has(f.trigger)) continue;
    triggers.add(f.trigger);
    const pts = f.severity === 3 ? 20 : f.severity === 2 ? 10 : 4;
    added += pts;
    reasons.push({ label: f.title, detail: `${f.detail} (+${pts})`, impact: "negative" });
  }
  score += Math.min(35, added);
  const best = seasonal?.best ?? null;
  if (best && best.relevance >= 40 && (best.phase === "closing" || best.phase === "closed")) {
    score += 8;
    reasons.push({ label: "Seasonal late entry", detail: `${best.name} selling window ${best.phase === "closed" ? "has closed" : `ends in ${best.daysRemaining} days`} (+8)`, impact: "negative" });
  }
  score = clamp(Math.round(score), 0, 100);
  if (!reasons.length) reasons.push({ label: "No specific risks detected", detail: "Match, supplier stock, pricing and product checks raised nothing", impact: "positive" });
  return {
    key: "risk",
    label: "Risk",
    score,
    direction: "lower-better",
    summary: score >= 60 ? "High risk — several warning signs" : score >= 35 ? "Moderate risk — check the flagged items" : "Low risk on the evidence available",
    reasons,
    confidence: computeConfidence({
      freshnessHours: hoursSince(result.calculatedAt, now),
      supportingPoints: 1 + Math.min(4, result.listings.length),
      providerReliability: providerReliability(listingSource(result)),
    }),
  };
}

function momentumScore(result: AnalysisResult, history: ProductObservation[], now: Date): ExplainedScore {
  const comparable = history.filter((h) => h.isDemo === result.isDemo);
  if (!comparable.length) {
    return {
      key: "momentum",
      label: "Momentum",
      score: null,
      direction: "higher-better",
      summary: "Needs at least two observations — history starts from Arbitra's first recorded observation",
      reasons: [{ label: "Observations", detail: `${comparable.length + 1} recorded so far (including this one)`, impact: "neutral" }],
      confidence: insufficient("Only one observation recorded"),
    };
  }
  // compare with the earliest observation in the last 30 days (or the latest older one)
  const recent = comparable.filter((h) => daysBetween(h.observedAt, now) <= 30);
  const base = recent[0] ?? comparable[comparable.length - 1];
  const reasons: Reason[] = [];
  let delta = 0;
  let parts = 0;
  const comp = result.competition;
  const span = round1(Math.max(0, daysBetween(base.observedAt, result.calculatedAt)));
  if (base.uniqueSellers !== null && comp.matchedListings > 0) {
    const d = comp.uniqueSellers - base.uniqueSellers;
    const pts = clamp(-d * 6, -20, 20);
    delta += pts;
    parts++;
    reasons.push({ label: "Competing sellers", detail: `${base.uniqueSellers} → ${comp.uniqueSellers} over ${span} days`, impact: d < 0 ? "positive" : d > 0 ? "negative" : "neutral" });
  }
  if (base.marketMedianPrice !== null && comp.medianPrice !== null && base.marketMedianPrice > 0) {
    const pct = ((comp.medianPrice - base.marketMedianPrice) / base.marketMedianPrice) * 100;
    const pts = clamp(pct * 1.5, -15, 15);
    delta += pts;
    parts++;
    reasons.push({ label: "Market median price", detail: `${base.marketMedianPrice.toFixed(2)} → ${comp.medianPrice.toFixed(2)} (${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%)`, impact: pct > 1 ? "positive" : pct < -1 ? "negative" : "neutral" });
  }
  const margin = result.profit.result?.marginPct ?? null;
  if (base.marginPct !== null && margin !== null) {
    const d = margin - base.marginPct;
    const pts = clamp(d * 2, -20, 20);
    delta += pts;
    parts++;
    reasons.push({ label: "Estimated margin", detail: `${base.marginPct.toFixed(1)}% → ${margin.toFixed(1)}% (${d >= 0 ? "+" : ""}${d.toFixed(1)} pts)`, impact: d > 0.5 ? "positive" : d < -0.5 ? "negative" : "neutral" });
  }
  if (base.demandScore !== null && result.scores.demand.score !== null && base.salesEvidence !== "none") {
    const d = result.scores.demand.score - base.demandScore;
    const pts = clamp(d * 0.5, -15, 15);
    delta += pts;
    parts++;
    reasons.push({ label: "Demand score", detail: `${base.demandScore} → ${result.scores.demand.score}`, impact: d > 2 ? "positive" : d < -2 ? "negative" : "neutral" });
  }
  if (!parts) {
    return {
      key: "momentum",
      label: "Momentum",
      score: null,
      direction: "higher-better",
      summary: "Earlier observations don't contain comparable values yet",
      reasons,
      confidence: insufficient("No comparable values between observations"),
    };
  }
  const score = clamp(Math.round(50 + delta), 0, 100);
  return {
    key: "momentum",
    label: "Momentum",
    score,
    direction: "higher-better",
    summary: score >= 60 ? `Improving since ${base.observedAt.slice(0, 10)}` : score <= 40 ? `Weakening since ${base.observedAt.slice(0, 10)}` : `Broadly stable since ${base.observedAt.slice(0, 10)}`,
    reasons,
    confidence: computeConfidence({
      freshnessHours: hoursSince(result.calculatedAt, now),
      supportingPoints: parts,
      pointsForFullSupport: 3,
      observations: comparable.length + 1,
      providerReliability: providerReliability(listingSource(result)),
    }),
  };
}

// ---------------------------------------------------------------------------
// Imported evidence (Real Data Ingestion) — applied to NON-demo analyses only
// ---------------------------------------------------------------------------

const money = (n: number, cur: string) => `${cur === "GBP" ? "£" : `${cur} `}${n.toFixed(2)}`;

/** Demand from eBay sold results matched to THIS product (EXACT/STRONG identity), from the market engine. */
export function marketDemand(m: NonNullable<ImportedEvidence["market"]>, strongSales30: number, now: Date): { score: number; reasons: Reason[]; confidence: Confidence } | null {
  if (m.demandScope !== "product" || m.sellingNowPer30 === null) return null;
  const score = Math.round(100 * logScale(m.sellingNowPer30, 2 * strongSales30));
  const reasons: Reason[] = [
    { label: "eBay sold results matched to this product (DIRECTLY OBSERVED)", detail: `${m.sellingNowAtLeast ? "At least " : "≈ "}${m.sellingNowPer30} sold per 30 days (recent days weighted more) from ${m.sameProductSales} matched sale${m.sameProductSales === 1 ? "" : "s"} you captured on ${m.independentCaptures} day${m.independentCaptures === 1 ? "" : "s"}`, impact: m.sellingNowPer30 >= strongSales30 / 3 ? "positive" : "negative", weight: 1, source: "browser_observed" },
    { label: "Scope", detail: "Only sold results Arbitra matched to this exact product (EXACT or STRONG) count — similar items never do. Your captures are a sample of eBay, not all of it.", impact: "neutral", source: "browser_observed" },
  ];
  if (m.contradiction) reasons.push({ label: "Evidence disagrees", detail: m.contradiction, impact: "negative" });
  const age = m.latestObservedAt ? ageDays(m.latestObservedAt, now) : null;
  const level = confidenceLevelForScore(m.confidenceScore);
  return { score, reasons, confidence: { level, score: m.confidenceScore, reasons: [`Market evidence ${m.confidence.replace(/_/g, " ").toLowerCase()} (${m.independentCaptures} capture day${m.independentCaptures === 1 ? "" : "s"}, ${m.sameProductSales} matched sales${age !== null ? `, latest ${Math.round(age)} day${Math.round(age) === 1 ? "" : "s"} ago` : ""})`] } };
}

function demandWithEvidence(base: ExplainedScore, baseEvidence: SalesEvidence, ev: ImportedEvidence, settings: ResearchSettings, now: Date): { demand: ExplainedScore; evidence: SalesEvidence } {
  const research = ev.research ? researchDemand(ev.research, settings.strongSales30, now) : null;
  const own = ev.ownSales ? ownSalesDemand(ev.ownSales, settings.strongSales30) : null;
  const market = ev.market ? marketDemand(ev.market, settings.strongSales30, now) : null;
  if (market && baseEvidence !== "real") {
    const ownScore = own?.score ?? null;
    const resScore = research?.score ?? null;
    // own sales (your listing) and matched market sales are both product-level; research only corroborates
    const score = ownScore !== null ? Math.round(0.5 * ownScore + 0.5 * market.score) : resScore !== null ? Math.round(0.8 * market.score + 0.2 * resScore) : market.score;
    const summary = [`${ev.market!.sellingNowAtLeast ? "at least " : "≈ "}${ev.market!.sellingNowPer30} sold per 30 days (matched eBay sold results)`, ...(ownScore !== null && ev.ownSales ? [`${ev.ownSales.units30} sold by you in 30 days (VERIFIED OWN SALES)`] : [])].join(" · ");
    const reasons = [...market.reasons, ...(own?.reasons ?? []), ...(research?.reasons ?? []).map((r) => ({ ...r, label: `Also: ${r.label}` }))];
    return { demand: { key: "demand", label: "Demand", score, direction: "higher-better", summary: summary.charAt(0).toUpperCase() + summary.slice(1), reasons, confidence: market.confidence }, evidence: ownScore !== null ? "own_sales" : "observed" };
  }
  const indicatorReasons: Reason[] = (ev.indicators ?? []).slice(0, 3).map((i) => ({ label: "Visible page indicator (not sales data)", detail: `“${i.text}” on ${i.sourceDomain}, ${i.observedAt.slice(0, 10)} — shown for context, never converted into sales`, impact: "neutral" as const, source: "browser_observed" as const }));
  const importedReasons = [...(own?.reasons ?? []), ...(research?.reasons ?? []), ...indicatorReasons];
  if (!importedReasons.length) return { demand: base, evidence: baseEvidence };

  // Reported marketplace sold data stays primary; imported values corroborate it and raise confidence.
  if (baseEvidence === "real") {
    const boost = research?.score !== null && research?.score !== undefined ? 8 : 0;
    const confidence = boost && base.confidence.level !== "INSUFFICIENT_DATA" ? { ...base.confidence, score: Math.min(100, base.confidence.score + boost), level: confidenceLevelForScore(Math.min(100, base.confidence.score + boost)), reasons: [...base.confidence.reasons, "Corroborated by eBay Product Research"] } : base.confidence;
    return { demand: { ...base, reasons: [...base.reasons, ...importedReasons], confidence }, evidence: "real" };
  }

  const ownScore = own?.score ?? null;
  const resScore = research?.score ?? null;
  if (ownScore === null && resScore === null) {
    return { demand: { ...base, reasons: [...base.reasons, ...importedReasons] }, evidence: baseEvidence };
  }
  let score: number;
  let evidence: SalesEvidence;
  const summaryParts: string[] = [];
  if (ownScore !== null && ev.ownSales) summaryParts.push(`${ev.ownSales.units30} sold by you in 30 days (VERIFIED OWN SALES)`);
  if (resScore !== null && ev.research) {
    const sold30 = researchSold30(ev.research);
    summaryParts.push(sold30 !== null ? `≈ ${sold30} sold per 30 days for “${ev.research.query}” (eBay Product Research)` : `${ev.research.sellThroughPct}% sell-through for “${ev.research.query}” (eBay Product Research)`);
  }
  if (ownScore !== null && resScore !== null) {
    score = Math.round(0.6 * ownScore + 0.4 * resScore);
    evidence = "own_sales";
  } else if (ownScore !== null) {
    score = ownScore;
    evidence = "own_sales";
  } else {
    score = resScore as number;
    evidence = "research";
  }
  const ages: number[] = [];
  if (ownScore !== null && ev.ownSales) ages.push(ageDays(ev.ownSales.lastSaleAt, now) * 24);
  if (resScore !== null && ev.research) ages.push(ageDays(ev.research.observedAt, now) * 24);
  const researchStale = ev.research ? isStale("research", ev.research.observedAt, now) : false;
  const confidence =
    ownScore === null && research
      ? research.confidence
      : computeConfidence({
          freshnessHours: ages.length ? Math.min(...ages) : null,
          supportingPoints: (ownScore !== null ? 2 : 0) + (resScore !== null ? 2 : 0),
          pointsForFullSupport: 3,
          providerReliability: Math.max(ownScore !== null ? providerReliability("seller_hub") : 0, resScore !== null ? providerReliability("ebay_product_research") * (researchStale ? 0.7 : 1) : 0),
        });
  const reasons = [...importedReasons];
  if (base.score === null) reasons.push({ label: "Marketplace sold data", detail: "No connected marketplace source reports sold quantities — demand comes from your imported data", impact: "neutral" });
  else reasons.push(...base.reasons.map((r) => ({ ...r, label: `Also: ${r.label}` })));
  return { demand: { key: "demand", label: "Demand", score, direction: "higher-better", summary: summaryParts.join(" · "), reasons, confidence }, evidence };
}

const COMPETITION_SCORE: Record<string, number> = { LOW: 25, MODERATE: 45, HIGH: 65, VERY_HIGH: 85 };

function competitionWithEvidence(baseIn: ExplainedScore, result: AnalysisResult, ev: ImportedEvidence, now: Date): ExplainedScore {
  let base = baseIn;
  const mc = ev.market?.competition;
  if (mc && mc.scope === "product" && mc.level && result.competition.matchedListings === 0) {
    const share = mc.topSellerShare !== null ? ` · top seller ${Math.round(mc.topSellerShare * 100)}% of listings` : "";
    return {
      key: "competition",
      label: "Competition",
      score: COMPETITION_SCORE[mc.level],
      direction: "lower-better",
      summary: `${mc.level.replace("_", " ")} — ${mc.sellers} seller${mc.sellers === 1 ? "" : "s"}, ${mc.listings} matching listing${mc.listings === 1 ? "" : "s"} you captured${share}`,
      reasons: [{ label: "eBay listings matched to this product (DIRECTLY OBSERVED)", detail: `${mc.sellers} sellers across ${mc.listings} listings on the search pages you captured${share} — a sample of eBay, not all of it`, impact: mc.level === "LOW" || mc.level === "MODERATE" ? "positive" : "negative", source: "browser_observed" }],
      confidence: capConfidence(computeConfidence({ freshnessHours: ev.market?.latestObservedAt ? ageDays(ev.market.latestObservedAt, now) * 24 : null, supportingPoints: Math.min(6, mc.listings ?? 0), pointsForFullSupport: 6, providerReliability: providerReliability("browser_observed") }), SCOPE_CAP_MEDIUM, "Capped at MEDIUM: listings come from the pages you captured"),
    };
  }
  const r = ev.research;
  const lst = ev.listings ?? null;
  const listingReason: Reason | null = lst
    ? { label: "Listings you viewed (DIRECTLY OBSERVED)", detail: `${lst.count} listing${lst.count === 1 ? "" : "s"}${lst.sellers === null ? " (seller names not shown)" : ` from ${lst.sellers} visible seller${lst.sellers === 1 ? "" : "s"}`} captured in your browser${lst.medianTotalPrice !== null ? `, median ${money(lst.medianTotalPrice, lst.currency)} incl. postage` : ""} — a sample, not the whole market`, impact: "neutral", source: "browser_observed" }
    : null;
  if (listingReason) base = { ...base, reasons: [...base.reasons, listingReason] };
  if (!r || r.sellerCount === null) {
    if (result.listings.length === 0) {
      return { ...base, score: null, summary: lst ? `${lst.count} listing${lst.count === 1 ? "" : "s"} viewed — too small a sample to score competition; import eBay Product Research for the search` : "No competition data — import eBay Product Research for this search to measure sellers", confidence: insufficient("No marketplace listings and no Product Research seller count") };
    }
    return base;
  }
  const src = "ebay_product_research" as const;
  const sellersReason: Reason = { label: "Sellers for the search (eBay Product Research)", detail: `${r.sellerCount} sellers for “${r.query}”${r.sellThroughPct !== null ? ` · ${r.sellThroughPct}% sell-through` : ""} — query-level, may include similar items`, impact: r.sellerCount <= 15 ? "positive" : r.sellerCount >= 60 ? "negative" : "neutral", source: src };
  if (result.competition.matchedListings > 0) return { ...base, reasons: [...base.reasons, sellersReason] };
  const parts: Array<{ w: number; v: number }> = [{ w: 0.7, v: logScale(r.sellerCount, 250) }];
  const reasons: Reason[] = [{ ...sellersReason, weight: 0.7 }];
  if (r.sellThroughPct !== null) {
    parts.push({ w: 0.3, v: 1 - Math.min(1, Math.max(0, r.sellThroughPct / 100)) });
    reasons.push({ label: "Unsold supply (eBay Product Research)", detail: `${round1(100 - r.sellThroughPct)}% of listings didn't sell in the period`, impact: r.sellThroughPct >= 50 ? "positive" : "negative", weight: 0.3, source: src });
  }
  const total = parts.reduce((t, p) => t + p.w, 0);
  const score = Math.round((100 * parts.reduce((t, p) => t + p.w * p.v, 0)) / total);
  const stale = isStale("research", r.observedAt, now);
  return {
    key: "competition",
    label: "Competition",
    score,
    direction: "lower-better",
    summary: `${r.sellerCount} sellers for “${r.query}” (eBay Product Research, user supplied)${stale ? " — stale capture" : ""}`,
    reasons,
    confidence: capConfidence(computeConfidence({ freshnessHours: ageDays(r.observedAt, now) * 24, supportingPoints: parts.length, pointsForFullSupport: 3, providerReliability: providerReliability(src) * (stale ? 0.7 : 1) }), SCOPE_CAP_MEDIUM, "Capped at MEDIUM: seller count is for a search, not this exact item"),
  };
}

type EvidenceProfit = NonNullable<OpportunityIntelligence["evidenceProfit"]>;

function profitFromEvidence(result: AnalysisResult, ev: ImportedEvidence, settings: ResearchSettings): { profit: EvidenceProfit; full: ProfitResult; reasons: Reason[]; supplierNewer: boolean } | null {
  const sup = ev.supplier;
  const res = ev.research;
  const supplierNewer = Boolean(sup && sup.price !== null && (!result.product.checkedAt || sup.observedAt > result.product.checkedAt) && sup.price !== result.profit.supplierPrice.value);
  const needSupplier = result.profit.supplierPrice.value === null || supplierNewer;
  const supplierPrice = needSupplier && sup?.price !== null && sup?.price !== undefined ? sup.price : result.profit.supplierPrice.value;
  const supplierShipping = needSupplier && sup ? sup.postage : result.product.shipping.value;
  const mkt = ev.market ?? null;
  // only product-level matched SOLD evidence prices a sale; an asking price never stands in for one
  const marketSold = mkt && mkt.priceBasis === "sold" && mkt.demandScope === "product" && mkt.typicalPrice !== null ? mkt.typicalPrice : null;
  const userTarget = result.profit.targetSalePrice.source === "user" ? result.profit.targetSalePrice.value : null;
  // priority: matched sold evidence → Product Research sold price → your own target → unavailable
  const salePriceSource: "analysis" | "market" | "research" | null = marketSold !== null ? "market" : res && res.avgSoldPrice !== null ? "research" : userTarget !== null ? "analysis" : null;
  // Product Research average shipping is added only when it was supplied (unknown is not free, it's left out)
  const salePrice = salePriceSource === "market" ? marketSold : salePriceSource === "research" && res && res.avgSoldPrice !== null ? Math.round((res.avgSoldPrice + (res.avgShipping ?? 0)) * 100) / 100 : salePriceSource === "analysis" ? userTarget : null;
  if (supplierPrice === null || salePrice === null || supplierShipping === null) return null;
  if (!needSupplier && salePriceSource === "analysis") return null; // the analysis already has both and nothing newer was captured
  const excludesPostage = settings.fees.postageCostPerOrder === null || settings.fees.postageCostPerOrder === undefined;
  const p = calculateProfit({ supplierPrice, supplierShipping, salePrice, postageCharged: 0, shippingCost: settings.fees.postageCostPerOrder ?? 0, otherCosts: settings.fees.otherCostsPerOrder, fees: settings.fees });
  const cur = result.product.currency ?? settings.currency;
  const reasons: Reason[] = [];
  if (needSupplier && sup) reasons.push({ label: "Supplier cost (captured)", detail: `${money(supplierPrice, cur)}${sup.postage ? ` + ${money(sup.postage, cur)} postage` : ""} from ${sup.supplier}, ${sup.observedAt.slice(0, 10)}`, impact: "neutral", source: "supplier_observation" });
  else reasons.push({ label: "Supplier cost", detail: money(supplierPrice, cur), impact: "neutral", source: result.profit.supplierPrice.source });
  if (salePriceSource === "market") reasons.push({ label: "Selling price (matched eBay sold results)", detail: `${money(salePrice, cur)} — median price buyers paid${mkt?.typicalPriceIncludesPostage === false ? " (item price; postage wasn't shown on most sales)" : " (incl. postage)"} for sales matched to this product`, impact: "neutral", source: "browser_observed" });
  else if (salePriceSource === "research" && res) reasons.push({ label: "Selling price (eBay Product Research)", detail: `${money(salePrice, cur)} — average sold price${res.avgShipping ? " incl. average shipping" : ""} for “${res.query}”`, impact: "neutral", source: "ebay_product_research" });
  else reasons.push({ label: "Marketplace price", detail: `${money(salePrice, cur)} (${result.profit.targetSalePrice.note ?? "target price"})`, impact: "neutral", source: result.profit.targetSalePrice.source });
  if (excludesPostage) reasons.push({ label: "Your postage cost not set", detail: "Profit is shown BEFORE your postage — set your postage cost per order in Settings to include it", impact: "negative", source: "user" });
  return { profit: { profit: p.profit, marginPct: p.marginPct, roiPct: p.roiPct, salePrice, supplierPrice, salePriceSource: salePriceSource ?? "analysis", excludesPostage }, full: p, reasons, supplierNewer };
}

function profitabilityWithEvidence(base: ExplainedScore, result: AnalysisResult, ev: ImportedEvidence, settings: ResearchSettings, now: Date): { profitability: ExplainedScore; evidenceProfit: EvidenceProfit | null } {
  const computed = profitFromEvidence(result, ev, settings);
  if (!computed) return { profitability: base, evidenceProfit: null };
  // same scoring rules as the analysis
  const scored = scoreProfit(computed.full, settings);
  const cur = result.product.currency ?? settings.currency;
  const sources = [computed.supplierNewer || result.profit.supplierPrice.value === null ? ev.supplier?.observedAt : result.product.checkedAt, result.profit.targetSalePrice.value === null ? (computed.profit.salePriceSource === "market" ? ev.market?.latestObservedAt ?? undefined : ev.research?.observedAt ?? ev.listings?.latestObservedAt) : result.calculatedAt].filter((x): x is string => Boolean(x));
  const oldest = sources.length ? Math.max(...sources.map((x) => ageDays(x, now))) : null;
  const rel = Math.min(
    computed.supplierNewer || result.profit.supplierPrice.value === null ? providerReliability("supplier_observation") : providerReliability(result.profit.supplierPrice.source),
    result.profit.targetSalePrice.value === null ? providerReliability(ev.research?.avgSoldPrice !== null && ev.research ? "ebay_product_research" : "browser_observed") : providerReliability(result.profit.targetSalePrice.source),
  );
  const reasons = [...computed.reasons, ...factorReasons(scored.factors)];
  if (computed.supplierNewer) reasons.push({ label: "Newer supplier capture", detail: `Recalculated with the supplier price captured ${ev.supplier?.observedAt.slice(0, 10)} (the analysis used ${result.profit.supplierPrice.value === null ? "no price" : money(result.profit.supplierPrice.value, cur)})`, impact: "neutral", source: "supplier_observation" });
  return {
    profitability: {
      key: "profitability",
      label: "Profitability",
      score: scored.score,
      direction: "higher-better",
      summary: `Estimated ${money(computed.profit.profit, cur)} net profit per sale${computed.profit.excludesPostage ? " before your postage" : ""} (${Math.round(computed.profit.marginPct)}% margin, ${Math.round(computed.profit.roiPct)}% ROI) from ${computed.profit.salePriceSource === "market" ? "matched eBay sold prices" : computed.profit.salePriceSource === "research" ? "Product Research sold prices" : "your target price"}`,
      reasons,
      confidence: capConfidence(computeConfidence({ freshnessHours: oldest === null ? null : oldest * 24, supportingPoints: 2, pointsForFullSupport: 3, providerReliability: rel }), SCOPE_CAP_MEDIUM, "Capped at MEDIUM: an estimate from imported prices and your fee settings"),
    },
    evidenceProfit: computed.profit,
  };
}

function riskWithEvidence(base: ExplainedScore, result: AnalysisResult, ev: ImportedEvidence, now: Date): ExplainedScore {
  let score = base.score ?? 0;
  const reasons = base.reasons.filter((r) => r.label !== "No specific risks detected");
  const sup = ev.supplier;
  let added = 0;
  if (sup) {
    const alreadyOut = result.product.availability.value === "out_of_stock";
    if (sup.stockStatus === "out_of_stock" && !alreadyOut) {
      added += 25;
      reasons.push({ label: "Supplier out of stock", detail: `${sup.supplier} showed the item out of stock on ${sup.observedAt.slice(0, 10)} (+25)`, impact: "negative", source: "supplier_observation" });
    } else if (sup.stockStatus === "low_stock") {
      added += 8;
      reasons.push({ label: "Supplier stock low", detail: `${sup.supplier} showed low stock on ${sup.observedAt.slice(0, 10)} (+8)`, impact: "negative", source: "supplier_observation" });
    }
    if (sup.deliveryDaysMax !== null && sup.deliveryDaysMax > 7) {
      added += 6;
      reasons.push({ label: "Slow supplier delivery", detail: `Up to ${sup.deliveryDaysMax} days — eBay buyers expect fast dispatch (+6)`, impact: "negative", source: "supplier_observation" });
    }
    if (isStale("supplier", sup.observedAt, now)) {
      added += 4;
      reasons.push({ label: "Stale supplier capture", detail: `Captured ${Math.round(ageDays(sup.observedAt, now))} days ago — price and stock may have changed (+4)`, impact: "negative", source: "supplier_observation" });
    }
  }
  const rv = ev.reviews ?? null;
  if (rv) {
    if (rv.averageRating !== null && rv.averageRating < 3.8) {
      const pts = rv.averageRating < 3.3 ? 15 : 8;
      added += pts;
      reasons.push({ label: "Weak reviews (DIRECTLY OBSERVED)", detail: `${rv.averageRating.toFixed(1)}★ on ${rv.sourceDomain} — buyers are often disappointed (+${pts})`, impact: "negative", source: "browser_observed" });
    } else if (rv.averageRating !== null) {
      reasons.push({ label: "Reviews (DIRECTLY OBSERVED)", detail: `${rv.averageRating.toFixed(1)}★${rv.reviewCount !== null ? ` from ${rv.reviewCount.toLocaleString("en-GB")} reviews` : ""} on ${rv.sourceDomain}`, impact: "positive", source: "browser_observed" });
    }
    if (rv.reviewCount !== null && rv.reviewCount < 20) {
      added += 4;
      reasons.push({ label: "Few reviews", detail: `Only ${rv.reviewCount} review${rv.reviewCount === 1 ? "" : "s"} — quality is unproven (+4)`, impact: "negative", source: "browser_observed" });
    }
    if (rv.recurringProblems.length) {
      added += 6;
      reasons.push({ label: `Recurring product problems (${rv.themesOrigin === "inferred" ? "INFERRED from the reviews you captured" : "from your captured reviews"})`, detail: `${rv.recurringProblems.slice(0, 3).join("; ")} (+6)`, impact: "negative", source: "browser_observed" });
    }
  }
  if (ev.market?.priceStability === "VOLATILE") {
    added += 6;
    reasons.push({ label: "Volatile selling prices", detail: "Matched sold prices vary by more than 25% — the margin could swing (+6)", impact: "negative", source: "browser_observed" });
  }
  if (ev.research && isStale("research", ev.research.observedAt, now)) {
    added += 4;
    reasons.push({ label: "Stale Product Research", detail: `Captured ${Math.round(ageDays(ev.research.observedAt, now))} days ago (+4)`, impact: "negative", source: "ebay_product_research" });
  }
  if (!added) return reasons.some((r) => r.source === "browser_observed") ? { ...base, reasons } : base;
  score = clamp(Math.round(score + added), 0, 100);
  return { ...base, score, reasons, summary: score >= 60 ? "High risk — several warning signs" : score >= 35 ? "Moderate risk — check the flagged items" : "Low risk on the evidence available" };
}

function momentumWithEvidence(base: ExplainedScore, history: ProductObservation[], ev: ImportedEvidence, now: Date): ExplainedScore {
  const reasons: Reason[] = [];
  let delta = 0;
  let parts = 0;
  const t = ev.trend;
  if (t && t.direction !== "insufficient") {
    const pts = t.changePct !== null ? clamp(t.changePct * 0.4, -25, 25) : t.direction === "rising" ? 15 : t.direction === "falling" ? -15 : 0;
    delta += pts;
    parts++;
    reasons.push({ label: "Search interest (Google Trends)", detail: `${t.direction === "rising" ? "Rising" : t.direction === "falling" ? "Falling" : "Flat"}${t.changePct !== null ? ` (${t.changePct >= 0 ? "+" : ""}${round1(t.changePct)}%)` : ""} for “${t.keyword}”${t.geo ? ` in ${t.geo}` : ""} — a signal, never sales`, impact: t.direction === "rising" ? "positive" : t.direction === "falling" ? "negative" : "neutral", source: "google_trends" });
  }
  const r = ev.research;
  if (r?.trend) {
    const pts = r.trend === "up" ? 10 : r.trend === "down" ? -10 : 0;
    delta += pts;
    parts++;
    reasons.push({ label: "Sales trend (eBay Product Research)", detail: r.trend === "up" ? "Rising" : r.trend === "down" ? "Falling" : "Stable", impact: r.trend === "up" ? "positive" : r.trend === "down" ? "negative" : "neutral", source: "ebay_product_research" });
  }
  const mt = ev.market?.trend30 ?? null;
  if (mt) {
    const pts = mt === "RISING_FAST" ? 20 : mt === "RISING" ? 10 : mt === "STABLE" ? 0 : mt === "DECLINING" ? -10 : -20;
    delta += pts;
    parts++;
    reasons.push({ label: "Sales trend (matched eBay sold results)", detail: `${mt.replace("_", " ").toLowerCase()} — last 30 days vs the 30 days before`, impact: pts > 0 ? "positive" : pts < 0 ? "negative" : "neutral", source: "browser_observed" });
  }
  const prevResearch = [...history].reverse().find((h) => h.sellThroughPct !== null && h.sellThroughPct !== undefined);
  if (r && r.sellThroughPct !== null && prevResearch && prevResearch.sellThroughPct !== null && prevResearch.sellThroughPct !== undefined && prevResearch.observedAt < r.observedAt) {
    const d = r.sellThroughPct - prevResearch.sellThroughPct;
    delta += clamp(d * 0.8, -15, 15);
    parts++;
    reasons.push({ label: "Sell-through change (eBay Product Research)", detail: `${prevResearch.sellThroughPct}% → ${r.sellThroughPct}% since ${prevResearch.observedAt.slice(0, 10)}`, impact: d > 2 ? "positive" : d < -2 ? "negative" : "neutral", source: "ebay_product_research" });
  }
  if (!parts) return base;
  if (base.score !== null) {
    const score = clamp(Math.round(base.score + delta * 0.5), 0, 100);
    return { ...base, score, reasons: [...base.reasons, ...reasons] };
  }
  const score = clamp(Math.round(50 + delta), 0, 100);
  const freshest = [t?.observedAt, r?.observedAt].filter((x): x is string => Boolean(x)).map((x) => ageDays(x, now));
  return {
    key: "momentum",
    label: "Momentum",
    score,
    direction: "higher-better",
    summary: `${score >= 60 ? "Improving" : score <= 40 ? "Weakening" : "Broadly stable"} on imported signals (search interest is not sales)`,
    reasons,
    confidence: computeConfidence({ freshnessHours: freshest.length ? Math.min(...freshest) * 24 : null, supportingPoints: parts, pointsForFullSupport: 3, providerReliability: t && t.direction !== "insufficient" && !r?.trend ? providerReliability("google_trends") : providerReliability("ebay_product_research") }),
  };
}

/** Provenance badges for a result — every source that contributed, never hidden. */
export function evidenceBadgesFor(result: AnalysisResult, ev: ImportedEvidence | null, evidence: SalesEvidence): EvidenceBadge[] {
  const out: EvidenceBadge[] = [];
  const add = (b: EvidenceBadge) => {
    if (!out.includes(b)) out.push(b);
  };
  if (result.isDemo) add("DEMO_DATA");
  else if (result.listings.length) add(badgeForSource(result.listings[0].listing.source));
  if (ev) {
    if (ev.ownSales) add("VERIFIED_OWN_SALES");
    if (ev.research) add("EBAY_PRODUCT_RESEARCH");
    if (ev.supplier) add("SUPPLIER_OBSERVATION");
    if (ev.trend) add("GOOGLE_TRENDS");
    if (ev.reviews || ev.listings || ev.indicators?.length || ev.supplier?.viaCompanion || ev.market) add("DIRECTLY_OBSERVED");
  }
  if (result.product.source === "supplier_observation" || result.profit.supplierPrice.source === "supplier_observation") add("SUPPLIER_OBSERVATION");
  if (result.profit.supplierPrice.source === "user" || result.profit.targetSalePrice.source === "user") add("USER_SUPPLIED");
  if (evidence === "estimated" || result.profit.targetSalePrice.source === "estimated") add("INFERRED");
  return out;
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

export function computeOpportunityIntelligence(input: OpportunityInput): OpportunityIntelligence {
  const { result, now, settings } = input;
  const history = [...input.history].sort((a, b) => a.observedAt.localeCompare(b.observedAt));
  const seasonal = input.seasonal ?? null;
  const baseEvidence = salesEvidenceOf(result);
  const observations = history.filter((h) => h.isDemo === result.isDemo).length + 1;
  const productRisks = productRisksFromAnalysis(result);
  const evPresent = hasImportedEvidence(input.evidence);
  // Imported (real) evidence is never blended with demo data.
  const ev = evPresent && !result.isDemo ? (input.evidence as ImportedEvidence) : null;

  let demand = demandScore(result, baseEvidence, now, observations);
  let evidence = baseEvidence;
  let competition = competitionScore(result, now, input.competitorListingQuality ?? null);
  let profitability = profitabilityScore(result, now);
  let risk = riskScore(result, now, productRisks, seasonal);
  let momentum = momentumScore(result, history, now);
  let evidenceProfit: EvidenceProfit | null = null;
  if (ev) {
    ({ demand, evidence } = demandWithEvidence(demand, baseEvidence, ev, settings, now));
    competition = competitionWithEvidence(competition, result, ev, now);
    ({ profitability, evidenceProfit } = profitabilityWithEvidence(profitability, result, ev, settings, now));
    risk = riskWithEvidence(risk, result, ev, now);
    momentum = momentumWithEvidence(momentum, history, ev, now);
  }

  if (result.scores.risk.score === null || result.product.source === "unavailable") risk = { ...risk, score: null, summary: "UNAVAILABLE - capture product facts before assessing product risk", reasons: [] };
  // conflicting signals lower confidence
  const conflicts =
    (demand.score !== null && demand.score >= 65 && competition.score !== null && competition.score >= 65 ? 1 : 0) +
    (profitability.score !== null && profitability.score >= 65 && result.competition.pricedBelowBreakEven > 0 ? 1 : 0) +
    (momentum.score !== null && momentum.score <= 35 && demand.score !== null && demand.score >= 65 ? 1 : 0);
  const comps = competitorsOf(result);
  let reliability = Math.min(providerReliability(listingSource(result)), result.profit.supplierPrice.value === null ? 1 : providerReliability(result.profit.supplierPrice.source));
  let evidencePoints = 0;
  let freshnessHours = hoursSince(result.calculatedAt, now);
  if (ev) {
    // Verified imported values are supporting evidence: confidence rises when they are present.
    const rels: number[] = [];
    const ages: number[] = [];
    if (ev.ownSales && ev.ownSales.units30 !== null) {
      evidencePoints += 2;
      rels.push(providerReliability("seller_hub"));
      ages.push(ageDays(ev.ownSales.lastSaleAt, now) * 24);
    }
    if (ev.research) {
      const stale = isStale("research", ev.research.observedAt, now);
      const values = [ev.research.totalSold, ev.research.sellThroughPct, ev.research.sellerCount, ev.research.avgSoldPrice, ev.research.trend].filter((v) => v !== null).length;
      evidencePoints += values >= 4 ? 3 : values >= 2 ? 2 : 1;
      rels.push(providerReliability("ebay_product_research") * (stale ? 0.7 : 1));
      ages.push(ageDays(ev.research.observedAt, now) * 24);
    }
    if (ev.supplier) {
      evidencePoints += 1;
      ages.push(ageDays(ev.supplier.observedAt, now) * 24);
    }
    if (ev.trend && ev.trend.direction !== "insufficient") {
      evidencePoints += 1;
      rels.push(providerReliability("google_trends"));
    }
    if (ev.reviews && (ev.reviews.averageRating !== null || ev.reviews.reviewCount !== null)) {
      evidencePoints += 1;
      rels.push(providerReliability("browser_observed"));
      ages.push(ageDays(ev.reviews.observedAt, now) * 24);
    }
    if (ev.market && ev.market.sameProductSales > 0) {
      evidencePoints += ev.market.confidence === "STRONG" ? 3 : ev.market.confidence === "MODERATE" ? 2 : 1;
      rels.push(providerReliability("browser_observed"));
      if (ev.market.latestObservedAt) ages.push(ageDays(ev.market.latestObservedAt, now) * 24);
    }
    if (ev.listings && ev.listings.count > 0) {
      evidencePoints += 1;
      rels.push(providerReliability("browser_observed"));
      ages.push(ageDays(ev.listings.latestObservedAt, now) * 24);
    }
    if (!result.listings.length && rels.length) {
      const supplierRel = ev.supplier && (result.profit.supplierPrice.value === null || evidenceProfit) ? providerReliability("supplier_observation") : result.profit.supplierPrice.value === null ? 1 : providerReliability(result.profit.supplierPrice.source);
      reliability = Math.min(Math.max(...rels), supplierRel);
      if (ages.length) freshnessHours = Math.min(...ages);
    }
  }
  const overall = computeConfidence({
    freshnessHours,
    supportingPoints: comps.length + result.sales.listingsWithData + evidencePoints,
    pointsForFullSupport: 6,
    minimumPoints: result.listings.length ? 1 : 2,
    matchQuality: result.matchConfidence,
    observations,
    providerReliability: reliability,
    conflictingSignals: conflicts,
  });
  if (ev && evidencePoints) overall.reasons.push(`${evidencePoints} supporting point${evidencePoints === 1 ? "" : "s"} from your imported data`);
  if (evidence === "none" && overall.level !== "INSUFFICIENT_DATA") {
    // The most important dimension is missing, so the overall picture can't be better than MEDIUM.
    if (overall.score > 65) {
      overall.score = 65;
      overall.level = confidenceLevelForScore(65);
      overall.reasons.push("Capped at MEDIUM: historical sales data unavailable");
    } else {
      overall.reasons.push("Historical sales data unavailable");
    }
  }
  // Evidence scope: query-level research or no listing matched to this exact item can't be
  // HIGH / VERY HIGH confidence, whatever the freshness; estimates can't be better than LOW.
  const scoped =
    evidence === "estimated"
      ? capConfidence(overall, SCOPE_CAP_LOW, "Capped at LOW: demand is an estimate, not reported sales")
      : evidence === "research"
        ? capConfidence(overall, SCOPE_CAP_MEDIUM, "Capped at MEDIUM: demand is query-level Product Research (may include similar items)")
        : evidence !== "own_sales" && comps.length === 0 && !(evidence === "observed" && ev?.market?.confidence === "STRONG")
          ? capConfidence(overall, SCOPE_CAP_MEDIUM, evidence === "observed" ? "Capped at MEDIUM: matched eBay market evidence isn't strong yet (capture again on another day)" : "Capped at MEDIUM: no marketplace listing matched to this exact item")
          : overall;
  overall.score = scoped.score;
  overall.level = scoped.level;
  overall.reasons = scoped.reasons;
  const dataConfidence: ExplainedScore = {
    key: "dataConfidence",
    label: "Data confidence",
    score: overall.score,
    direction: "higher-better",
    summary: `${overall.level.replace("_", " ")} — ${overall.reasons.slice(0, 2).join("; ")}`,
    reasons: [
      ...result.dataConfidence.reasons.map((r) => ({ label: r.ok ? "Supports" : "Limits", detail: r.text, impact: (r.ok ? "positive" : "negative") as Reason["impact"] })),
      ...overall.reasons.map((r) => ({ label: "Confidence", detail: r, impact: "neutral" as const })),
      ...(result.isDemo ? [{ label: "Demo data", detail: "Built from generated sample data — never real marketplace data", impact: "negative" as const }] : []),
    ],
    confidence: overall,
  };

  // blend
  const w = settings.weights;
  const dims: Array<{ key: string; label: string; weight: number; value: number | null }> = [
    { key: "demand", label: "Demand", weight: w.demand, value: demand.score },
    { key: "competition", label: "Low competition", weight: w.competition, value: competition.score === null ? null : 100 - competition.score },
    { key: "profitability", label: "Profitability", weight: w.profit, value: profitability.score },
    { key: "risk", label: "Low risk", weight: w.risk, value: risk.score === null ? null : 100 - risk.score },
    { key: "momentum", label: "Momentum", weight: 5, value: momentum.score },
    { key: "seasonal", label: "Seasonal timing", weight: 5, value: seasonal && !seasonal.evergreen ? seasonal.score : null },
  ];
  const available = dims.filter((d) => d.value !== null && d.weight > 0);
  const totalWeight = available.reduce((t, d) => t + d.weight, 0);
  const reasons: Reason[] = [];
  let opp: number | null = null;
  if (profitability.score === null && competition.score === null) {
    reasons.push({ label: "Not scored", detail: "Neither profitability nor competition could be measured", impact: "neutral" });
  } else if (overall.level === "INSUFFICIENT_DATA") {
    reasons.push({ label: "Not scored", detail: `Not enough supporting evidence (${overall.reasons.join("; ")})`, impact: "neutral" });
  } else if (totalWeight > 0) {
    let raw = 0;
    for (const d of available) {
      const share = d.weight / totalWeight;
      const pts = share * (d.value as number);
      raw += pts;
      reasons.push({ label: d.label, detail: `${Math.round(d.value as number)}/100 × ${Math.round(share * 100)}% weight = ${pts.toFixed(1)} pts`, impact: (d.value as number) >= 60 ? "positive" : (d.value as number) < 40 ? "negative" : "neutral", weight: round1(share) });
    }
    for (const d of dims.filter((x) => x.value === null && x.weight > 0)) {
      reasons.push({ label: d.label, detail: d.key === "demand" ? `${HISTORICAL_SALES_UNAVAILABLE} — excluded and weights rebalanced` : d.key === "seasonal" ? "Not seasonal (evergreen) — excluded" : "Not enough data — excluded", impact: "neutral" });
    }
    opp = Math.round(raw);
    if (demand.score === null && opp > OPPORTUNITY_CAPS.noDemand) {
      reasons.push({ label: "Cap: demand unproven", detail: `${opp} capped at ${OPPORTUNITY_CAPS.noDemand} because historical sales data is unavailable`, impact: "negative" });
      opp = OPPORTUNITY_CAPS.noDemand;
    }
    if (evidence === "research" && opp > OPPORTUNITY_CAPS.researchDemand) {
      reasons.push({ label: "Cap: query-level demand", detail: `${opp} capped at ${OPPORTUNITY_CAPS.researchDemand} because demand comes from Product Research for a search (may include similar items)`, impact: "negative" });
      opp = OPPORTUNITY_CAPS.researchDemand;
    }
    if (overall.level === "LOW" && opp > OPPORTUNITY_CAPS.lowConfidence) {
      reasons.push({ label: "Cap: low confidence", detail: `${opp} capped at ${OPPORTUNITY_CAPS.lowConfidence} because data confidence is ${overall.level.replace("_", " ").toLowerCase()}`, impact: "negative" });
      opp = OPPORTUNITY_CAPS.lowConfidence;
    }
  }

  const classification = classifyOpportunity({
    opportunity: opp,
    scores: { demand, competition, profitability, risk, momentum, dataConfidence },
    result,
    productRisks,
    seasonal,
    settings,
    confidence: overall,
    evidence: ev,
    evidenceProfit: evidenceProfit ? { profit: evidenceProfit.profit, marginPct: evidenceProfit.marginPct, salePrice: evidenceProfit.salePrice } : null,
  });

  const opportunity: ExplainedScore = {
    key: "opportunity",
    label: "Opportunity",
    score: opp,
    direction: "higher-better",
    summary: opp === null ? "Not enough evidence to score this opportunity" : `${opp}/100`,
    reasons,
    confidence: overall,
  };

  return {
    opportunity,
    scores: { demand, competition, profitability, risk, momentum, dataConfidence },
    classification,
    salesEvidence: evidence,
    historicalSalesUnavailable: evidence === "none",
    productRisks,
    seasonal,
    headline: headlineFor(opp, { demand, competition, profitability, risk }, classification, evidence),
    confidence: overall,
    isDemo: result.isDemo,
    computedAt: now.toISOString(),
    evidenceBadges: evidenceBadgesFor(result, ev, evidence),
    importedEvidence: {
      present: evPresent,
      applied: ev !== null,
      note: evPresent && result.isDemo ? "Your imported data is shown separately — it is never combined with demo data. Create the product from a supplier capture to score it on real data." : null,
    },
    evidenceProfit,
  };
}

function headlineFor(
  opp: number | null,
  s: { demand: ExplainedScore; competition: ExplainedScore; profitability: ExplainedScore; risk: ExplainedScore },
  c: Classification,
  evidence: SalesEvidence,
): string {
  if (opp === null) {
    return s.profitability.score === null
      ? "Not enough evidence yet — add the supplier price and refresh the analysis."
      : "Not enough evidence yet — no closely matched listings or sold data to judge this exact item.";
  }
  const good: string[] = [];
  const bad: string[] = [];
  if (s.profitability.score !== null) (s.profitability.score >= 60 ? good : s.profitability.score < 40 ? bad : []).push(s.profitability.score >= 60 ? "healthy margin" : "thin margin");
  if (s.competition.score !== null) (s.competition.score <= 45 ? good : s.competition.score >= 65 ? bad : []).push(s.competition.score <= 45 ? "beatable competition" : "heavy competition");
  if (s.demand.score !== null) (s.demand.score >= 60 ? good : s.demand.score < 40 ? bad : []).push(s.demand.score >= 60 ? "solid demand" : "weak demand");
  if (s.risk.score !== null && s.risk.score >= 60) bad.push("high risk");
  if (c.code === "AVOID" || c.code === "HIGH_RISK") {
    for (const concern of c.concerns.slice(0, 2)) {
      const t = /^[A-Z][a-z]/.test(concern.title) && !/^(Halloween|Christmas|Easter|Valentine|Mother|Father|Black|Bonfire|New Year|Boxing)/.test(concern.title) ? concern.title.charAt(0).toLowerCase() + concern.title.slice(1) : concern.title;
      if (!bad.includes(t)) bad.push(t);
    }
  }
  const lead = good.length ? `${good.join(", ").replace(/^./, (x) => x.toUpperCase())}` : bad.length ? `${bad.join(", ").replace(/^./, (x) => x.toUpperCase())}` : `Mixed signals`;
  const tail = good.length && bad.length ? `, but ${bad.join(" and ")}` : "";
  const demandNote =
    evidence === "none"
      ? " — demand unproven (historical sales data unavailable)"
      : evidence === "estimated"
        ? " — demand is an estimate"
        : evidence === "research"
          ? " — demand from your eBay Product Research (query-level)"
          : evidence === "own_sales"
            ? " — demand from your verified own sales"
            : "";
  return `${lead}${tail}${demandNote}. ${c.label}.`;
}

/**
 * Convenience: compute seasonal relevance and competitor listing quality from the analysis
 * itself, then run the engine. This is what services and pages call.
 */
export function analyseOpportunity(result: AnalysisResult, history: ProductObservation[], settings: ResearchSettings, now: Date = new Date(), evidence: ImportedEvidence | null = null): OpportunityIntelligence {
  const facts = factsFromAnalysis(result);
  const seasonal = seasonalRelevance({ title: facts.title, category: facts.category, features: facts.features }, now);
  const market = marketContextFromAnalysis(result, settings);
  const quality = market.competitorCount > 0 ? competitorListingQuality(market) : null;
  return computeOpportunityIntelligence({ result, history, now, settings, seasonal, competitorListingQuality: quality, evidence });
}
