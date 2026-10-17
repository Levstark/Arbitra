import type { StrengthAssessment } from "./decision";
import type { DossierEvidenceIds, ProductDossier } from "./dossier";
import type { AnalystConfidence, AnalystVerdict, Contradiction, CrossFinding, Statement, VerdictResult } from "./types";
import { VERDICT_LABELS } from "./types";


/**
 * Analyst verdict (pure): STRONG SELL / SELL / WATCH / RESEARCH MORE / AVOID / STRONG AVOID.
 *
 * Never from one metric. It starts from Arbitra's Sell/Avoid classification (itself multi-
 * dimensional), then applies the analyst's own confidence, contradictions and cross-analysis:
 *  - STRONG SELL needs a SELL classification, opportunity ≥ 75, analyst confidence ≥ 70,
 *    sold-data demand (own sales / research / reported), 2+ independent sources and NO
 *    contradictions or warning cross-findings on demand, margin or risk.
 *  - Any contradiction caps a SELL at WATCH; weak confidence turns it into RESEARCH MORE.
 *  - Demo data is never a basis for SELL (capped at WATCH).
 */

export const VERDICT_RULES = {
  strongSellOpportunity: 75,
  strongSellConfidence: 70,
  sellConfidence: 50,
  watchConfidence: 50,
} as const;

const ORDER: AnalystVerdict[] = ["STRONG_AVOID", "AVOID", "RESEARCH_MORE", "WATCH", "SELL", "STRONG_SELL"];
const rank = (v: AnalystVerdict) => ORDER.indexOf(v);
const capAt = (v: AnalystVerdict, cap: AnalystVerdict) => (rank(v) > rank(cap) && rank(v) >= rank("WATCH") ? cap : v);

export function productVerdict(d: ProductDossier, e: DossierEvidenceIds, conf: AnalystConfidence, cross: CrossFinding[], contradictions: Contradiction[], independentSources: number, strength?: StrengthAssessment): VerdictResult {
  const R = VERDICT_RULES;
  const reasons: Statement[] = [];
  const blockers: Statement[] = [];
  /** Reasons a SELL isn't STRONG SELL (only shown when the final verdict is SELL). */
  const strongBlockers: Statement[] = [];
  const upgradeIf: string[] = [];
  const downgradeIf: string[] = [];
  const cls = d.classification?.code ?? null;
  const opp = d.opportunity.score;
  // eBay sold results the user captured and Arbitra matched to THIS product count as sold data
  const soldDemand = d.salesEvidence === "own_sales" || d.salesEvidence === "research" || d.salesEvidence === "real" || (d.salesEvidence === "observed" && d.evidence?.market?.demandScope === "product");
  const warnKeys = new Set(["demand_competition", "demand_margin", "risk_profit", "supplier_sale"]);
  const keyWarnings = cross.filter((c) => c.stance === "warns" && warnKeys.has(c.key));
  const clsRef = e.classification ? [e.classification] : [];

  let v: AnalystVerdict;
  if (cls === "HIGH_RISK") {
    const severeCompliance = d.classification!.concerns.some((c) => c.severity === 3 && c.dimension === "compliance");
    v = severeCompliance ? "STRONG_AVOID" : "AVOID";
    reasons.push({ text: `Serious risk found: ${d.classification!.summary}`, evidenceIds: [...clsRef, ...e.concerns, ...e.risks], tone: "negative" });
  } else if (cls === "AVOID") {
    const concerns = d.classification!.concerns;
    const dims = new Set(concerns.map((c) => c.dimension));
    v = concerns.length >= 3 && dims.size >= 2 && concerns.some((c) => c.severity === 3) ? "STRONG_AVOID" : "AVOID";
    reasons.push({ text: `${concerns.length} independent concern${concerns.length === 1 ? "" : "s"} across ${dims.size} dimension${dims.size === 1 ? "" : "s"}: ${concerns.slice(0, 3).map((c) => c.title).join("; ")}.`, evidenceIds: [...clsRef, ...e.concerns], tone: "negative" });
  } else if (cls === "SELL") {
    v = "SELL";
    reasons.push({ text: `The scores support selling: ${d.classification!.summary}`, evidenceIds: [...clsRef, e.opportunity, e.demand], tone: "positive" });
    const strong = opp !== null && opp >= R.strongSellOpportunity && conf.score >= R.strongSellConfidence && soldDemand && independentSources >= 2 && contradictions.length === 0 && keyWarnings.length === 0;
    if (strong) {
      v = "STRONG_SELL";
      reasons.push({ text: `Opportunity ${opp}/100 with ${conf.level.replace(/_/g, " ")} analyst confidence, sold-data demand and ${independentSources} independent sources — and no contradictions.`, evidenceIds: [e.opportunity, e.salesAvailability], tone: "positive" });
    } else {
      if (opp === null || opp < R.strongSellOpportunity) strongBlockers.push({ text: `Opportunity ${opp ?? "unscored"}${opp !== null ? "/100" : ""} is below ${R.strongSellOpportunity} for SELL · STRONG EVIDENCE.`, evidenceIds: [e.opportunity] });
      if (conf.score < R.strongSellConfidence) strongBlockers.push({ text: `Analyst confidence ${conf.score}/100 is below ${R.strongSellConfidence}.`, evidenceIds: [] });
      if (!soldDemand) strongBlockers.push({ text: "Demand isn't backed by sold data (own sales, matched eBay sold results, eBay Product Research or reported sold history).", evidenceIds: [e.salesAvailability] });
      if (independentSources < 2) strongBlockers.push({ text: `Only ${independentSources} independent source${independentSources === 1 ? "" : "s"}.`, evidenceIds: [] });
      keyWarnings.forEach((w) => strongBlockers.push({ text: w.text, evidenceIds: w.evidenceIds, tone: "warning" }));
    }
  } else if (cls === "INVESTIGATE") {
    v = conf.score >= R.watchConfidence ? "WATCH" : "RESEARCH_MORE";
    reasons.push({ text: `The scores need a closer look: ${d.classification!.summary}`, evidenceIds: [...clsRef, e.opportunity], tone: "neutral" });
    if (v === "RESEARCH_MORE") reasons.push({ text: `Analyst confidence is only ${conf.score}/100 — more evidence is needed before watching it as a candidate.`, evidenceIds: [], tone: "warning" });
  } else {
    v = "RESEARCH_MORE";
    reasons.push({ text: cls === "INSUFFICIENT_DATA" ? d.classification!.summary : "Not enough analysed data to score this product yet.", evidenceIds: [...clsRef, e.salesAvailability], tone: "neutral" });
  }

  // contradictions and weak confidence pull SELL down — never silently resolved
  if (rank(v) >= rank("SELL") && contradictions.length) {
    v = "WATCH";
    blockers.push({ text: `${contradictions.length} contradiction${contradictions.length === 1 ? "" : "s"} in the evidence: ${contradictions.map((c) => c.key.replace(/_/g, " ")).join(", ")}.`, evidenceIds: contradictions.flatMap((c) => [...c.a.evidenceIds, ...c.b.evidenceIds]), tone: "warning" });
  }
  if (rank(v) >= rank("SELL") && conf.score < R.sellConfidence) {
    v = "RESEARCH_MORE";
    blockers.push({ text: `Analyst confidence ${conf.score}/100 is too low to recommend selling.`, evidenceIds: [], tone: "warning" });
  }
  if (rank(v) >= rank("SELL") && d.evidence?.supplier?.stockStatus === "out_of_stock") {
    v = "WATCH";
    blockers.push({ text: `Your latest supplier capture shows the item OUT OF STOCK (${d.evidence.supplier.supplier}).`, evidenceIds: e.supplierStock ? [e.supplierStock] : [], tone: "warning" });
  }
  // evidence strength: STRONG SELL needs product-level evidence; SELL needs at least moderate
  // evidence and a complete profit picture; missing inputs mean research, not a verdict
  if (strength) {
    if ((v === "STRONG_SELL" || v === "SELL") && strength.strength !== "STRONG") {
      v = "SELL";
      strongBlockers.unshift({ text: `Evidence strength is ${strength.strength.toLowerCase().replace(/_/g, " ")} — ${strength.reasons[0] ?? "not product-level"}`, evidenceIds: [e.salesAvailability], tone: "warning" });
    }
    if (strength.strength === "RESEARCH_REQUIRED") {
      const severeCompliance = d.classification?.concerns.some((c) => c.severity === 3 && c.dimension === "compliance");
      if (!severeCompliance) {
        v = "RESEARCH_MORE";
        blockers.push({ text: `Research required: ${strength.gaps.filter((g) => g.blocking).map((g) => g.label.toLowerCase()).join(", ")} ${strength.gaps.filter((g) => g.blocking).length === 1 ? "is" : "are"} missing.`, evidenceIds: [e.salesAvailability], tone: "warning" });
      }
    } else if (strength.strength === "WEAK" && rank(v) >= rank("SELL")) {
      v = "WATCH";
      blockers.push({ text: `Evidence is weak — ${strength.reasons.slice(0, 2).join(" ")}`, evidenceIds: [e.salesAvailability], tone: "warning" });
    }
    const postage = strength.gaps.find((g) => g.key === "postage");
    if (postage && rank(v) >= rank("SELL")) {
      v = "WATCH";
      blockers.push({ text: "Your postage cost per order isn't set, so the profit shown excludes it — set it in Settings and this can be re-checked for SELL.", evidenceIds: e.netProfit ? [e.netProfit] : [], tone: "warning" });
      upgradeIf.push("Your postage cost per order (Settings → Fees), so profit includes what you pay to post it.");
    }
  }
  if (d.isDemo && rank(v) > rank("WATCH")) {
    v = capAt(v, "WATCH");
    blockers.push({ text: "This product is analysed with DEMO data — it can't be a real SELL recommendation.", evidenceIds: [e.opportunity], tone: "warning" });
  }

  if (v === "SELL") blockers.unshift(...strongBlockers);

  // what would move it
  if (rank(v) < rank("SELL") && rank(v) >= rank("RESEARCH_MORE")) {
    if (!soldDemand) upgradeIf.push("Sold-data evidence: capture this product's eBay sold results, import eBay Product Research for its search, or your own Seller Hub sales.");
    if (d.profit.marginPct === null) upgradeIf.push("A supplier price and a selling price, so the margin can be calculated.");
    else if (d.profit.salePriceBasis !== "research_sold" && d.profit.salePriceBasis !== "observed_sold" && d.profit.salePriceBasis !== "target") upgradeIf.push("An average SOLD price (eBay Product Research) instead of asking prices.");
    if (contradictions.length) upgradeIf.push("Evidence that resolves the contradiction(s) above (e.g. newer own-store data).");
    if (!d.evidence?.supplier) upgradeIf.push("A recent supplier capture (price, stock, delivery).");
    if (d.isDemo) upgradeIf.push("Real data — analyse the product with a live source or import your own data.");
    if (conf.score < R.sellConfidence) upgradeIf.push("More independent sources and fresher observations to raise analyst confidence.");
    if (cls === "INVESTIGATE" || cls === "INSUFFICIENT_DATA") (d.classification?.checks ?? []).slice(0, 3).forEach((c) => upgradeIf.push(c));
  }
  if (rank(v) >= rank("RESEARCH_MORE")) {
    downgradeIf.push("Your own Seller Hub data showing weak sales or conversion for it.");
    downgradeIf.push("A supplier price rise or stock-out in a new capture.");
    downgradeIf.push("New competitors or a price war in the next observation.");
    if (d.evidence?.reviews) downgradeIf.push("New recurring complaints in reviews you capture.");
  }
  if (rank(v) <= rank("AVOID")) {
    upgradeIf.push("Only if the concerns themselves are resolved — e.g. a cheaper supplier, a differentiated variant, or confirmation that brand/compliance checks pass.");
  }

  return {
    code: v,
    label: VERDICT_LABELS[v],
    reasons,
    blockers,
    upgradeIf: [...new Set(upgradeIf)],
    downgradeIf: [...new Set(downgradeIf)],
    basedOn: { classification: cls, opportunity: opp, confidenceScore: conf.score, contradictions: contradictions.length },
  };
}

/** Count independent (non-derived) sources among evidence provenance + source labels. */
export function independentSourceCount(evidence: Array<{ provenance: string; source: string }>): number {
  return new Set(evidence.filter((x) => x.provenance !== "INFERRED" && x.provenance !== "DEMO" && x.provenance !== "UNAVAILABLE").map((x) => `${x.provenance}|${x.source.split(" — ")[0]}`)).size;
}
