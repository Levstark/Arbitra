/**
 * Browser Companion — zod-free field constants and helpers (shared by the injected page
 * script, the extension popup, the web forms and the server). The zod schemas live in
 * contract.ts, which re-exports everything here.
 */

export const BROWSER_CAPTURE_VERSION = 1 as const;

/** How a single field got its value. */
export const FIELD_ORIGINS = ["observed", "user_supplied", "inferred"] as const;
export type FieldOrigin = (typeof FIELD_ORIGINS)[number];

/** Provenance categories shown across Arbitra (never "official API" for browser data). */
export type ProvenanceCategory = "DIRECTLY_OBSERVED" | "USER_SUPPLIED" | "INFERRED" | "IMPORTED" | "OWN_STORE_VERIFIED";
export const PROVENANCE_CATEGORY_LABELS: Record<ProvenanceCategory, string> = {
  DIRECTLY_OBSERVED: "DIRECTLY OBSERVED",
  USER_SUPPLIED: "USER SUPPLIED",
  INFERRED: "INFERRED",
  IMPORTED: "IMPORTED",
  OWN_STORE_VERIFIED: "OWN STORE VERIFIED DATA",
};
export const ORIGIN_CATEGORY: Record<FieldOrigin, ProvenanceCategory> = { observed: "DIRECTLY_OBSERVED", user_supplied: "USER_SUPPLIED", inferred: "INFERRED" };

export const CAPTURE_METHODS = ["page_adapter", "user_selection", "manual_entry", "paste"] as const;
export type CaptureMethod = (typeof CAPTURE_METHODS)[number];

export const PAGE_TYPES = ["product", "listing", "reviews", "supplier", "trend", "generic", "search_results", "source_list"] as const;
export type PageType = (typeof PAGE_TYPES)[number];

export const ADAPTER_IDS = ["amazon", "amazon_list", "ebay_listing", "ebay_search", "google_trends", "generic", "manual"] as const;
export type AdapterId = (typeof ADAPTER_IDS)[number];

export const STOCK_STATES = ["in_stock", "low_stock", "out_of_stock", "unknown"] as const;
export type StockState = (typeof STOCK_STATES)[number];

/** Core fields per page type (drive the completeness score and the "missing" list). */
export const CORE_FIELDS: Record<PageType, string[]> = {
  product: ["product.title", "product.price", "product.currency", "product.availability", "product.deliveryEstimate", "product.starRating", "product.reviewCount", "product.seller"],
  supplier: ["product.title", "product.price", "product.currency", "product.availability", "product.deliveryEstimate", "product.shippingCost"],
  listing: ["listing.title", "listing.price", "listing.postage", "listing.condition", "listing.seller", "listing.listingId"],
  reviews: ["reviews.averageRating", "reviews.reviewCount", "reviews.distribution"],
  trend: ["trend.query", "trend.region", "trend.period", "trend.values"],
  generic: ["product.title", "product.price", "product.currency"],
  search_results: ["results.query", "results.items", "results.totalResults"],
  source_list: ["sourceList.items", "sourceList.listName"],
};

export const FIELD_LABELS: Record<string, string> = {
  "product.title": "Title",
  "product.price": "Price",
  "product.previousPrice": "Previous price",
  "product.currency": "Currency",
  "product.availability": "Availability",
  "product.deliveryEstimate": "Delivery estimate",
  "product.shippingCost": "Shipping cost",
  "product.seller": "Seller",
  "product.starRating": "Star rating",
  "product.reviewCount": "Review count",
  "product.asin": "ASIN",
  "product.brand": "Brand",
  "product.model": "Model", "product.mpn": "MPN", "product.colour": "Colour", "product.size": "Size", "product.material": "Material",
  "product.category": "Category",
  "product.imageUrl": "Image",
  "product.variation": "Variation",
  "product.sellerRating": "Seller rating",
  "product.gtin": "GTIN / EAN",
  "product.sku": "SKU / product ID",
  "product.salesIndicator": "Visible sales indicator",
  "reviews.excerpts": "Review excerpts",
  "listing.soldIndicator": "Sold indicator",
  "supplier.name": "Supplier",
  "listing.title": "Listing title",
  "listing.price": "Listed price",
  "listing.postage": "Postage",
  "listing.condition": "Condition",
  "listing.seller": "Seller",
  "listing.listingId": "Item number",
  "reviews.averageRating": "Average rating",
  "reviews.reviewCount": "Review count",
  "reviews.distribution": "Rating distribution",
  "trend.query": "Search term",
  "trend.region": "Region",
  "trend.period": "Period",
  "trend.values": "Trend values",
  "results.query": "Search term",
  "results.items": "Result rows",
  "results.totalResults": "Number of results",
  "sourceList.items": "Products on the list",
  "sourceList.listName": "List name",
};

const isPresent = (v: unknown) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0) && !(typeof v === "object" && !Array.isArray(v) && Object.values(v as object).every((x) => x === null || x === undefined));

/** Read a "section.field" path from a capture-like object. */
export function fieldValue(capture: Partial<Record<"product" | "listing" | "reviews" | "supplier" | "trend" | "results" | "sourceList", Record<string, unknown> | null>>, path: string): unknown {
  const [section, field] = path.split(".") as [keyof typeof capture, string];
  return capture[section]?.[field] ?? null;
}

/** Missing core fields and a 0–1 completeness score for a page type. */
export function completeness(capture: Parameters<typeof fieldValue>[0], pageType: PageType): { missing: string[]; confidence: number } {
  const core = CORE_FIELDS[pageType];
  const missing = core.filter((p) => !isPresent(fieldValue(capture, p)));
  return { missing, confidence: Math.round(((core.length - missing.length) / core.length) * 100) / 100 };
}

/** Summary category for a capture: observed unless most present fields were typed in by the user. */
export function captureCategory(method: CaptureMethod, origins: Record<string, FieldOrigin>): ProvenanceCategory {
  if (method === "manual_entry" || method === "paste") return "USER_SUPPLIED";
  const vals = Object.values(origins);
  if (!vals.length) return "DIRECTLY_OBSERVED";
  const user = vals.filter((o) => o === "user_supplied").length;
  return user > vals.length / 2 ? "USER_SUPPLIED" : "DIRECTLY_OBSERVED";
}
