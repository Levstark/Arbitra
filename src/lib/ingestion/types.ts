import type { DataSource } from "@/lib/domain/types";
import type { Confidence } from "@/lib/intelligence/core";

/**
 * Real Data Ingestion — shared types.
 *
 * Every imported record is normalised into Arbitra's internal commerce schema and carries
 * its provenance: where it came from, how it arrived, when it was imported, WHEN IT WAS
 * OBSERVED (imports are historical, never "live"), a confidence, and a reference back to
 * the original row. Records never contain buyer personal data — the schema has no field
 * for it, and the privacy step strips such columns before anything is normalised.
 */

export type SourceType = "csv" | "xlsx" | "json" | "manual" | "paste" | "clipboard" | "companion";

export const SOURCE_TYPE_LABELS: Record<SourceType, string> = {
  csv: "CSV file",
  xlsx: "Excel file",
  json: "JSON",
  manual: "Entered by you",
  paste: "Pasted text",
  clipboard: "Clipboard",
  companion: "Browser companion capture",
};

export type ImportKind =
  | "seller_hub_orders"
  | "seller_hub_listings"
  | "seller_hub_traffic"
  | "seller_hub_marketing"
  | "product_research"
  | "supplier_products"
  | "google_trends";

export const IMPORT_KINDS: ImportKind[] = ["seller_hub_orders", "seller_hub_listings", "seller_hub_traffic", "seller_hub_marketing", "product_research", "supplier_products", "google_trends"];

export const IMPORT_KIND_LABELS: Record<ImportKind, string> = {
  seller_hub_orders: "Seller Hub orders / transactions report",
  seller_hub_listings: "Seller Hub listings report",
  seller_hub_traffic: "Seller Hub traffic report",
  seller_hub_marketing: "Seller Hub Promoted Listings report",
  product_research: "eBay Product Research capture",
  supplier_products: "Supplier product observations",
  google_trends: "Google Trends export",
};

/** Provenance tag the brief requires for Product Research values. */
export const PRODUCT_RESEARCH_PROVENANCE = "EBAY_PRODUCT_RESEARCH_USER_SUPPLIED";

export const SOURCE_FOR_KIND: Record<ImportKind, DataSource> = {
  seller_hub_orders: "seller_hub",
  seller_hub_listings: "seller_hub",
  seller_hub_traffic: "seller_hub",
  seller_hub_marketing: "seller_hub",
  product_research: "ebay_product_research",
  supplier_products: "supplier_observation",
  google_trends: "google_trends",
};

export interface RawRef {
  fileName: string | null;
  /** 1-based row number in the original file (null for manual entry). */
  row: number | null;
  /** Hash of the original file contents (identifies the upload, not its content). */
  fileHash: string | null;
}

export interface Provenance {
  source: DataSource;
  /** Free-text provenance label, e.g. EBAY_PRODUCT_RESEARCH_USER_SUPPLIED or "Seller Hub orders report". */
  label: string;
  sourceType: SourceType;
  importedAt: string;
  /** When the data was true (sale date, report period end, capture time) — never the import time by default. */
  observedAt: string;
  /** 0–1 */
  confidence: number;
  rawRef: RawRef | null;
  /** Imports are historical snapshots, never live data. */
  historical: true;
}

export interface OwnSaleRecord {
  kind: "own_sale";
  dedupeKey: string;
  itemId: string | null;
  sku: string | null;
  title: string;
  quantity: number;
  /** Item price per unit (excluding postage). */
  unitPrice: number | null;
  postageCharged: number | null;
  /** What the buyer paid in total for this line (item + postage), as reported. */
  totalPrice: number | null;
  /** eBay selling fees for this line, when the report includes them. */
  ebayFees: number | null;
  /** Promoted Listings fees for this line, when the report includes them. */
  adFees: number | null;
  soldViaPromoted: boolean | null;
  currency: string;
  saleDate: string;
  variation: string | null;
  /** "Sales record N" — the seller's own record number, to find the order in Seller Hub. Never the eBay order number or buyer details. */
  orderRef?: string | null;
  /** When the report says the order was dispatched (date only; tracking numbers are stripped). */
  dispatchedAt?: string | null;
  provenance: Provenance;
}

export interface OwnListingRecord {
  kind: "own_listing";
  dedupeKey: string;
  itemId: string;
  sku: string | null;
  title: string;
  price: number | null;
  currency: string;
  quantityAvailable: number | null;
  quantitySold: number | null;
  watchers: number | null;
  status: "active" | "ended" | "unsold" | null;
  startDate: string | null;
  categoryName: string | null;
  impressions: number | null;
  pageViews: number | null;
  /** % */
  clickThroughPct: number | null;
  /** % — quantity sold ÷ page views, as eBay reports it. */
  salesConversionPct: number | null;
  promotedStatus: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  provenance: Provenance;
}

export interface AdStatRecord {
  kind: "ad_stat";
  dedupeKey: string;
  itemId: string | null;
  title: string | null;
  campaign: string | null;
  impressions: number | null;
  clicks: number | null;
  soldQuantity: number | null;
  /** Revenue attributed to the ads. */
  salesAmount: number | null;
  adFees: number | null;
  adRatePct: number | null;
  currency: string;
  periodStart: string | null;
  periodEnd: string | null;
  provenance: Provenance;
}

export type Trend = "up" | "down" | "flat";

export interface ResearchRecord {
  kind: "product_research";
  dedupeKey: string;
  query: string;
  marketplace: string;
  periodLabel: string | null;
  periodDays: number | null;
  avgSoldPrice: number | null;
  soldPriceMin: number | null;
  soldPriceMax: number | null;
  /** % (eBay's figure — can exceed 100). */
  sellThroughPct: number | null;
  totalSold: number | null;
  sellerCount: number | null;
  avgShipping: number | null;
  freeShippingPct: number | null;
  trend: Trend | null;
  filters: string | null;
  notes: string | null;
  currency: string;
  productId: string | null;
  provenance: Provenance;
}

export type StockStatus = "in_stock" | "low_stock" | "out_of_stock" | "unknown";

export interface SupplierRecord {
  kind: "supplier_product";
  dedupeKey: string;
  supplier: string;
  productUrl: string | null;
  supplierRef: string | null;
  title: string;
  price: number | null;
  postage: number | null;
  currency: string;
  deliveryEstimate: string | null;
  deliveryDaysMin: number | null;
  deliveryDaysMax: number | null;
  stockStatus: StockStatus;
  variation: string | null;
  brand: string | null;
  attributes: Record<string, string>;
  productId: string | null;
  provenance: Provenance;
}

export interface TrendPoint {
  date: string;
  /** 0–100 Google Trends relative interest; null for "<1" style values below reporting threshold. */
  value: number | null;
}

export type TrendDirection = "rising" | "falling" | "flat" | "insufficient";

export interface TrendRecord {
  kind: "trend";
  dedupeKey: string;
  keyword: string;
  geo: string | null;
  dateFrom: string;
  dateTo: string;
  points: TrendPoint[];
  direction: TrendDirection;
  /** % change between the first and last quarter of the series (null when insufficient). */
  changePct: number | null;
  relatedTerms: string[];
  productId: string | null;
  provenance: Provenance;
}

export type NormalizedRecord = OwnSaleRecord | OwnListingRecord | AdStatRecord | ResearchRecord | SupplierRecord | TrendRecord;

export type IssueCode =
  | "MALFORMED"
  | "COLUMN_MISMATCH"
  | "MISSING_REQUIRED"
  | "INVALID_DATE"
  | "FUTURE_DATE"
  | "IMPOSSIBLE_VALUE"
  | "INCONSISTENT_CURRENCY"
  | "DUPLICATE_ROW"
  | "DUPLICATE_OBSERVATION"
  | "STALE"
  | "NOT_A_SALE"
  | "UNMAPPED";

export interface RowIssue {
  /** 1-based row in the original file; null for file-level issues. */
  row: number | null;
  severity: "error" | "warning";
  code: IssueCode;
  message: string;
}

export interface ImportSummary {
  kind: ImportKind;
  sourceType: SourceType;
  fileName: string | null;
  rowsTotal: number;
  rowsImported: number;
  rowsSkipped: number;
  duplicates: number;
  /** Plain-English warnings for the summary (deduplicated). */
  warnings: string[];
  /** Row-level issues (capped). */
  issues: RowIssue[];
  /** Header names removed because they held buyer personal data. */
  piiColumnsRemoved: string[];
  /** Columns that weren't recognised (ignored, not stored). */
  ignoredColumns: string[];
  periodStart: string | null;
  periodEnd: string | null;
  currency: string | null;
  stale: boolean;
  confidence: Confidence;
}

export interface Detection {
  kind: ImportKind | null;
  /** 0–1 share of the kind's signature headers found. */
  score: number;
  headerRow: number;
  matched: string[];
  /** Runner-up kinds with their scores (for a "Did you mean…" choice). */
  alternatives: Array<{ kind: ImportKind; score: number }>;
}

export interface ProcessedImport {
  kind: ImportKind;
  sourceType: SourceType;
  fileName: string | null;
  fileHash: string | null;
  records: NormalizedRecord[];
  summary: ImportSummary;
  detection: Detection | null;
}
