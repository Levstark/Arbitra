import type { Currency, MarketplaceCode } from "./types";

/**
 * User-configurable research settings. Everything that is a judgement call
 * (thresholds, weights, fee assumptions) lives here so the user can change it.
 */

export interface FeeSettings {
  sellerType: "business" | "private";
  /** eBay final value fee for the category, % of the total sale (item + postage). */
  finalValueFeePct: number;
  /** eBay per-order fee for orders up to `perOrderThreshold`. */
  perOrderFeeSmall: number;
  /** eBay per-order fee for orders above `perOrderThreshold`. */
  perOrderFeeLarge: number;
  perOrderThreshold: number;
  /** eBay regulatory operating fee, % of the total sale. */
  regulatoryFeePct: number;
  /** Promoted Listings ad rate, % of the total sale (0 = not promoting). */
  promotedListingPct: number;
  vatRegistered: boolean;
  vatRatePct: number;
  /** eBay fees are quoted ex-VAT; non-VAT-registered sellers pay the VAT on top and can't reclaim it. */
  applyVatToFees: boolean;
  /** VAT-registered only: can you reclaim VAT on the supplier purchase? */
  supplierVatReclaimable: boolean;
  /** Fixed extra cost per order (packaging, returns allowance, software…). */
  otherCostsPerOrder: number;
  /**
   * What you pay to post one order to the buyer. `null` = not set — profit is then shown as an
   * estimate that EXCLUDES postage, never silently as if postage were free. Enter 0 only when a
   * wholesale supplier ships directly to your buyer.
   */
  postageCostPerOrder: number | null;
}

export interface ScoringWeights {
  demand: number;
  competition: number;
  profit: number;
  risk: number;
}

export interface RatioThresholds {
  veryStrong: number; // ≥ this: very strong demand relative to competition
  healthy: number;
  moderate: number;
  crowded: number; // below this: potentially oversaturated
}

export interface ResearchSettings {
  ebayMarketplace: MarketplaceCode;
  currency: Currency;
  minSellingPrice: number;
  minProfit: number;
  minMarginPct: number;
  maxCompetitors: number;
  minSales: number;
  salesPeriodDays: 7 | 30 | 60 | 90;
  /** Listings at/above this match confidence count as direct competitors. */
  competitorMatchThreshold: number;
  /** Listings at/above this (and below competitor threshold) count as similar products. */
  similarMatchThreshold: number;
  weights: ScoringWeights;
  ratioThresholds: RatioThresholds;
  /** Below this data confidence the verdict is INSUFFICIENT DATA. */
  minDataConfidence: number;
  /** At or below this many 30-day sales (with reliable data) the verdict is LOW DEMAND. */
  lowDemandMaxSales30: number;
  /** OVERSATURATED requires at least this many direct competitors. */
  oversaturatedMinCompetitors: number;
  /** Reference volumes that count as "strong" demand (used to scale the demand score). */
  strongSales30: number;
  strongSales7: number;
  /**
   * Whether you have eBay Product Research (Seller Hub). When false, importing it is never offered as
   * a normal next step — it stays under Advanced data. Matched public eBay captures don't need it.
   */
  productResearchAvailable: boolean;
  fees: FeeSettings;
}

export const DEFAULT_FEES: FeeSettings = {
  sellerType: "business",
  // eBay UK business sellers: most categories sit around 12.9% (+ per-order fee). Check your category.
  finalValueFeePct: 12.9,
  perOrderFeeSmall: 0.3,
  perOrderFeeLarge: 0.4,
  perOrderThreshold: 10,
  regulatoryFeePct: 0.35,
  promotedListingPct: 0,
  vatRegistered: false,
  vatRatePct: 20,
  applyVatToFees: true,
  supplierVatReclaimable: false,
  otherCostsPerOrder: 0,
  postageCostPerOrder: null,
};

export const PRIVATE_SELLER_FEES: Partial<FeeSettings> = {
  sellerType: "private",
  finalValueFeePct: 0,
  perOrderFeeSmall: 0,
  perOrderFeeLarge: 0,
  regulatoryFeePct: 0,
};

export const DEFAULT_SETTINGS: ResearchSettings = {
  ebayMarketplace: "EBAY_GB",
  currency: "GBP",
  minSellingPrice: 20,
  minProfit: 3,
  minMarginPct: 15,
  maxCompetitors: 15,
  minSales: 3,
  salesPeriodDays: 30,
  competitorMatchThreshold: 75,
  similarMatchThreshold: 40,
  weights: { demand: 35, competition: 25, profit: 25, risk: 15 },
  ratioThresholds: { veryStrong: 3, healthy: 1.5, moderate: 0.75, crowded: 0.3 },
  minDataConfidence: 45,
  lowDemandMaxSales30: 2,
  oversaturatedMinCompetitors: 5,
  strongSales30: 30,
  strongSales7: 8,
  productResearchAvailable: false,
  fees: DEFAULT_FEES,
};

/** Merge stored (possibly partial / older-version) settings over the defaults. */
export function resolveSettings(stored: unknown): ResearchSettings {
  const s = (stored && typeof stored === "object" ? stored : {}) as Partial<ResearchSettings>;
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    weights: { ...DEFAULT_SETTINGS.weights, ...(s.weights ?? {}) },
    ratioThresholds: { ...DEFAULT_SETTINGS.ratioThresholds, ...(s.ratioThresholds ?? {}) },
    fees: { ...DEFAULT_FEES, ...(s.fees ?? {}) },
  };
}

export const CURRENCY_FOR_MARKETPLACE: Record<MarketplaceCode, Currency> = {
  EBAY_GB: "GBP",
  EBAY_US: "USD",
  EBAY_DE: "EUR",
  EBAY_FR: "EUR",
  EBAY_IT: "EUR",
  EBAY_ES: "EUR",
  EBAY_CA: "CAD",
  EBAY_AU: "AUD",
};

export const EBAY_DOMAINS: Record<MarketplaceCode, string> = {
  EBAY_GB: "ebay.co.uk",
  EBAY_US: "ebay.com",
  EBAY_DE: "ebay.de",
  EBAY_FR: "ebay.fr",
  EBAY_IT: "ebay.it",
  EBAY_ES: "ebay.es",
  EBAY_CA: "ebay.ca",
  EBAY_AU: "ebay.com.au",
};

export const MARKETPLACE_LABELS: Record<MarketplaceCode, string> = {
  EBAY_GB: "eBay UK",
  EBAY_US: "eBay US",
  EBAY_DE: "eBay Germany",
  EBAY_FR: "eBay France",
  EBAY_IT: "eBay Italy",
  EBAY_ES: "eBay Spain",
  EBAY_CA: "eBay Canada",
  EBAY_AU: "eBay Australia",
};
