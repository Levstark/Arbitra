import { confidenceLevelForScore } from "@/lib/intelligence/core";
import { analystConfidence } from "./confidence";
import { evidenceStrength, STRENGTH_CONFIDENCE_CAP, STRENGTH_LABELS, type StrengthAssessment } from "./decision";
import { crossAnalyseProduct } from "./cross";
import type { AnalystData } from "./data";
import { dossierEvidence, salesEvidenceText, type DossierEvidenceIds, type ProductDossier } from "./dossier";
import { EvidencePool, day, money, pct } from "./provenance";
import type {
  AnalystAnswer,
  AnalystConfidence,
  AnswerItem,
  AnswerTable,
  Contradiction,
  CrossFinding,
  ReasoningFactor,
  Statement,
  VerdictResult,
} from "./types";
import { independentSourceCount, productVerdict } from "./verdict";

/**
 * A product "case": the dossier plus everything the analyst concluded about it —
 * evidence ids, cross-analysis, contradictions, analyst confidence and verdict. Pure.
 * (Phase 7 specialist agents reuse these building blocks.)
 */

export interface ProductCase {
  d: ProductDossier;
  ids: DossierEvidenceIds;
  cross: CrossFinding[];
  contradictions: Contradiction[];
  confidence: AnalystConfidence;
  verdict: VerdictResult;
  missingCritical: string[];
  independentSources: number;
  /** Evidence strength (scope, completeness, freshness) — caps confidence and gates SELL. */
  strength: StrengthAssessment;
}

export function missingCriticalFor(d: ProductDossier): string[] {
  const out: string[] = [];
  if (d.historicalSalesUnavailable || d.scores.demand.score === null) out.push("Sold-data evidence for demand");
  if (d.profit.supplierPrice === null) out.push("Supplier price");
  if (d.profit.salePrice === null) out.push("A selling price");
  if (d.market.uniqueSellers === null && d.evidence?.research?.sellerCount == null) out.push("Competition (matched listings or research seller count)");
  return out;
}

export function buildCase(d: ProductDossier, pool: EvidencePool, data: Pick<AnalystData, "now" | "minMarginPct">): ProductCase {
  const ids = dossierEvidence(d, pool);
  const { findings, contradictions } = crossAnalyseProduct(d, ids, { minMarginPct: data.minMarginPct });
  const evidence = pool.all().filter((e) => e.productId === d.productId);
  const missingCritical = missingCriticalFor(d);
  const raw = analystConfidence({ evidence, contradictions: contradictions.length, missingCritical, now: data.now, isDemo: d.isDemo });
  const strength = evidenceStrength(d, data.now, { contradictions: contradictions.length });
  const confidence = capByStrength(raw, strength);
  const independentSources = independentSourceCount(evidence);
  const verdict = productVerdict(d, ids, confidence, findings, contradictions, independentSources, strength);
  return { d, ids, cross: findings, contradictions, confidence, verdict, missingCritical, independentSources, strength };
}

/** Confidence can't exceed what the evidence scope supports (e.g. query-level research → MEDIUM at most). */
export function capByStrength(conf: AnalystConfidence, s: StrengthAssessment): AnalystConfidence {
  const cap = STRENGTH_CONFIDENCE_CAP[s.strength];
  if (conf.score <= cap) return conf;
  const level = confidenceLevelForScore(cap);
  return {
    ...conf,
    score: cap,
    level,
    factors: [...conf.factors, { key: "scope", label: "Evidence scope cap", effect: cap - conf.score, detail: `${STRENGTH_LABELS[s.strength]}: ${s.reasons[0] ?? ""} Confidence is capped at ${cap}.`.trim() }],
    summary: `${level.replace(/_/g, " ")} (${cap}/100) — capped by evidence scope (${STRENGTH_LABELS[s.strength].toLowerCase()}).`,
  };
}

// ---------------------------------------------------------------------------
// Draft answer (filled by the intent handlers)
// ---------------------------------------------------------------------------

export interface Draft {
  headline: string;
  format: "structured" | "simple";
  verdict: AnalystAnswer["verdict"];
  why: Statement[];
  risks: Statement[];
  opportunity: Statement[];
  missing: Statement[];
  next: Statement[];
  items: AnswerItem[];
  tables: AnswerTable[];
  cross: CrossFinding[];
  contradictions: Contradiction[];
  assumptions: string[];
  unavailable: Statement[];
  reasoning: ReasoningFactor[];
  /** Evidence the answer's confidence rests on (defaults to everything cited). */
  confidenceEvidence: string[] | null;
  confidence: AnalystConfidence | null;
  missingCritical: string[];
  isDemo: boolean;
  products: Array<{ productId: string; title: string }>;
  sellers: Array<{ sellerKey: string; username: string }>;
  followUps: string[];
  notes: string[];
}

export function emptyDraft(): Draft {
  return {
    headline: "",
    format: "simple",
    verdict: null,
    why: [],
    risks: [],
    opportunity: [],
    missing: [],
    next: [],
    items: [],
    tables: [],
    cross: [],
    contradictions: [],
    assumptions: [],
    unavailable: [],
    reasoning: [],
    confidenceEvidence: null,
    confidence: null,
    missingCritical: [],
    isDemo: false,
    products: [],
    sellers: [],
    followUps: [],
    notes: [],
  };
}

export const st = (text: string, evidenceIds: Array<string | null | undefined> = [], tone?: Statement["tone"]): Statement => ({
  text,
  evidenceIds: evidenceIds.filter((x): x is string => Boolean(x)),
  ...(tone ? { tone } : {}),
});

/** Structured reasoning summary (safe to show and store — no hidden chain-of-thought). */
export function reasoningFromCase(c: ProductCase): ReasoningFactor[] {
  const out: ReasoningFactor[] = [];
  for (const r of c.verdict.reasons) out.push({ factor: "Classification", effect: r.tone === "negative" ? "lowers" : r.tone === "positive" ? "raises" : "neutral", detail: r.text, evidenceIds: r.evidenceIds });
  for (const f of c.cross) {
    out.push({
      factor: `${f.dimensions[0]} × ${f.dimensions[1]}`,
      effect: f.stance === "supports" ? "raises" : f.stance === "warns" ? "lowers" : f.stance === "contradiction" ? "blocks" : "neutral",
      detail: f.text,
      evidenceIds: f.evidenceIds,
    });
  }
  for (const b of c.verdict.blockers) out.push({ factor: "Blocks a stronger verdict", effect: "blocks", detail: b.text, evidenceIds: b.evidenceIds });
  out.push({ factor: "Analyst confidence", effect: c.confidence.score >= 50 ? "raises" : "lowers", detail: c.confidence.summary, evidenceIds: [] });
  return out;
}

/** Compact evidence-backed facts about a product (used in WHY / EVIDENCE). */
export function keyFacts(c: ProductCase): Statement[] {
  const { d, ids } = c;
  const out: Statement[] = [];
  out.push(st(d.historicalSalesUnavailable ? "Demand: HISTORICAL SALES DATA UNAVAILABLE — demand isn't scored from sales." : `Demand ${d.scores.demand.score ?? "unscored"}${d.scores.demand.score !== null ? "/100" : ""}, based on ${salesEvidenceText(d.salesEvidence)}.`, [ids.salesAvailability, ids.demand], d.historicalSalesUnavailable ? "warning" : "neutral"));
  const mk = d.evidence?.market;
  if (mk && mk.demandScope === "product") {
    const rs = mk.research;
    const comp = mk.competition.level ? `${mk.competition.level.replace("_", " ").toLowerCase()}${rs && rs.coverage.knownSellers !== null ? ` across ${rs.coverage.unknownSellerListings ? "at least " : ""}${rs.coverage.knownSellers} visible sellers` : rs ? ` across ${rs.active.count} current listings` : ""}` : "not measured yet (capture the active listings)";
    const fresh = rs ? `${rs.freshness.label.toLowerCase()}${rs.freshness.at ? `, captured ${day(rs.freshness.at)}` : ""}` : null;
    out.push(st(`Arbitra observed ${mk.sales30} strongly matched eBay sold result${mk.sales30 === 1 ? "" : "s"} in the last 30 days${mk.sellingNowPer30 !== null ? ` (${mk.sellingNowAtLeast ? "at least " : "about "}${mk.sellingNowPer30} per 30 days)` : ""}. Competition is ${comp}.${fresh ? ` Market data is ${fresh}.` : ""} Evidence strength is ${c.strength.strength.replace("_", " ").toLowerCase()} — observed public market data, not complete platform-wide sales.`, [ids.marketSold, ids.marketActive, ids.marketFreshness, ids.marketCoverage].filter((x): x is string => Boolean(x))));
  }
  const r = d.evidence?.research;
  if (r) out.push(st(`eBay Product Research for “${r.query}”: ${r.sellThroughPct !== null ? `${pct(r.sellThroughPct, 0)} sell-through` : "sell-through not given"}${r.avgSoldPrice !== null ? `, average sold ${money(r.avgSoldPrice, r.currency)}` : ""}${r.sellerCount !== null ? `, ${r.sellerCount} sellers` : ""}.`, [ids.researchSellThrough, ids.researchAvgSold, ids.researchSellers]));
  if (d.evidence?.ownSales) out.push(st(`Your own store sold ${d.evidence.ownSales.unitsTotal} of it${d.evidence.ownSales.units30 !== null ? ` (${d.evidence.ownSales.units30} in the last 30 days of your data)` : ""}.`, [ids.ownUnits, ids.ownUnits30], "positive"));
  if (d.market.uniqueSellers !== null || d.market.medianPrice !== null) out.push(st(`Competition: ${d.market.uniqueSellers ?? "not counted"} ${d.market.source === null ? "seller" : "matched seller"}${d.market.uniqueSellers === 1 ? "" : "s"}${d.market.source === null ? " (eBay Product Research)" : ""}${d.market.medianPrice !== null ? `, median asking price ${money(d.market.medianPrice, d.currency)}` : ""} (competition score ${d.scores.competition.score ?? "unscored"}).`, [ids.uniqueSellers, ids.marketMedian, ids.competition]));
  if (d.profit.marginPct !== null) out.push(st(`Estimated net profit ${money(d.profit.netProfit, d.currency)} per sale (${pct(d.profit.marginPct)} margin) from supplier ${money(d.profit.supplierPrice, d.currency)} and selling price ${money(d.profit.salePrice, d.currency)}.`, [ids.netProfit, ids.margin, ids.supplierPrice, ids.salePrice]));
  else out.push(st(`Profit can't be calculated yet — missing: ${d.profit.missing.join(", ") || "supplier or selling price"}.`, [ids.supplierPrice, ids.salePrice], "warning"));
  if (d.evidence?.supplier) {
    const s = d.evidence.supplier;
    out.push(st(`Supplier (${s.supplier}): ${s.stockStatus.replace(/_/g, " ")}${s.deliveryDaysMax !== null ? `, delivery up to ${s.deliveryDaysMax} days` : ""}.`, [ids.supplierStock, ids.supplierDelivery], s.stockStatus === "out_of_stock" ? "negative" : "neutral"));
  }
  if (d.evidence?.reviews?.averageRating != null) out.push(st(`Reviews on ${d.evidence.reviews.sourceDomain}: ${d.evidence.reviews.averageRating.toFixed(1)}★${d.evidence.reviews.reviewCount !== null ? ` from ${d.evidence.reviews.reviewCount} reviews` : ""}.`, [ids.reviewRating, ids.reviewCount]));
  if (d.evidence?.trend) out.push(st(`Google Trends “${d.evidence.trend.keyword}”: ${d.evidence.trend.direction} (search interest, never sales).`, [ids.trend]));
  if (d.seasonal?.best && !d.seasonal.evergreen) out.push(st(`Seasonal fit: ${d.seasonal.best.name} (${d.seasonal.best.phase}, late-entry risk ${d.seasonal.best.lateEntryRisk}).`, [ids.seasonal]));
  if (ids.indicators.length) out.push(st(`Visible on the page: ${(d.evidence?.indicators ?? []).slice(0, 2).map((i) => `“${i.text}” (${i.sourceDomain})`).join(", ")} — kept as text, never a sales figure.`, ids.indicators));
  return out.filter((s) => s.evidenceIds.length);
}

/** One-line item for portfolio lists. */
export function caseItem(c: ProductCase, reason?: Statement): AnswerItem {
  const { d, ids } = c;
  return {
    productId: d.productId,
    sellerKey: null,
    title: d.title,
    href: d.href,
    verdict: c.verdict.code,
    badges: [...(d.isDemo ? ["DEMO DATA"] : []), ...d.evidenceBadges.filter((b) => b !== "DEMO_DATA").map((b) => b.replace(/_/g, " "))].slice(0, 4),
    metrics: [
      { label: "Opportunity", display: d.opportunity.score === null ? "unscored" : `${d.opportunity.score}/100`, evidenceId: ids.opportunity, inferred: true },
      { label: "Confidence", display: `${c.confidence.score}/100`, evidenceId: null },
      { label: "Margin", display: d.profit.marginPct === null ? "unavailable" : pct(d.profit.marginPct), evidenceId: ids.margin, inferred: true },
      { label: "Sellers", display: d.market.uniqueSellers === null ? "not counted" : String(d.market.uniqueSellers), evidenceId: ids.uniqueSellers },
    ],
    reason: reason ?? st(c.verdict.reasons[0]?.text ?? d.opportunity.summary, c.verdict.reasons[0]?.evidenceIds ?? [ids.opportunity]),
  };
}

/** The next best action for one product, from its verdict and gaps. */
export function nextActions(c: ProductCase): Statement[] {
  const { d, ids, verdict } = c;
  const out: Statement[] = [];
  switch (verdict.code) {
    case "STRONG_SELL":
    case "SELL":
      out.push(st(`Run a small test: list at or above the minimum viable price ${money(d.profit.minViable, d.currency)}${d.profit.salePrice !== null ? ` (evidence points to about ${money(d.profit.salePrice, d.currency)})` : ""}, then import your Seller Hub sales to verify it converts for you.`, [ids.minViable, ids.salePrice], "positive"));
      if (!d.watched) out.push(st("Add it to your watchlist so supplier price and competition changes raise signals.", [ids.opportunity]));
      break;
    case "WATCH":
      if (c.contradictions.length) out.push(st(`Resolve the contradiction first: ${c.contradictions[0].resolution}`, [...c.contradictions[0].a.evidenceIds, ...c.contradictions[0].b.evidenceIds], "warning"));
      out.push(st(d.watched ? "Keep it on your watchlist and capture the supplier and competitor pages again within a week." : "Add it to your watchlist and capture the supplier and competitor pages again within a week.", [ids.opportunity]));
      break;
    case "RESEARCH_MORE":
      if (verdict.upgradeIf.length) out.push(st(`Get the evidence that's missing: ${verdict.upgradeIf[0]}`, [ids.salesAvailability], "warning"));
      if (!d.evidence?.supplier) out.push(st("Capture the supplier page with the Browser Companion (price, stock, delivery).", [ids.supplierPrice]));
      if (!d.evidence?.research) out.push(st("Import eBay Product Research for this product's search (Data Inbox → Product Research) to get sold prices and sell-through.", [ids.salesAvailability]));
      break;
    case "AVOID":
    case "STRONG_AVOID":
      out.push(st(`Don't source it on this evidence${d.watched ? " — consider removing it from your watchlist" : ""}. Revisit only if the concerns change.`, [ids.classification, ...ids.concerns], "negative"));
      break;
  }
  return out.slice(0, 3);
}
