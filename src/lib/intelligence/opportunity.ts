import type { AnalysisResult } from "@/lib/domain/analysis";
import type { Factor } from "@/lib/domain/scoring";
import type { ResearchSettings } from "@/lib/domain/settings";
import { SOLD_HISTORY_SOURCES, type DataSource } from "@/lib/domain/types";
import { classifyOpportunity, type Classification } from "./classification";
import {
  clamp,
  computeConfidence,
  confidenceLevelForScore,
  daysBetween,
  HISTORICAL_SALES_UNAVAILABLE,
  insufficient,
  logScale,
  providerReliability,
  round1,
  type Confidence,
  type ExplainedScore,
  type Reason,
} from "./core";
import { factsFromAnalysis, marketContextFromAnalysis } from "./context";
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
}

/** Caps applied to the blended score (documented in the reasons when they bite). */
export const OPPORTUNITY_CAPS = { noDemand: 60, lowConfidence: 70, estimatedDemand: 65 } as const;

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
    summary: `Estimated ${fmt(p.profit)} net profit per sale (${p.marginPct.toFixed(1)}% margin, ${p.roiPct.toFixed(0)}% ROI)`,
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
// Engine
// ---------------------------------------------------------------------------

export function computeOpportunityIntelligence(input: OpportunityInput): OpportunityIntelligence {
  const { result, now, settings } = input;
  const history = [...input.history].sort((a, b) => a.observedAt.localeCompare(b.observedAt));
  const seasonal = input.seasonal ?? null;
  const evidence = salesEvidenceOf(result);
  const observations = history.filter((h) => h.isDemo === result.isDemo).length + 1;
  const productRisks = productRisksFromAnalysis(result);

  const demand = demandScore(result, evidence, now, observations);
  const competition = competitionScore(result, now, input.competitorListingQuality ?? null);
  const profitability = profitabilityScore(result, now);
  const risk = riskScore(result, now, productRisks, seasonal);
  const momentum = momentumScore(result, history, now);

  // conflicting signals lower confidence
  const conflicts =
    (demand.score !== null && demand.score >= 65 && competition.score !== null && competition.score >= 65 ? 1 : 0) +
    (profitability.score !== null && profitability.score >= 65 && result.competition.pricedBelowBreakEven > 0 ? 1 : 0) +
    (momentum.score !== null && momentum.score <= 35 && demand.score !== null && demand.score >= 65 ? 1 : 0);
  const comps = competitorsOf(result);
  const reliability = Math.min(providerReliability(listingSource(result)), result.profit.supplierPrice.value === null ? 1 : providerReliability(result.profit.supplierPrice.source));
  const overall = computeConfidence({
    freshnessHours: hoursSince(result.calculatedAt, now),
    supportingPoints: comps.length + result.sales.listingsWithData,
    pointsForFullSupport: 6,
    minimumPoints: result.listings.length ? 1 : 2,
    matchQuality: result.matchConfidence,
    observations,
    providerReliability: reliability,
    conflictingSignals: conflicts,
  });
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
  });

  const opportunity: ExplainedScore = {
    key: "opportunity",
    label: "Opportunity",
    score: opp,
    direction: "higher-better",
    summary: opp === null ? "Not enough evidence to score this opportunity" : `${opp}/100 — ${classification.label}`,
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
  const demandNote = evidence === "none" ? " — demand unproven (historical sales data unavailable)" : evidence === "estimated" ? " — demand is an estimate" : "";
  return `${lead}${tail}${demandNote}. ${c.label}.`;
}

/**
 * Convenience: compute seasonal relevance and competitor listing quality from the analysis
 * itself, then run the engine. This is what services and pages call.
 */
export function analyseOpportunity(result: AnalysisResult, history: ProductObservation[], settings: ResearchSettings, now: Date = new Date()): OpportunityIntelligence {
  const facts = factsFromAnalysis(result);
  const seasonal = seasonalRelevance({ title: facts.title, category: facts.category, features: facts.features }, now);
  const market = marketContextFromAnalysis(result, settings);
  const quality = market.competitorCount > 0 ? competitorListingQuality(market) : null;
  return computeOpportunityIntelligence({ result, history, now, settings, seasonal, competitorListingQuality: quality });
}
