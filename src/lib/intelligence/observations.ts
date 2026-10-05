import type { DataSource } from "@/lib/domain/types";
import type { Confidence } from "./core";

/**
 * Historical observation model (types only).
 *
 * An observation is a point-in-time record of what Arbitra ACTUALLY saw when it analysed a
 * product. History starts with the first observation Arbitra records — it is never
 * back-filled or invented. Stored in the `product_observations` table (one row per analysis).
 */

export type SalesEvidence = "real" | "observed" | "estimated" | "none";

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
