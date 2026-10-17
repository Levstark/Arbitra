/**
 * Market intelligence — shared types and plain-language labels.
 *
 * Everything here describes what Arbitra has ACTUALLY observed on public eBay pages the user
 * chose to capture (plus their own sales and imported Product Research). It is never complete
 * eBay market coverage, and missing evidence is never treated as zero.
 */

export const PERIODS = ["7d", "30d", "3m", "6m", "1y"] as const;
export type Period = (typeof PERIODS)[number];
export const PERIOD_DAYS: Record<Period, number> = { "7d": 7, "30d": 30, "3m": 90, "6m": 180, "1y": 365 };
export const PERIOD_LABELS: Record<Period, string> = { "7d": "7D", "30d": "30D", "3m": "3M", "6m": "6M", "1y": "1Y" };
export const PERIOD_LONG: Record<Period, string> = { "7d": "last 7 days", "30d": "last 30 days", "3m": "last 3 months", "6m": "last 6 months", "1y": "last 12 months" };
export const DEFAULT_PERIOD: Period = "30d";

export function parsePeriod(v: unknown): Period {
  const s = typeof v === "string" ? v.toLowerCase() : "";
  return (PERIODS as readonly string[]).includes(s) ? (s as Period) : DEFAULT_PERIOD;
}

// ---------------------------------------------------------------------------
// Product identity
// ---------------------------------------------------------------------------

export type MatchClass = "EXACT" | "STRONG" | "POSSIBLE" | "WEAK" | "NONE";
export const MATCH_CLASS_LABELS: Record<MatchClass, string> = { EXACT: "EXACT MATCH", STRONG: "STRONG MATCH", POSSIBLE: "POSSIBLE MATCH", WEAK: "WEAK MATCH", NONE: "NOT A MATCH" };
export const MATCH_CLASS_ORDER: MatchClass[] = ["NONE", "WEAK", "POSSIBLE", "STRONG", "EXACT"];
/** Only these count as the same product in demand, price and competition statistics. */
export const SAME_PRODUCT: ReadonlySet<MatchClass> = new Set<MatchClass>(["EXACT", "STRONG"]);
export const isSameProduct = (c: MatchClass | null | undefined) => Boolean(c && SAME_PRODUCT.has(c));

// ---------------------------------------------------------------------------
// Observations
// ---------------------------------------------------------------------------

/** What kind of public page a snapshot came from. */
export type SnapshotKind = "search" | "sold" | "completed" | "listing";
export type RowStatus = "active" | "sold" | "unsold";
export type BestOffer = "none" | "available" | "accepted";

/** One captured results page (or single listing page). */
export interface MarketSnapshot {
  id: string;
  capturedAt: string;
  kind: SnapshotKind;
  query: string | null;
  pageNumber: number | null;
  /** The page's visible "N results" figure, when shown. */
  totalResults: number | null;
  /** Result rows on the page (all rows, matched or not). */
  rowsOnPage: number;
  /** True when the URL asked for most-recent-first; null when unknown (the engine checks the dates). */
  sortedByRecent: boolean | null;
  currency: string | null;
}

/** One result row (or listing) as the page showed it, with its identity match to the product. */
export interface MarketRow {
  id?: string;
  snapshotId: string;
  itemId: string | null;
  title: string;
  price: number | null;
  postage: number | null;
  currency: string | null;
  condition: string | null;
  seller: string | null;
  status: RowStatus;
  /** Sold / ended date shown on the page (ISO). */
  endedAt: string | null;
  /** Visible "23 sold" text parsed to a number — a listing's lifetime counter, not a dated sale. */
  quantitySold: number | null;
  bestOffer: BestOffer;
  promoted: boolean;
  position: number | null;
  observedAt: string;
  matchClass: MatchClass;
  matchScore: number;
}

export type QualityCode =
  | "NON_GBP"
  | "MALFORMED_PRICE"
  | "FUTURE_DATE"
  | "STALE_DATE"
  | "DUPLICATE_ROW"
  | "DUPLICATE_SNAPSHOT"
  | "BEST_OFFER_PRICE"
  | "OUTLIER_PRICE"
  | "NOT_SAME_PRODUCT";

export interface QualityIssue {
  code: QualityCode;
  count: number;
  detail: string;
}

/** A deduplicated, dated sale seen on an eBay sold-results page. */
export interface SoldEvent {
  key: string;
  itemId: string | null;
  endedAt: string;
  /** Item price; null when it can't be trusted (Best Offer accepted, malformed, other currency). */
  price: number | null;
  postage: number | null;
  /** price + postage when both are known (postage 0 when shown free). */
  total: number | null;
  bestOffer: BestOffer;
  seller: string | null;
  matchClass: MatchClass;
  firstSeenAt: string;
}

/** A deduplicated active listing (latest sighting). */
export interface ActiveListing {
  key: string;
  itemId: string | null;
  title: string;
  price: number | null;
  postage: number | null;
  total: number | null;
  seller: string | null;
  promoted: boolean;
  matchClass: MatchClass;
  lastSeenAt: string;
  quantitySold: number | null;
}

// ---------------------------------------------------------------------------
// Levels shown to the user (never "UNKNOWN": missing evidence says why and what fills it)
// ---------------------------------------------------------------------------

export type DemandLevel = "VERY_HIGH" | "HIGH" | "MODERATE" | "LOW" | "VERY_LOW";
export const DEMAND_LABELS: Record<DemandLevel, string> = { VERY_HIGH: "VERY HIGH", HIGH: "HIGH", MODERATE: "MODERATE", LOW: "LOW", VERY_LOW: "VERY LOW" };
export const DEMAND_ORDER: DemandLevel[] = ["VERY_LOW", "LOW", "MODERATE", "HIGH", "VERY_HIGH"];

export type TrendLevel = "RISING_FAST" | "RISING" | "STABLE" | "DECLINING" | "DECLINING_FAST";
export const TREND_LABELS: Record<TrendLevel, string> = { RISING_FAST: "RISING FAST", RISING: "RISING", STABLE: "STABLE", DECLINING: "DECLINING", DECLINING_FAST: "DECLINING FAST" };
export const TREND_ARROWS: Record<TrendLevel, string> = { RISING_FAST: "↑↑", RISING: "↑", STABLE: "→", DECLINING: "↓", DECLINING_FAST: "↓↓" };

export type CompetitionLevel = "LOW" | "MODERATE" | "HIGH" | "VERY_HIGH";
export const COMPETITION_LABELS: Record<CompetitionLevel, string> = { LOW: "LOW", MODERATE: "MODERATE", HIGH: "HIGH", VERY_HIGH: "VERY HIGH" };

export type EvidenceLevel = "STRONG" | "MODERATE" | "WEAK" | "RESEARCH_REQUIRED";
export const EVIDENCE_LABELS: Record<EvidenceLevel, string> = { STRONG: "STRONG", MODERATE: "MODERATE", WEAK: "WEAK", RESEARCH_REQUIRED: "RESEARCH REQUIRED" };

/** Why a value isn't shown — always one of these, never "unknown". */
export type GapReason = "NEEDS_MARKET_DATA" | "NOT_MEASURED_YET" | "NO_HISTORY_YET" | "WAITING_FOR_MARKET_DATA" | "RESEARCH_REQUIRED" | "NOT_ENOUGH_COMPARABLES" | "STALE_MARKET_DATA";
export const GAP_LABELS: Record<GapReason, string> = {
  NEEDS_MARKET_DATA: "NEEDS MARKET DATA",
  NOT_MEASURED_YET: "NOT MEASURED YET",
  NO_HISTORY_YET: "NO HISTORY YET",
  WAITING_FOR_MARKET_DATA: "WAITING FOR MARKET DATA",
  RESEARCH_REQUIRED: "RESEARCH REQUIRED",
  NOT_ENOUGH_COMPARABLES: "BUILDING MARKET BENCHMARK",
  STALE_MARKET_DATA: "STALE — REFRESH MARKET DATA",
};

/**
 * Active listings count as CURRENT competition only when seen this recently. Older sightings are
 * history (they may have ended or changed price) and never stand in for today's market.
 */
export const CURRENT_ACTIVE_MAX_DAYS = 7;

/** Where a figure came from, in plain words. */
export type EvidenceScope = "product" | "own" | "search" | "asking";
export const SCOPE_LABELS: Record<EvidenceScope, string> = {
  product: "sold results matched to this product",
  own: "your own sales",
  search: "eBay Product Research for a search (may include similar items)",
  asking: "asking prices of active listings (not sold prices)",
};

/** eBay's sold-results search shows roughly the last 90 days of ended listings. */
export const EBAY_SOLD_LOOKBACK_DAYS = 90;
