import type { DataSource } from "@/lib/domain/types";
import type { Confidence } from "./core";

/**
 * Historical observation model (types only).
 *
 * An observation is a point-in-time record of what Arbitra ACTUALLY saw when it analysed a
 * product. History starts with the first observation Arbitra records — it is never
 * back-filled or invented. Stored in the `product_observations` table (one row per analysis).
 */

/** Strongest sold-data evidence behind an observation: reported sold history (real), the user's own verified
 * Seller Hub sales (own_sales), eBay Product Research values the user supplied (research), Arbitra's own
 * observed counters, a labelled estimate, or none. */
export type SalesEvidence = "real" | "own_sales" | "research" | "observed" | "estimated" | "none";

export interface ProductObservation {
  /** Database id once stored. */
  id?: string;
  productId: string;
  /** ISO timestamp of the analysis this observation came from. */
  observedAt: string;
  isDemo: boolean;
  /** Dominant marketplace data source of the analysis (ebay_api, demo…). */
  dataSource: DataSource;

  supplierPrice: number | null;
  supplierPriceSource: DataSource | null;
  /** Competitor (closely matched) total prices incl. postage. */
  marketMedianPrice: number | null;
  marketLowestPrice: number | null;
  marketHighestPrice: number | null;
  /** Matched competitor listings (role = competitor). */
  competitorCount: number | null;
  uniqueSellers: number | null;
  similarCount: number | null;
  /** Marketplace listing ids of the competitor set (for additions/removals). */
  competitorListingIds: string[];
  /** Opaque seller keys (sellers.id UUIDs) of the competitor set — never usernames. */
  competitorSellerKeys: string[];

  marginPct: number | null;
  netProfit: number | null;
  matchConfidence: number | null;
  /** 0–100 */
  dataConfidence: number | null;

  opportunityScore: number | null;
  demandScore: number | null;
  competitionScore: number | null;
  profitabilityScore: number | null;
  riskScore: number | null;
  momentumScore: number | null;
  classification: string | null;
  salesEvidence: SalesEvidence;

  // Imported evidence (Real Data Ingestion). Optional: older observations don't have them.
  /** eBay Product Research sell-through % (user supplied). */
  sellThroughPct?: number | null;
  /** eBay Product Research total sellers for the query (user supplied). */
  researchSellerCount?: number | null;
  researchAvgSoldPrice?: number | null;
  /** Latest Google Trends value (0–100, relative search interest — not sales). */
  searchInterest?: number | null;
  /** Supplier stock status from the latest supplier observation. */
  stockStatus?: string | null;
  /** Evidence badges behind this observation (e.g. EBAY_PRODUCT_RESEARCH, SUPPLIER_OBSERVATION). */
  evidenceSources?: string[];
  /** Review strength observed on the product page (browser companion). */
  reviewRating?: number | null;
  reviewCount?: number | null;
  /** What created the observation: a product analysis or a data import/capture. */
  trigger?: "analysis" | "import";
}

// ---------------------------------------------------------------------------
// Signals (section 17)
// ---------------------------------------------------------------------------

export const SIGNAL_TYPES = [
  "COMPETITION_DROP",
  "COMPETITION_SPIKE",
  "SUPPLIER_PRICE_DROP",
  "SUPPLIER_PRICE_INCREASE",
  "MARGIN_EXPANSION",
  "MARGIN_COMPRESSION",
  "PRICE_ANOMALY",
  "MATCH_CONFIDENCE_DROP",
  "SEASONAL_WINDOW_OPENING",
  "SEASONAL_WINDOW_CLOSING",
  "SELL_THROUGH_RISE",
  "SELL_THROUGH_DROP",
  "SEARCH_INTEREST_RISE",
  "SEARCH_INTEREST_DROP",
  "STOCK_OUT",
  "BACK_IN_STOCK",
] as const;

export type SignalType = (typeof SIGNAL_TYPES)[number];

export type SignalSeverity = "positive" | "info" | "warning" | "critical";

export interface Signal {
  type: SignalType;
  severity: SignalSeverity;
  productId: string;
  /** Stable key for idempotent storage: same product + type + observation (+ event) → same key. */
  key: string;
  /** ISO time the signal was detected (the newer observation's time). */
  detectedAt: string;
  fromObservedAt: string | null;
  toObservedAt: string;
  title: string;
  detail: string;
  before: number | null;
  after: number | null;
  /** after − before (absolute; percentage points for margins). */
  change: number | null;
  /** Relative change in % when meaningful. */
  changePct: number | null;
  /** Seasonal event id for seasonal signals. */
  eventId?: string | null;
  evidence: string[];
  confidence: Confidence;
  isDemo: boolean;
}
