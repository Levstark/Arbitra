import type { AnalysisResult } from "@/lib/domain/analysis";
import { formatDay } from "@/lib/domain/format";
import type { ResearchSettings } from "@/lib/domain/settings";
import { atLeast, type Confidence, type ExplainedScore } from "./core";
import type { ImportedEvidence } from "./evidence";
import type { ProductRiskFinding } from "./product-risk";
import type { SeasonalRelevance } from "./seasonal";

/**
 * SELL / INVESTIGATE vs AVOID / HIGH RISK (section 2).
 *
 * Rule zero: never classify from a single metric. AVOID needs independent concerns from
 * at least two different dimensions; HIGH RISK needs a serious compliance/IP concern PLUS
 * independent corroboration; SELL needs several supporting reasons across dimensions,
 * real demand evidence and at least MEDIUM confidence. Everything else is INVESTIGATE.
 */

export type ClassificationCode = "SELL" | "INVESTIGATE" | "AVOID" | "HIGH_RISK" | "INSUFFICIENT_DATA";
export type ClassificationGroup = "SELL_INVESTIGATE" | "AVOID_HIGH_RISK" | "INSUFFICIENT_DATA";
export type ConcernCode =
  | "OVERSATURATION"
  | "LOW_MARGIN"
  | "SELLER_DOMINANCE"
  | "PRICE_WAR"
  | "SUPPLIER_VOLATILITY"
  | "WEAK_MATCH"
  | "SEASON_ENDING"
  | "SAFETY_COMPLIANCE"
  | "IP_VERO"
  | "RETURN_RISK"
  | "DIFFICULT_SHIPPING"
  | "LOW_DIFFERENTIATION"
  | "EXCESSIVE_COMPETITION";
export type ConcernDimension = "profit" | "competition" | "supplier" | "match" | "timing" | "compliance" | "logistics" | "product";

export interface Concern {
  code: ConcernCode;
  dimension: ConcernDimension;
  severity: 1 | 2 | 3;
  title: string;
  detail: string;
  evidence: string[];
  /** Concerns sharing an evidence id come from the same underlying fact (not independent). */
  evidenceId: string;
}

export interface Support {
  dimension: "demand" | "competition" | "profit" | "risk" | "momentum" | "match" | "timing";
  text: string;
}

export interface Classification {
  code: ClassificationCode;
  group: ClassificationGroup;
  label: string;
  summary: string;
  concerns: Concern[];
  supports: string[];
  /** What to verify next (always present for INVESTIGATE / HIGH RISK). */
  checks: string[];
  confidence: Confidence;
}

export const CLASSIFICATION_META: Record<ClassificationCode, { label: string; group: ClassificationGroup; tone: "good" | "info" | "warn" | "bad" | "muted" }> = {
  // Score-check labels only — the product DECISION (SELL / WATCH / AVOID / RESEARCH REQUIRED) is made
  // by the analyst case, which also weighs evidence strength and what is missing.
  SELL: { label: "Scores support selling", group: "SELL_INVESTIGATE", tone: "good" },
  INVESTIGATE: { label: "Scores need a closer look", group: "SELL_INVESTIGATE", tone: "info" },
  AVOID: { label: "Serious concerns in the scores", group: "AVOID_HIGH_RISK", tone: "bad" },
  HIGH_RISK: { label: "High risk in the product checks", group: "AVOID_HIGH_RISK", tone: "warn" },
  INSUFFICIENT_DATA: { label: "Not enough evidence to score", group: "INSUFFICIENT_DATA", tone: "muted" },
};

export const CLASSIFICATION_GROUP_LABELS: Record<ClassificationGroup, string> = {
  SELL_INVESTIGATE: "Positive or mixed scores",
  AVOID_HIGH_RISK: "Concerns in the scores",
  INSUFFICIENT_DATA: "Not enough evidence",
};

export interface ClassificationInput {
  opportunity: number | null;
  scores: {
    demand: ExplainedScore;
    competition: ExplainedScore;
    profitability: ExplainedScore;
    risk: ExplainedScore;
    momentum: ExplainedScore;
    dataConfidence: ExplainedScore;
  };
  result: AnalysisResult;
  productRisks: ProductRiskFinding[];
  seasonal?: SeasonalRelevance | null;
  settings: ResearchSettings;
  confidence: Confidence;
  /** Imported evidence applied to a NON-demo analysis (Real Data Ingestion). */
  evidence?: ImportedEvidence | null;
  /** Profit computed from imported supplier / Product Research values when the analysis had none. */
  evidenceProfit?: { profit: number; marginPct: number; salePrice: number } | null;
}

const PRODUCT_RISK_DIMENSION: Record<ProductRiskFinding["code"], ConcernDimension> = {
  SAFETY_COMPLIANCE: "compliance",
  IP_VERO: "compliance",
  RETURN_RISK: "product",
  DIFFICULT_SHIPPING: "logistics",
  LOW_DIFFERENTIATION: "product",
};

/** Dimensions about the market or the economics of selling (as opposed to product checks). */
const MARKET_DIMENSIONS = new Set<ConcernDimension>(["profit", "competition", "supplier", "match", "timing"]);

const money = (n: number, cur: string) => `${cur === "GBP" ? "£" : `${cur} `}${n.toFixed(2)}`;

/** Every concern Arbitra can evidence for this product. */
export function detectConcerns(input: Omit<ClassificationInput, "opportunity" | "confidence">): Concern[] {
  const { result: r, settings: s } = input;
  const c = r.competition;
  const out: Concern[] = [];
  const cur = r.product.currency ?? s.currency;
  const ev = input.evidence ?? null;
  const evProfit = input.evidenceProfit ?? null;
  const profit = r.profit.result ?? (evProfit ? { profit: evProfit.profit, marginPct: evProfit.marginPct } : null);
  const profitPrice = r.profit.result ? r.profit.targetSalePrice.value : (evProfit?.salePrice ?? null);
  const sales30 = r.sales.windows[30].value;

  // --- competition
  if (c.salesToCompetitionRatio !== null && sales30 !== null && c.salesToCompetitionRatio < s.ratioThresholds.crowded && c.uniqueSellers >= s.oversaturatedMinCompetitors) {
    out.push({
      code: "OVERSATURATION",
      dimension: "competition",
      severity: 3,
      title: "Oversaturated",
      detail: `${c.uniqueSellers} closely matched sellers share ${sales30} sales in 30 days (ratio ${c.salesToCompetitionRatio.toFixed(2)}).`,
      evidence: [`sales-to-competition ratio ${c.salesToCompetitionRatio.toFixed(2)} < ${s.ratioThresholds.crowded}`],
      evidenceId: "ratio",
    });
  }
  const research = ev?.research ?? null;
  if (research && c.matchedListings === 0 && research.sellThroughPct !== null && research.sellerCount !== null && research.sellThroughPct < 25 && research.sellerCount >= s.oversaturatedMinCompetitors) {
    out.push({
      code: "OVERSATURATION",
      dimension: "competition",
      severity: 2,
      title: "Low sell-through",
      detail: `Only ${research.sellThroughPct}% sell-through across ${research.sellerCount} sellers for “${research.query}” (eBay Product Research).`,
      evidence: [`sell-through ${research.sellThroughPct}%`, `${research.sellerCount} sellers (Product Research)`],
      evidenceId: "ratio",
    });
  }
  const compScore = input.scores.competition.score;
  if (research && c.matchedListings === 0 && research.sellerCount !== null && research.sellerCount > s.maxCompetitors) {
    out.push({
      code: "EXCESSIVE_COMPETITION",
      dimension: "competition",
      severity: 2,
      title: "Excessive competition",
      detail: `${research.sellerCount} sellers for “${research.query}” in eBay Product Research (your maximum is ${s.maxCompetitors}).`,
      evidence: [`${research.sellerCount} sellers (Product Research)`],
      evidenceId: "seller-count",
    });
  } else if (c.uniqueSellers > s.maxCompetitors || (compScore !== null && compScore >= 75)) {
    out.push({
      code: "EXCESSIVE_COMPETITION",
      dimension: "competition",
      severity: 2,
      title: "Excessive competition",
      detail: c.uniqueSellers > s.maxCompetitors ? `${c.uniqueSellers} closely matched sellers (your maximum is ${s.maxCompetitors}).` : `Competition score ${compScore}/100.`,
      evidence: [`${c.uniqueSellers} unique sellers`, `${c.matchedListings} matched listings`],
      evidenceId: "seller-count",
    });
  }
  if (c.topSellerShare !== null && c.topSellerShare >= 0.5 && c.matchedListings >= 3) {
    const top = r.listings.filter((l) => l.role === "competitor").reduce<number>((m, l) => Math.max(m, l.listing.seller.feedbackScore ?? 0), 0);
    out.push({
      code: "SELLER_DOMINANCE",
      dimension: "competition",
      severity: top >= 10_000 ? 3 : 2,
      title: "One seller dominates",
      detail: `The largest seller holds ${Math.round(c.topSellerShare * 100)}% of the matched listings${top >= 10_000 ? ` and has ${top.toLocaleString("en-GB")} feedback` : ""}.`,
      evidence: [`top seller share ${Math.round(c.topSellerShare * 100)}%`],
      evidenceId: "seller-share",
    });
  }
  if ((c.priceConcentration !== null && c.priceConcentration >= 0.6 && c.matchedListings >= 3) || c.pricedBelowBreakEven >= 2) {
    out.push({
      code: "PRICE_WAR",
      dimension: "competition",
      severity: 2,
      title: "Possible price war",
      detail:
        c.pricedBelowBreakEven >= 2
          ? `${c.pricedBelowBreakEven} competitors are priced below your break-even price.`
          : `${Math.round((c.priceConcentration ?? 0) * 100)}% of competitors are clustered within 5% of the lowest price.`,
      evidence: [`price clustering ${c.priceConcentration === null ? "unknown" : `${Math.round(c.priceConcentration * 100)}%`}`, `${c.pricedBelowBreakEven} below break-even`],
      evidenceId: "price-structure",
    });
  }

  // --- profit
  if (profit) {
    if (profit.profit <= 0) {
      out.push({
        code: "LOW_MARGIN",
        dimension: "profit",
        severity: 3,
        title: "No profit at the market price",
        detail: `Estimated ${money(profit.profit, cur)} per sale at ${profitPrice === null ? "the target price" : money(profitPrice, cur)}.`,
        evidence: [`net profit ${money(profit.profit, cur)}`, `margin ${Math.round(profit.marginPct)}%`],
        evidenceId: "profit",
      });
    } else if (profit.profit < s.minProfit || profit.marginPct < s.minMarginPct) {
      out.push({
        code: "LOW_MARGIN",
        dimension: "profit",
        severity: 2,
        title: "Margin below your minimums",
        detail: `Estimated ${money(profit.profit, cur)} profit and ${Math.round(profit.marginPct)}% margin (your minimums: ${money(s.minProfit, cur)} / ${s.minMarginPct}%).`,
        evidence: [`net profit ${money(profit.profit, cur)}`, `margin ${Math.round(profit.marginPct)}%`],
        evidenceId: "profit",
      });
    }
  }

  // --- supplier
  const ph = r.priceHistory;
  const supplierEv = ev?.supplier ?? null;
  const evNewer = supplierEv !== null && (!r.product.checkedAt || supplierEv.observedAt >= r.product.checkedAt);
  const availability = evNewer && supplierEv.stockStatus !== "unknown" ? supplierEv.stockStatus : r.product.availability.value;
  if (availability === "out_of_stock" || (ph.volatilityPct !== null && ph.volatilityPct > 10) || (ph.change7dPct !== null && ph.change7dPct >= 10)) {
    const parts: string[] = [];
    if (availability === "out_of_stock") parts.push(evNewer && supplierEv?.stockStatus === "out_of_stock" ? `${supplierEv.supplier} showed the item out of stock (captured ${supplierEv.observedAt.slice(0, 10)})` : "supplier shows the item out of stock");
    if (ph.volatilityPct !== null && ph.volatilityPct > 10) parts.push(`supplier price varied ${ph.volatilityPct.toFixed(0)}% across ${ph.observations} observations`);
    if (ph.change7dPct !== null && ph.change7dPct >= 10) parts.push(`supplier price up ${ph.change7dPct.toFixed(0)}% in ~7 days`);
    out.push({
      code: "SUPPLIER_VOLATILITY",
      dimension: "supplier",
      severity: availability === "out_of_stock" ? 3 : 2,
      title: availability === "out_of_stock" ? "Supplier out of stock" : "Unstable supplier price",
      detail: `${parts.join("; ")}.`.replace(/^./, (x) => x.toUpperCase()),
      evidence: parts,
      evidenceId: "supplier",
    });
  }

  // --- match
  const directCount = r.listings.filter((l) => l.role === "competitor").length;
  const marketMatched = ev?.market && ev.market.demandScope === "product" && ev.market.sameProductSales > 0;
  if (marketMatched) {
    // eBay sold results the user captured were matched to this exact item (EXACT/STRONG) — no match concern
  } else if (directCount === 0 && r.listings.length === 0 && research) {
    out.push({
      code: "WEAK_MATCH",
      dimension: "match",
      severity: 1,
      title: "Query-level evidence only",
      detail: `No individual eBay listings were matched (no marketplace API connected). Demand and competition come from your Product Research for “${research.query}”, which may include similar items.`,
      evidence: ["0 matched listings", `Product Research query “${research.query}”`],
      evidenceId: "match",
    });
  } else if (directCount === 0 || (r.matchConfidence !== null && r.matchConfidence < 75)) {
    out.push({
      code: "WEAK_MATCH",
      dimension: "match",
      severity: 2,
      title: directCount === 0 ? "No closely matched listings" : "Weak product match",
      detail: directCount === 0 ? "No eBay listing matched this exact item with high confidence — demand and pricing for it are unproven." : `Best product match is only ${r.matchConfidence}%.`,
      evidence: [`${directCount} competitor listings`, `match confidence ${r.matchConfidence ?? "unknown"}`],
      evidenceId: "match",
    });
  }

  // --- timing
  const best = input.seasonal?.best ?? null;
  if (best && best.relevance >= 40 && (best.phase === "closing" || best.phase === "closed" || best.lateEntryRisk === "HIGH" || best.lateEntryRisk === "TOO_LATE")) {
    out.push({
      code: "SEASON_ENDING",
      dimension: "timing",
      severity: best.lateEntryRisk === "TOO_LATE" ? 3 : 2,
      title: `${best.name} window ending`,
      detail: best.lateEntryRisk === "TOO_LATE" ? `Too late to source and list for ${best.name} (selling window ends ${formatDay(best.sellingEnd)}).` : `Only ${best.daysRemaining} days left in the ${best.name} selling window.`,
      evidence: [`late-entry risk ${best.lateEntryRisk}`, `relevance ${best.relevance}/100`],
      evidenceId: `season:${best.eventId}`,
    });
  }

  // --- recurring problems in reviews the user captured (browser companion)
  const rv = ev?.reviews ?? null;
  if (rv && rv.recurringProblems.length) {
    out.push({
      code: "RETURN_RISK",
      dimension: "product",
      severity: rv.recurringProblems.length >= 2 || (rv.averageRating !== null && rv.averageRating < 3.5) ? 2 : 1,
      title: "Recurring problems in reviews",
      detail: `Captured reviews on ${rv.sourceDomain} repeatedly mention: ${rv.recurringProblems.slice(0, 3).join("; ")}${rv.themesOrigin === "inferred" ? " (themes inferred by Arbitra from the excerpts)" : ""}.`,
      evidence: rv.recurringProblems.slice(0, 3),
      evidenceId: "risk:reviews",
    });
  }

  // --- product-level risks (one concern per evidence trigger)
  const seenTriggers = new Set<string>();
  for (const f of input.productRisks) {
    const key = `${f.code}:${f.trigger}`;
    if (seenTriggers.has(key)) continue;
    seenTriggers.add(key);
    out.push({ code: f.code, dimension: PRODUCT_RISK_DIMENSION[f.code], severity: f.severity, title: f.title, detail: f.detail, evidence: f.evidence, evidenceId: `risk:${f.trigger}` });
  }
  return out;
}

function supportsOf(input: ClassificationInput): Support[] {
  const s = input.scores;
  const out: Support[] = [];
  if (s.demand.score !== null && s.demand.score >= 60) out.push({ dimension: "demand", text: `Demand ${s.demand.score}/100 — ${s.demand.summary}` });
  if (s.competition.score !== null && s.competition.score <= 45) out.push({ dimension: "competition", text: `Competition ${s.competition.score}/100 — ${s.competition.summary}` });
  if (s.profitability.score !== null && s.profitability.score >= 60) out.push({ dimension: "profit", text: `Profitability ${s.profitability.score}/100 — ${s.profitability.summary}` });
  if (s.risk.score !== null && s.risk.score <= 35) out.push({ dimension: "risk", text: `Risk ${s.risk.score}/100 — ${s.risk.summary}` });
  if (s.momentum.score !== null && s.momentum.score >= 60) out.push({ dimension: "momentum", text: `Momentum ${s.momentum.score}/100 — ${s.momentum.summary}` });
  if (input.result.matchConfidence !== null && input.result.matchConfidence >= 90 && input.result.listings.some((l) => l.role === "competitor")) out.push({ dimension: "match", text: `Product match ${input.result.matchConfidence}%` });
  const seasonal = input.seasonal;
  if (seasonal && !seasonal.evergreen && seasonal.score !== null && seasonal.score >= 70) out.push({ dimension: "timing", text: `Seasonal timing ${seasonal.score}/100 — ${seasonal.summary}` });
  return out;
}

/** Independent concerns: at most one per evidence id (the most severe). */
function independent(concerns: Concern[]): Concern[] {
  const byId = new Map<string, Concern>();
  for (const c of concerns) {
    const prev = byId.get(c.evidenceId);
    if (!prev || c.severity > prev.severity) byId.set(c.evidenceId, c);
  }
  return [...byId.values()];
}

export function classifyOpportunity(input: ClassificationInput): Classification {
  const concerns = detectConcerns(input).sort((a, b) => b.severity - a.severity);
  const indep = independent(concerns);
  const supports = supportsOf(input);
  const supportTexts = supports.map((s) => s.text);
  const dims = new Set(indep.map((c) => c.dimension));
  const severitySum = indep.reduce((t, c) => t + c.severity, 0);
  const s = input.scores;
  const checks: string[] = [];
  if (s.demand.score === null) checks.push("Demand is unproven — historical sales data is unavailable. Check sold listings yourself before buying stock.");
  for (const c of indep) checks.push(`${c.title}: ${c.detail}`);
  if (input.confidence.level === "LOW") checks.push("Data confidence is low — refresh the analysis or verify the matched listings.");

  const make = (code: ClassificationCode, summary: string): Classification => ({
    code,
    group: CLASSIFICATION_META[code].group,
    label: CLASSIFICATION_META[code].label,
    summary,
    concerns,
    supports: supportTexts,
    checks: [...new Set(checks)].slice(0, 8),
    confidence: input.confidence,
  });

  // 1. Not enough evidence to classify at all.
  if (input.confidence.level === "INSUFFICIENT_DATA" || (s.profitability.score === null && s.competition.score === null) || input.opportunity === null) {
    return make("INSUFFICIENT_DATA", "Not enough evidence to classify this product — complete the supplier price and refresh the analysis.");
  }

  // 2. Serious compliance / IP concern, corroborated.
  const severeCompliance = indep.find((c) => c.dimension === "compliance" && c.severity === 3);
  if (severeCompliance) {
    const others = indep.filter((c) => c !== severeCompliance);
    const riskHigh = s.risk.score !== null && s.risk.score >= 60;
    if (others.length >= 1 || riskHigh) {
      const why = others.length ? others.map((o) => o.title.toLowerCase()).join(", ") : `overall risk ${s.risk.score}/100`;
      return make("HIGH_RISK", `${severeCompliance.title}, plus ${why}. Check the rules before listing.`);
    }
  }

  // 3. AVOID — independent concerns from at least two dimensions.
  const negativeProfit = indep.some((c) => c.code === "LOW_MARGIN" && c.severity === 3);
  const otherRealConcern = indep.some((c) => c.dimension !== "profit" && c.code !== "WEAK_MATCH");
  // At least one concern must be about the market or the economics (not only product checks or unmeasured match),
  // unless the product-level concerns are numerous and serious on their own.
  const marketConcern = indep.some((c) => MARKET_DIMENSIONS.has(c.dimension) && c.code !== "WEAK_MATCH" && c.severity >= 2);
  if ((indep.length >= 2 && dims.size >= 2 && severitySum >= 4 && (marketConcern || severitySum >= 6)) || (negativeProfit && otherRealConcern)) {
    const top = indep.slice(0, 3).map((c) => c.title.toLowerCase());
    return make("AVOID", `Several independent concerns: ${top.join(", ")}.`);
  }

  // 4. SELL — strong across dimensions with real demand evidence.
  const supportDims = new Set(supports.map((x) => x.dimension));
  const hasSevere = indep.some((c) => c.severity === 3);
  if (input.opportunity >= 70 && atLeast(input.confidence.level, "MEDIUM") && s.demand.score !== null && !hasSevere && supports.length >= 3 && supportDims.size >= 2) {
    return make("SELL", `Opportunity ${input.opportunity}/100 with ${supports.length} supporting signals across ${supportDims.size} dimensions.`);
  }

  // 5. Everything else needs investigation.
  const reason =
    s.demand.score === null
      ? "Demand is unproven (historical sales data unavailable)"
      : indep.length
        ? `${indep.length} concern${indep.length === 1 ? "" : "s"} to check`
        : input.opportunity < 70
          ? `Opportunity ${input.opportunity}/100 is below the SELL threshold`
          : "Not enough independent supporting evidence yet";
  return make("INVESTIGATE", `${reason}. Worth researching further before deciding.`);
}
