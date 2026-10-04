import type { AmazonMarketplace } from "@/lib/domain/amazon-url";
import type {
  DataSource,
  ListingSales,
  MarketplaceCode,
  MarketplaceListing,
  SourceProduct,
} from "@/lib/domain/types";

/**
 * Provider adapter contracts.
 *
 * Every external data source sits behind one of these interfaces, so swapping
 * the demo provider for the eBay Browse API, or Amazon's Creators API for Keepa
 * or a future licensed feed, never touches the services or the UI.
 */

export type ProviderErrorCode =
  | "NOT_CONFIGURED" // credentials missing
  | "AUTH_FAILED" // invalid / expired OAuth credentials
  | "ACCESS_DENIED" // credentials valid but the account isn't allowed (e.g. Creators API eligibility)
  | "RATE_LIMITED"
  | "NOT_FOUND"
  | "UNAVAILABLE" // provider down / network error
  | "BAD_RESPONSE" // provider replied with something we couldn't understand
  | "MANUAL_INPUT_REQUIRED"; // no automatic source configured; user must enter details

export class ProviderError extends Error {
  constructor(
    public code: ProviderErrorCode,
    message: string,
    public provider: string,
    public retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export interface ProviderInfo {
  id: string;
  label: string;
  source: DataSource;
  configured: boolean;
  /** Human-readable note shown in Settings → Data sources. */
  note?: string;
}

// ---------------------------------------------------------------------------
// Source products (supplier side — Amazon)
// ---------------------------------------------------------------------------

export interface SourceProductProvider {
  readonly info: ProviderInfo;
  getProduct(asin: string, marketplace: AmazonMarketplace): Promise<SourceProduct>;
  /** Keyword search of the supplier catalogue (used by Exact Product Match / Alternative Finder). */
  searchProducts?(query: string, marketplace: AmazonMarketplace, limit?: number): Promise<SourceProduct[]>;
}

// ---------------------------------------------------------------------------
// Marketplace (eBay)
// ---------------------------------------------------------------------------

export interface MarketplaceSearchOptions {
  limit?: number;
  offset?: number;
  gtin?: string | null;
  categoryId?: string | null;
  sellers?: string[];
  minPrice?: number | null;
  maxPrice?: number | null;
  condition?: "new" | "any";
  /** Only items located in the marketplace's own country. */
  domesticOnly?: boolean;
}

export interface MarketplaceSearchResult {
  listings: MarketplaceListing[];
  total: number | null;
  warnings: string[];
}

export interface SellerSummary {
  username: string;
  feedbackScore: number | null;
  feedbackPercentage: number | null;
  topRated: boolean | null;
  accountType: string | null;
}

export interface MarketplaceProvider {
  readonly info: ProviderInfo;
  readonly marketplace: MarketplaceCode;
  search(query: string, options?: MarketplaceSearchOptions): Promise<MarketplaceSearchResult>;
  /** Full item detail (brand, MPN, GTIN, item specifics, lifetime sold quantity). */
  getListing(listingId: string): Promise<MarketplaceListing | null>;
  /** Batch item detail when the provider supports it (eBay getItems: ≤ 20 per call). Missing items are absent. */
  getListings?(listingIds: string[]): Promise<Map<string, MarketplaceListing>>;
  /** Active listings from one seller. Some providers need a keyword or category to scope the search. */
  searchBySeller(
    username: string,
    options?: { keyword?: string | null; categoryId?: string | null; limit?: number },
  ): Promise<MarketplaceSearchResult & { seller: SellerSummary | null }>;
  /** Category list for discovery (top level). */
  listCategories?(): Promise<Array<{ id: string; name: string }>>;
}

// ---------------------------------------------------------------------------
// Sales data
// ---------------------------------------------------------------------------

export interface SalesDataProvider {
  readonly info: ProviderInfo;
  /**
   * Return sales for whichever listings this provider has data for.
   * Listings it knows nothing about must be omitted (never zero-filled).
   */
  getListingSales(listings: MarketplaceListing[]): Promise<Map<string, ListingSales>>;
}

export interface ProviderSet {
  mode: "demo" | "live";
  source: SourceProductProvider;
  marketplace: MarketplaceProvider;
  sales: SalesDataProvider[];
  warnings: string[];
}
