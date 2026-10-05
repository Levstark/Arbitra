/**
 * Core domain types shared by providers, services and the UI.
 *
 * Golden rule: a number we cannot back with a real source is `null`
 * (rendered as "Data unavailable"), never a guess. Estimates are allowed only
 * when they are labelled `estimated` and carry a confidence.
 */

export const DATA_SOURCES = [
  "ebay_api", // eBay Browse API (official, live)
  "ebay_insights", // eBay Marketplace Insights API (official, restricted access)
  "amazon_api", // Amazon Creators API (official)
  "keepa", // Keepa (licensed third-party provider)
  "user", // Typed in by the user
  "csv_import", // Imported by the user from a CSV file
  "seller_hub", // The user's own eBay Seller Hub report (orders, listings, traffic, marketing)
  "ebay_product_research", // Values the user copied from eBay Seller Hub Product Research
  "supplier_observation", // A supplier product page the user captured (price, stock, delivery)
  "google_trends", // Google Trends search interest the user exported/captured — never sales
  "browser_observed", // Seen on a page the user was viewing and captured with the Arbitra companion — not API data
  "observed", // Our own repeated observations (snapshots we captured)
  "estimated", // Derived estimate — always shown with a confidence
  "cached", // Re-used result from an earlier fetch
  "demo", // Development demo provider — never real marketplace data
  "unavailable", // No source could provide this value
] as const;

export type DataSource = (typeof DATA_SOURCES)[number];

export const SOURCE_LABELS: Record<DataSource, string> = {
  ebay_api: "eBay API",
  ebay_insights: "eBay Insights API",
  amazon_api: "Amazon API",
  keepa: "Keepa",
  user: "User supplied",
  csv_import: "CSV import",
  seller_hub: "Seller Hub report",
  ebay_product_research: "eBay Product Research",
  supplier_observation: "Supplier observation",
  google_trends: "Google Trends",
  browser_observed: "Observed in your browser",
  observed: "Observed by us",
  estimated: "Estimated",
  cached: "Cached data",
  demo: "Demo data",
  unavailable: "Data unavailable",
};

/**
 * The five kinds of data the UI must always distinguish:
 *   REAL        official APIs (eBay, Amazon, Keepa) or data the user supplied/imported
 *   OBSERVED    our own repeated snapshots (e.g. eBay's lifetime sold counter over time)
 *   ESTIMATED   derived estimates, always with a confidence
 *   DEMO        generated sample data — never real
 *   UNAVAILABLE no source could provide it (never shown as zero)
 */
export type DataKind = "REAL" | "OBSERVED" | "ESTIMATED" | "DEMO" | "UNAVAILABLE";

export function dataKind(source: DataSource): DataKind {
  if (source === "observed") return "OBSERVED";
  if (source === "estimated") return "ESTIMATED";
  if (source === "demo") return "DEMO";
  if (source === "unavailable") return "UNAVAILABLE";
  return "REAL";
}

/** Sources that report real, per-period sold history (as opposed to observed counters or estimates). */
export const SOLD_HISTORY_SOURCES: DataSource[] = ["ebay_insights", "csv_import"];

/** A value together with where it came from. `value: null` = unavailable. */
export interface Sourced<T> {
  value: T | null;
  source: DataSource;
  /** 0–1. Required for `estimated`; optional otherwise. */
  confidence?: number;
  note?: string;
  observedAt?: string;
}

export function sourced<T>(
  value: T | null | undefined,
  source: DataSource,
  extra: Omit<Sourced<T>, "value" | "source"> = {},
): Sourced<T> {
  if (value === null || value === undefined || (typeof value === "number" && !Number.isFinite(value))) {
    return { value: null, source: "unavailable", ...("note" in extra ? { note: extra.note } : {}) };
  }
  return { value, source, ...extra };
}

export function unavailable<T>(note?: string): Sourced<T> {
  return note ? { value: null, source: "unavailable", note } : { value: null, source: "unavailable" };
}

/** True when the value is real marketplace/user data rather than demo/estimate. */
export function isActualSource(source: DataSource): boolean {
  return ["ebay_api", "ebay_insights", "amazon_api", "keepa", "user", "csv_import", "seller_hub", "ebay_product_research", "supplier_observation", "browser_observed", "observed", "cached"].includes(
    source,
  );
}

export type MarketplaceCode = "EBAY_GB" | "EBAY_US" | "EBAY_DE" | "EBAY_FR" | "EBAY_IT" | "EBAY_ES" | "EBAY_CA" | "EBAY_AU";

export type Currency = "GBP" | "USD" | "EUR" | "CAD" | "AUD";

export interface Money {
  amount: number;
  currency: Currency;
}

/** A product at the supplier (e.g. Amazon). */
export interface SourceProduct {
  sourceMarketplace: string; // e.g. AMAZON_UK
  sourceProductId: string; // ASIN for Amazon
  asin: string | null;
  url: string;
  title: string;
  brand: string | null;
  model: string | null;
  mpn: string | null;
  gtin: string | null;
  category: string | null;
  imageUrl: string | null;
  price: Sourced<number>;
  shipping: Sourced<number>;
  currency: Currency;
  prime: Sourced<boolean>;
  rating: Sourced<number>;
  reviewCount: Sourced<number>;
  availability: Sourced<"in_stock" | "limited" | "out_of_stock" | "unknown">;
  specs: Record<string, string>;
  features: string[];
  checkedAt: string;
  source: DataSource;
}

export type ListingCondition = "new" | "used" | "refurbished" | "for_parts" | "unknown";

/** A marketplace listing (e.g. eBay) as returned by a marketplace provider. */
export interface MarketplaceListing {
  marketplace: MarketplaceCode;
  listingId: string;
  legacyItemId: string | null;
  title: string;
  price: number;
  shipping: number | null; // null = unknown shipping cost
  currency: Currency;
  url: string;
  imageUrl: string | null;
  /** Every image URL the marketplace returned (primary first). */
  images?: string[];
  condition: ListingCondition;
  /** The marketplace's own condition text, e.g. "New other (see details)". */
  conditionLabel?: string | null;
  brand: string | null;
  mpn: string | null;
  gtin: string | null;
  /** All barcodes tied to the item (listing GTIN + catalogue product GTINs + EAN/UPC/ISBN aspects). */
  gtins?: string[];
  color: string | null;
  size: string | null;
  material?: string | null;
  aspects: Record<string, string>;
  categoryId: string | null;
  categoryName: string | null;
  categoryPath?: string | null;
  itemCreationDate: string | null;
  buyingOptions: string[];
  itemLocationCountry?: string | null;
  /** eBay catalogue product id, when the listing is linked to one. */
  epid?: string | null;
  seller: {
    /** Empty string when the marketplace didn't return a seller. */
    username: string;
    /** eBay's immutable user id (Browse getItem only) — used to honour account-deletion notices. */
    userId?: string | null;
    feedbackScore: number | null;
    feedbackPercentage: number | null;
    topRated: boolean | null;
    accountType: string | null;
  };
  /** Lifetime quantity sold, when the marketplace reports it (eBay `estimatedSoldQuantity`). */
  lifetimeSoldQuantity: number | null;
  availableQuantity: number | null;
  multiVariation: boolean;
  source: DataSource;
  fetchedAt: string;
}

export const SALES_WINDOWS = [1, 3, 7, 14, 30, 60, 90] as const;
export type SalesWindow = (typeof SALES_WINDOWS)[number];

/** Sales for one listing, per look-back window. */
export interface ListingSales {
  listingId: string;
  windows: Partial<Record<SalesWindow, number>>;
  lastSoldAt: string | null;
  source: DataSource;
  /** 0–1: how much we trust these numbers. Actual data ≈ 0.9+, estimates lower. */
  confidence: number;
  method:
    | "insights_api" // official sold data
    | "csv_import"
    | "snapshot_delta" // difference between two of our own snapshots
    | "lifetime_average" // lifetime sold ÷ listing age (estimate)
    | "demo"
    | "none";
  note?: string;
}

export interface SalesSummary {
  windows: Record<SalesWindow, Sourced<number>>;
  lastSoldAt: Sourced<string>;
  daysSinceLastSale: Sourced<number>;
  averageDailySales: Sourced<number>;
  isEstimated: boolean;
  source: DataSource;
  confidence: number;
  listingsWithData: number;
  method: ListingSales["method"] | "mixed";
  notes: string[];
}
