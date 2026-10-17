import { ageDays } from "@/lib/intelligence/evidence";
import type { ConfidenceLevel } from "@/lib/intelligence/core";
import type { ProductDossier } from "./dossier";
import type { AnalystVerdict } from "./types";

/**
 * One decision vocabulary for every screen (pure).
 *
 * DECISION — what the evidence currently points to:
 *   SELL · WATCH · AVOID · RESEARCH REQUIRED
 * EVIDENCE STRENGTH — how far that decision can be trusted:
 *   Strong · Moderate · Weak evidence · Research required
 *
 * Strength is about the SCOPE and completeness of the evidence, not how good the numbers look:
 *  - STRONG: product-level demand (your own verified sales, or reported sold data on listings
 *    matched to this exact item), a known supplier price and a sold/market selling price, all fresh.
 *  - MODERATE: demand is query-level (eBay Product Research for a search, which may include
 *    similar items) or the selling price is your own target / asking prices.
 *  - WEAK: only estimates, stale captures or demo data.
 *  - RESEARCH REQUIRED: the supplier price, a selling price, supplier delivery or any demand
 *    evidence is missing — Arbitra will not guess them.
 * Visible page indicators ("1K+ bought in past month"), review counts, Google Trends and social
 * interest are never demand evidence here.
 */

export type Decision = "SELL" | "WATCH" | "AVOID" | "RESEARCH_REQUIRED";
export type EvidenceStrength = "STRONG" | "MODERATE" | "WEAK" | "RESEARCH_REQUIRED";
export type DemandScope = "product" | "query" | "estimate" | "none";

export const DECISION_LABELS: Record<Decision, string> = { SELL: "SELL", WATCH: "WATCH", AVOID: "AVOID", RESEARCH_REQUIRED: "RESEARCH REQUIRED" };
export const DECISION_TONE: Record<Decision, "good" | "info" | "bad" | "warn"> = { SELL: "good", WATCH: "info", AVOID: "bad", RESEARCH_REQUIRED: "warn" };
export const DECISION_MEANING: Record<Decision, string> = {
  SELL: "The evidence supports listing it — do your final checks before buying stock.",
  WATCH: "Promising or mixed — keep it on your watchlist and fill the gaps before committing money.",
  AVOID: "Independent concerns outweigh the opportunity on the evidence available.",
  RESEARCH_REQUIRED: "Key facts are missing, so Arbitra can't judge it yet — nothing is guessed.",
};

export const STRENGTH_LABELS: Record<EvidenceStrength, string> = { STRONG: "Strong evidence", MODERATE: "Moderate evidence", WEAK: "Weak evidence", RESEARCH_REQUIRED: "Research required" };
export const STRENGTH_TONE: Record<EvidenceStrength, "good" | "info" | "warn" | "muted"> = { STRONG: "good", MODERATE: "info", WEAK: "warn", RESEARCH_REQUIRED: "muted" };

/** The highest confidence score each strength allows (keeps "VERY HIGH" for product-level evidence). */
export const STRENGTH_CONFIDENCE_CAP: Record<EvidenceStrength, number> = { STRONG: 100, MODERATE: 69, WEAK: 49, RESEARCH_REQUIRED: 29 };

/** Freshness windows (days) used for strength. */
export const STRENGTH_FRESHNESS = { supplierStrong: 7, supplier: 14, demand: 30, ownSales: 60, analysis: 14 } as const;

export type GapKey = "product_facts" | "supplier_price" | "supplier_delivery" | "sale_price" | "demand" | "competition" | "postage" | "stale_supplier" | "stale_demand";

export interface EvidenceGap {
  key: GapKey;
  /** What is missing, in plain words. */
  label: string;
  /** Why it matters for the decision. */
  why: string;
  /** True when the gap stops Arbitra judging the product at all. */
  blocking: boolean;
  actions: Array<{ label: string; href: string }>;
}

export interface StrengthAssessment {
  strength: EvidenceStrength;
  demandScope: DemandScope;
  reasons: string[];
  gaps: EvidenceGap[];
  /** Days since the supplier price / the demand evidence was observed (null = unknown). */
  supplierAgeDays: number | null;
  demandAgeDays: number | null;
}

const ORDER: EvidenceStrength[] = ["RESEARCH_REQUIRED", "WEAK", "MODERATE", "STRONG"];
const capStrength = (s: EvidenceStrength, cap: EvidenceStrength) => (ORDER.indexOf(s) > ORDER.indexOf(cap) ? cap : s);
const down = (s: EvidenceStrength): EvidenceStrength => (s === "STRONG" ? "MODERATE" : s === "MODERATE" ? "WEAK" : s);
const days = (n: number) => `${Math.round(n)} day${Math.round(n) === 1 ? "" : "s"}`;

export function gapActions(productId: string, url?: string | null) {
  const u = url ? `url=${encodeURIComponent(url)}&` : "";
  const capture = { label: "Capture the supplier page", href: `/companion?${u}product=${productId}` };
  const manual = { label: "Enter the facts yourself", href: `/analyse?${u}details=1` };
  const research = { label: "Import eBay Product Research", href: `/data?product=${productId}` };
  const sales = { label: "Import your Seller Hub sales", href: "/data" };
  const target = { label: "Set a target price", href: `/calculator?product=${productId}` };
  const postage = { label: "Set your postage cost", href: "/settings#fees" };
  const market = { label: "Capture eBay sold results", href: `/companion?product=${productId}&market=1` };
  return { capture, manual, research, sales, target, postage, market };
}

/** How strong the evidence behind a product's decision is, and exactly what is missing. */
export function evidenceStrength(d: ProductDossier, now: Date, opts: { contradictions?: number; sourceUrl?: string | null } = {}): StrengthAssessment {
  const a = gapActions(d.productId, opts.sourceUrl);
  const p = d.profit;
  const ev = d.evidence;
  const gaps: EvidenceGap[] = [];
  const reasons: string[] = [];

  if (p.supplierPrice === null) gaps.push({ key: "supplier_price", label: "Supplier price", why: "Profit can't be worked out without what the item costs you.", blocking: true, actions: [a.capture, a.manual] });
  else if (p.missing.includes("Supplier delivery")) gaps.push({ key: "supplier_delivery", label: "Supplier delivery cost", why: "The supplier's delivery charge isn't shown yet, so the true cost can't be worked out.", blocking: true, actions: [a.capture, a.manual] });
  if (p.salePrice === null) gaps.push({ key: "sale_price", label: "A selling price", why: "There is no sold price (or your own target) to price against.", blocking: true, actions: [a.research, a.target] });

  const se = d.salesEvidence;
  const matched = (d.market.competitorCount ?? 0) > 0;
  // eBay sold results the user captured that Arbitra matched to THIS product (EXACT/STRONG) are product-level
  const marketProduct = se === "observed" && ev?.market?.demandScope === "product";
  const demandScope: DemandScope = se === "own_sales" || ((se === "real" || se === "observed") && matched) || marketProduct ? "product" : se === "research" || se === "real" || se === "observed" ? "query" : se === "estimated" ? "estimate" : "none";
  if (demandScope === "none") gaps.push({ key: "demand", label: "Demand evidence", why: "Nothing shows this item actually sells. Page indicators, review counts and search interest are context, not sales.", blocking: true, actions: [a.market, a.research, a.sales] });
  const marketSellers = ev?.market?.competition.scope === "product" ? ev.market.competition.sellers : null;
  if (d.market.uniqueSellers === null && ev?.research?.sellerCount == null && marketSellers == null) gaps.push({ key: "competition", label: "Competition", why: "Competing sellers haven't been counted yet.", blocking: false, actions: [a.market, a.research] });
  if (p.ownPostage === null && p.supplierPrice !== null && p.salePrice !== null) gaps.push({ key: "postage", label: "Your postage cost", why: "Profit shown EXCLUDES what you pay to post each order — set it once in Settings.", blocking: false, actions: [a.postage] });

  const supplierAgeDays = p.supplierPriceSource === "supplier_observation" && ev?.supplier ? ageDays(ev.supplier.observedAt, now) : p.supplierPrice !== null && d.analysedAt ? ageDays(d.analysedAt, now) : null;
  const demandAgeDays = se === "research" && ev?.research ? ageDays(ev.research.observedAt, now) : se === "own_sales" && ev?.ownSales ? ageDays(ev.ownSales.lastSaleAt, now) : marketProduct && ev?.market?.latestObservedAt ? ageDays(ev.market.latestObservedAt, now) : demandScope !== "none" && d.analysedAt ? ageDays(d.analysedAt, now) : null;

  let strength: EvidenceStrength;
  if (gaps.some((g) => g.blocking)) {
    strength = "RESEARCH_REQUIRED";
    reasons.push(`Missing: ${gaps.filter((g) => g.blocking).map((g) => g.label.toLowerCase()).join(", ")}.`);
  } else {
    strength = demandScope === "product" ? "STRONG" : demandScope === "query" ? "MODERATE" : "WEAK";
    reasons.push(
      demandScope === "product"
        ? se === "own_sales"
          ? "Demand comes from your own verified sales of this item."
          : marketProduct
            ? `Demand comes from eBay sold results matched to this exact item (${ev!.market!.sameProductSales} sales on ${ev!.market!.independentCaptures} capture day${ev!.market!.independentCaptures === 1 ? "" : "s"}).`
            : "Demand comes from reported sold data on listings matched to this exact item."
        : demandScope === "query"
          ? se === "research"
            ? `Demand comes from eBay Product Research for “${ev?.research?.query ?? "your search"}” — a search, which may include similar items.`
            : "Sold data covers similar listings, not a confirmed exact match."
          : "Demand is only an estimate (lifetime sold ÷ listing age), not reported sales.",
    );
    if (marketProduct && ev?.market && ev.market.confidence !== "STRONG") {
      // one capture day, few matched sales or an older capture: real, but not yet strong
      strength = capStrength(strength, ev.market.confidence === "MODERATE" ? "MODERATE" : "WEAK");
      reasons.push(ev.market.independentCaptures < 2 ? "Matched sold results come from one capture day — capture again on another day to confirm." : "Not enough matched sold results yet for strong evidence.");
    }
    if (p.salePriceBasis === "target") {
      strength = capStrength(strength, "MODERATE");
      reasons.push("The selling price is your own target, not sold-price evidence.");
    } else if (p.salePriceBasis === "listing_asking") {
      strength = capStrength(strength, "MODERATE");
      reasons.push("The selling price is based on asking prices you viewed, not sold prices.");
    }
    if (supplierAgeDays !== null && supplierAgeDays > STRENGTH_FRESHNESS.supplier) {
      strength = down(strength);
      reasons.push(`The supplier price is ${days(supplierAgeDays)} old — price and stock may have changed.`);
      gaps.push({ key: "stale_supplier", label: "A fresh supplier price", why: `The last supplier capture is ${days(supplierAgeDays)} old.`, blocking: false, actions: [a.capture] });
    } else if (strength === "STRONG" && supplierAgeDays !== null && supplierAgeDays > STRENGTH_FRESHNESS.supplierStrong) {
      strength = "MODERATE";
      reasons.push(`The supplier price is ${days(supplierAgeDays)} old.`);
    }
    const demandLimit = se === "own_sales" ? STRENGTH_FRESHNESS.ownSales : se === "research" || marketProduct ? STRENGTH_FRESHNESS.demand : STRENGTH_FRESHNESS.analysis;
    if (demandAgeDays !== null && demandAgeDays > demandLimit) {
      strength = down(strength);
      reasons.push(`The demand evidence is ${days(demandAgeDays)} old.`);
      gaps.push({ key: "stale_demand", label: "Fresh demand evidence", why: `The demand evidence is ${days(demandAgeDays)} old.`, blocking: false, actions: [se === "own_sales" ? a.sales : marketProduct ? a.market : a.research] });
    }
    if ((opts.contradictions ?? 0) > 0 && strength === "STRONG") {
      strength = "MODERATE";
      reasons.push("Some evidence points the other way.");
    }
  }
  if (d.isDemo) {
    strength = capStrength(strength, "WEAK");
    reasons.push("Demo data is never real evidence.");
  }
  return { strength, demandScope, reasons, gaps, supplierAgeDays, demandAgeDays };
}

/** The user-facing decision for an analyst verdict. */
export function decisionFromVerdict(v: AnalystVerdict): Decision {
  switch (v) {
    case "STRONG_SELL":
    case "SELL":
      return "SELL";
    case "WATCH":
      return "WATCH";
    case "AVOID":
    case "STRONG_AVOID":
      return "AVOID";
    default:
      return "RESEARCH_REQUIRED";
  }
}

/** Fallback when only an intelligence classification is available (no analyst case). */
export function decisionFromClassification(code: string | null | undefined): Decision {
  switch (code) {
    case "SELL":
      return "SELL";
    case "INVESTIGATE":
      return "WATCH";
    case "AVOID":
    case "HIGH_RISK":
      return "AVOID";
    default:
      return "RESEARCH_REQUIRED";
  }
}

/** Plain confidence level for a capped score. */
export function cappedConfidence(score: number, strength: EvidenceStrength): { score: number; capped: boolean } {
  const cap = STRENGTH_CONFIDENCE_CAP[strength];
  return score > cap ? { score: cap, capped: true } : { score, capped: false };
}

export const STRENGTH_FOR_LEVEL: Record<ConfidenceLevel, EvidenceStrength> = { VERY_HIGH: "STRONG", HIGH: "STRONG", MEDIUM: "MODERATE", LOW: "WEAK", INSUFFICIENT_DATA: "RESEARCH_REQUIRED" };

/**
 * Any product verdict word used across Arbitra (analyst, agents, intelligence classification) as
 * the user-facing decision. Returns null for words that aren't product decisions (e.g. an agent's
 * "HOLD", "MIXED" or an audit "PASS").
 */
export function decisionFromAnyVerdict(word: string | null | undefined): Decision | null {
  if (!word) return null;
  const k = word.trim().toUpperCase().replace(/[\s-]+/g, "_").replace(/_—.*$/, "");
  switch (k) {
    case "STRONG_SELL":
    case "SELL":
    case "SELL_—_STRONG_CANDIDATE":
      return "SELL";
    case "WATCH":
    case "INVESTIGATE":
      return "WATCH";
    case "RESEARCH_MORE":
    case "RESEARCH_REQUIRED":
    case "INSUFFICIENT_DATA":
      return "RESEARCH_REQUIRED";
    case "AVOID":
    case "STRONG_AVOID":
    case "HIGH_RISK":
      return "AVOID";
    default:
      return null;
  }
}
