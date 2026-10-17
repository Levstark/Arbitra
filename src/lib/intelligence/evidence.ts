import type { DataSource } from "@/lib/domain/types";
import type { MarketEvidence } from "@/lib/market/intelligence";
import { capConfidence, clamp01, computeConfidence, logScale, providerReliability, round1, SCOPE_CAP_MEDIUM, type Confidence, type Reason } from "./core";

/**
 * Imported evidence (Real Data Ingestion) as seen by the intelligence engines, plus the
 * visible provenance badges every major result must show.
 */

export type EvidenceBadge =
  | "VERIFIED_OWN_SALES"
  | "EBAY_PRODUCT_RESEARCH"
  | "SELLER_HUB_REPORT"
  | "USER_SUPPLIED"
  | "SUPPLIER_OBSERVATION"
  | "GOOGLE_TRENDS"
  | "DEMO_DATA"
  | "INFERRED"
  | "DIRECTLY_OBSERVED"
  | "MARKETPLACE_API";

export const EVIDENCE_BADGE_LABELS: Record<EvidenceBadge, string> = {
  VERIFIED_OWN_SALES: "VERIFIED OWN SALES",
  EBAY_PRODUCT_RESEARCH: "EBAY PRODUCT RESEARCH",
  SELLER_HUB_REPORT: "SELLER HUB REPORT",
  USER_SUPPLIED: "USER SUPPLIED",
  SUPPLIER_OBSERVATION: "SUPPLIER OBSERVATION",
  GOOGLE_TRENDS: "GOOGLE TRENDS",
  DEMO_DATA: "DEMO DATA",
  INFERRED: "INFERRED",
  DIRECTLY_OBSERVED: "DIRECTLY OBSERVED",
  MARKETPLACE_API: "MARKETPLACE API",
};

export const EVIDENCE_BADGE_HELP: Record<EvidenceBadge, string> = {
  VERIFIED_OWN_SALES: "Sales from your own Seller Hub reports — verified for your store (historical, not live).",
  EBAY_PRODUCT_RESEARCH: "Values you copied from eBay Seller Hub Product Research (user supplied). Covers your search query, which may include similar items.",
  SELLER_HUB_REPORT: "From your own Seller Hub listings, traffic or marketing report.",
  USER_SUPPLIED: "Entered or imported by you.",
  SUPPLIER_OBSERVATION: "A supplier product page you captured — price, stock and delivery at that time.",
  GOOGLE_TRENDS: "Relative search interest from Google Trends — never sales.",
  DEMO_DATA: "Generated sample data — never real.",
  INFERRED: "Derived or estimated by Arbitra from other data — treat with caution.",
  DIRECTLY_OBSERVED: "Seen on a page you were viewing and captured by you with the Arbitra companion — what the page showed at that moment, not official marketplace API data.",
  MARKETPLACE_API: "From an official marketplace API.",
};

export function badgeForSource(source: DataSource | null | undefined, opts: { ownSales?: boolean } = {}): EvidenceBadge {
  switch (source) {
    case "seller_hub":
      return opts.ownSales ? "VERIFIED_OWN_SALES" : "SELLER_HUB_REPORT";
    case "ebay_product_research":
      return "EBAY_PRODUCT_RESEARCH";
    case "supplier_observation":
      return "SUPPLIER_OBSERVATION";
    case "google_trends":
      return "GOOGLE_TRENDS";
    case "browser_observed":
      return "DIRECTLY_OBSERVED";
    case "demo":
      return "DEMO_DATA";
    case "user":
    case "csv_import":
      return "USER_SUPPLIED";
    case "estimated":
    case "unavailable":
    case null:
    case undefined:
      return "INFERRED";
    default:
      return "MARKETPLACE_API";
  }
}

// ---------------------------------------------------------------------------
// Evidence shapes (built by the services from stored imports)
// ---------------------------------------------------------------------------

export interface ResearchEvidence {
  id?: string;
  query: string;
  avgSoldPrice: number | null;
  soldPriceMin: number | null;
  soldPriceMax: number | null;
  sellThroughPct: number | null;
  totalSold: number | null;
  sellerCount: number | null;
  avgShipping: number | null;
  freeShippingPct: number | null;
  trend: "up" | "down" | "flat" | null;
  periodDays: number | null;
  currency: string;
  observedAt: string;
  /** 0–1 record confidence (already reduced when stale at import). */
  confidence: number;
}

export interface SupplierEvidence {
  id?: string;
  supplier: string;
  title: string;
  price: number | null;
  postage: number | null;
  currency: string;
  stockStatus: "in_stock" | "low_stock" | "out_of_stock" | "unknown";
  deliveryDaysMax: number | null;
  productUrl: string | null;
  observedAt: string;
  confidence: number;
  /** True when captured with the browser companion (DIRECTLY OBSERVED on the page). */
  viaCompanion?: boolean;
}

/** Review strength seen on a product page (browser companion). */
export interface ReviewEvidence {
  averageRating: number | null;
  reviewCount: number | null;
  distribution: Record<string, number> | null;
  complaints: string[];
  recurringProblems: string[];
  positiveThemes: string[];
  /** Where the themes came from (inferred = derived by Arbitra from the excerpts you captured). */
  themesOrigin: "observed" | "user_supplied" | "inferred" | null;
  sourceDomain: string;
  observedAt: string;
}

/** Marketplace listings the user viewed (e.g. competitor eBay listings), last 30 days. */
export interface ListingEvidence {
  count: number;
  sellers: number | null;
  medianTotalPrice: number | null;
  lowestTotalPrice: number | null;
  currency: string;
  latestObservedAt: string;
}

/** Visible public page indicators ("1K+ bought in past month", "47 sold") — text only, never sales data. */
export interface VisibleIndicator {
  text: string;
  sourceDomain: string;
  observedAt: string;
}

export interface TrendEvidence {
  id?: string;
  keyword: string;
  geo: string | null;
  direction: "rising" | "falling" | "flat" | "insufficient";
  changePct: number | null;
  latestValue: number | null;
  dateTo: string;
  observedAt: string;
}

export interface OwnSalesEvidence {
  /** Units sold in the last 30 days of the imported data window (null when the window doesn't cover it). */
  units30: number | null;
  unitsTotal: number;
  revenueTotal: number | null;
  avgPrice: number | null;
  firstSaleAt: string;
  lastSaleAt: string;
  currency: string;
}

export interface ImportedEvidence {
  research: ResearchEvidence | null;
  supplier: SupplierEvidence | null;
  trend: TrendEvidence | null;
  ownSales: OwnSalesEvidence | null;
  /** Browser Companion evidence (optional: older callers don't set it). */
  reviews?: ReviewEvidence | null;
  listings?: ListingEvidence | null;
  indicators?: VisibleIndicator[];
  /** eBay market history the user captured (results / sold pages), from the market engine. */
  market?: MarketEvidence | null;
}

export const NO_IMPORTED_EVIDENCE: ImportedEvidence = { research: null, supplier: null, trend: null, ownSales: null };

export function hasImportedEvidence(e: ImportedEvidence | null | undefined): e is ImportedEvidence {
  return Boolean(e && (e.research || e.supplier || e.trend || e.ownSales || e.reviews || e.listings || e.indicators?.length || e.market));
}

export const STALE_DAYS = { research: 30, supplier: 7, trend: 45 } as const;

export function ageDays(iso: string, now: Date): number {
  return Math.max(0, (now.getTime() - Date.parse(iso)) / 86_400_000);
}

export function isStale(kind: keyof typeof STALE_DAYS, iso: string, now: Date): boolean {
  return ageDays(iso, now) > STALE_DAYS[kind];
}

const money = (n: number, cur: string) => `${cur === "GBP" ? "£" : `${cur} `}${n.toFixed(2)}`;

/** Sales per 30 days implied by a Product Research capture (null when total sold or the period is unknown). */
export function researchSold30(r: ResearchEvidence): number | null {
  if (r.totalSold === null || !r.periodDays || r.periodDays <= 0) return null;
  return round1((r.totalSold / r.periodDays) * 30);
}

/**
 * Demand from eBay Product Research values the user supplied. Uses total sold over the
 * captured period and sell-through; nothing is inferred when they are missing.
 */
export function researchDemand(r: ResearchEvidence, strongSales30: number, now: Date): { score: number | null; reasons: Reason[]; confidence: Confidence; sold30: number | null } {
  const reasons: Reason[] = [];
  const parts: Array<{ w: number; v: number }> = [];
  const sold30 = researchSold30(r);
  const src: DataSource = "ebay_product_research";
  if (sold30 !== null) {
    parts.push({ w: 0.55, v: logScale(sold30, strongSales30) });
    reasons.push({ label: "Sold (eBay Product Research)", detail: `${r.totalSold} sold in ${r.periodDays} days for “${r.query}” ≈ ${sold30} per 30 days`, impact: sold30 >= strongSales30 / 3 ? "positive" : "negative", weight: 0.55, source: src });
  } else if (r.totalSold !== null) {
    reasons.push({ label: "Sold (eBay Product Research)", detail: `${r.totalSold} sold — period not recorded, so it isn't converted to a monthly rate`, impact: "neutral", source: src });
  }
  if (r.sellThroughPct !== null) {
    parts.push({ w: 0.35, v: clamp01(r.sellThroughPct / 80) });
    reasons.push({ label: "Sell-through (eBay Product Research)", detail: `${round1(r.sellThroughPct)}% (80%+ scores full marks)`, impact: r.sellThroughPct >= 50 ? "positive" : r.sellThroughPct < 25 ? "negative" : "neutral", weight: 0.35, source: src });
  }
  if (r.trend) {
    parts.push({ w: 0.1, v: r.trend === "up" ? 1 : r.trend === "down" ? 0.2 : 0.55 });
    reasons.push({ label: "Sales trend (eBay Product Research)", detail: r.trend === "up" ? "Rising" : r.trend === "down" ? "Falling" : "Stable", impact: r.trend === "up" ? "positive" : r.trend === "down" ? "negative" : "neutral", source: src });
  }
  if (r.sellerCount !== null && sold30 !== null && r.sellerCount > 0) {
    reasons.push({ label: "Sales per seller (eBay Product Research)", detail: `${round1(sold30 / r.sellerCount)} per seller per 30 days across ${r.sellerCount} sellers`, impact: sold30 / r.sellerCount >= 1 ? "positive" : "negative", source: src });
  }
  reasons.push({ label: "Scope", detail: `Product Research covers the search “${r.query}”, which may include similar (not identical) items`, impact: "neutral", source: src });
  const stale = isStale("research", r.observedAt, now);
  if (stale) reasons.push({ label: "Stale capture", detail: `Captured ${Math.round(ageDays(r.observedAt, now))} days ago — refresh it in Product Research`, impact: "negative", source: src });
  const total = parts.reduce((t, p) => t + p.w, 0);
  const score = total ? Math.round(Math.min(85, (100 * parts.reduce((t, p) => t + p.w * p.v, 0)) / total)) : null;
  if (score !== null && score === 85) reasons.push({ label: "Cap", detail: "Query-level research can't score above 85 on its own", impact: "neutral" });
  const confidence = capConfidence(
    computeConfidence({
      freshnessHours: ageDays(r.observedAt, now) * 24,
      supportingPoints: parts.length + (r.sellerCount !== null ? 1 : 0),
      pointsForFullSupport: 3,
      providerReliability: providerReliability(src) * (stale ? 0.7 : 1),
    }),
    SCOPE_CAP_MEDIUM,
    "Capped at MEDIUM: Product Research covers a search, which may include similar items",
  );
  return { score, reasons, confidence, sold30 };
}

export function ownSalesDemand(o: OwnSalesEvidence, strongSales30: number): { score: number | null; reasons: Reason[] } {
  const reasons: Reason[] = [];
  if (o.units30 === null) {
    reasons.push({ label: "Your sales (Seller Hub)", detail: `${o.unitsTotal} sold between ${o.firstSaleAt.slice(0, 10)} and ${o.lastSaleAt.slice(0, 10)} — the imported data doesn't cover the last 30 days`, impact: "neutral", source: "seller_hub" });
    return { score: null, reasons };
  }
  const score = Math.round(100 * logScale(o.units30, strongSales30));
  reasons.push({ label: "VERIFIED OWN SALES", detail: `${o.units30} sold by you in the last 30 days of your Seller Hub data${o.avgPrice !== null ? ` at ${money(o.avgPrice, o.currency)} on average` : ""}`, impact: o.units30 >= 3 ? "positive" : "negative", source: "seller_hub" });
  reasons.push({ label: "Scope", detail: "Measures YOUR listing, not the whole market", impact: "neutral", source: "seller_hub" });
  return { score, reasons };
}
