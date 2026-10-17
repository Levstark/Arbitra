import { z } from "zod";

/**
 * Browser Companion — capture contract v1 (provider independent).
 *
 * A capture is ONE deliberate, user-initiated snapshot of a page the user is viewing (Amazon
 * product, eBay listing, supplier site, Google Trends, competitor or review page, any shop).
 * It is never official marketplace API data: every field records whether it was DIRECTLY
 * OBSERVED on the page, SUPPLIED/EDITED BY THE USER, or INFERRED (parsed / derived), and the
 * fields that weren't available are listed explicitly — nothing is filled in silently.
 *
 * This module is pure (zod only) so the extension, the Arbitra web forms and the server all
 * validate exactly the same shape.
 */

import { ADAPTER_IDS, CAPTURE_METHODS, FIELD_ORIGINS, PAGE_TYPES, STOCK_STATES, BROWSER_CAPTURE_VERSION } from "./fields";

export * from "./fields";

// ---------------------------------------------------------------------------
// Field schemas
// ---------------------------------------------------------------------------

const str = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => (v ? v : null));
const money = z.number().finite().min(0).max(100_000).nullable().optional().transform((v) => v ?? null);
const count = z.number().int().min(0).max(1_000_000_000).nullable().optional().transform((v) => v ?? null);
const rating = z.number().finite().min(0).max(5).nullable().optional().transform((v) => v ?? null);
const days = z.number().int().min(0).max(365).nullable().optional().transform((v) => v ?? null);
const currency = z.string().regex(/^[A-Z]{3}$/).nullable().optional().transform((v) => v ?? null);
const httpUrl = z
  .string()
  .max(2000)
  .refine((u) => {
    try {
      const p = new URL(u).protocol;
      return p === "https:" || p === "http:";
    } catch {
      return false;
    }
  }, "Only http(s) links")
  .nullable()
  .optional()
  .transform((v) => v ?? null);
const textList = (items: number, max: number) => z.array(z.string().trim().min(1).max(max)).max(items).optional().transform((v) => v ?? []);
const stock = z.enum(STOCK_STATES).nullable().optional().transform((v) => v ?? null);

export const productSchema = z.object({
  title: str(300),
  url: httpUrl,
  /** Any identifier the page shows for the product (generic). */
  productId: str(80),
  asin: z.string().regex(/^[A-Z0-9]{10}$/).nullable().optional().transform((v) => v ?? null),
  itemNumber: str(40),
  sku: str(80),
  gtin: z.string().regex(/^\d{8,14}$/).nullable().optional().transform((v) => v ?? null),
  brand: str(120),
  model: str(120), mpn: str(120), colour: str(80), size: str(80), material: str(120),
  category: str(300),
  imageUrl: httpUrl,
  price: money,
  previousPrice: money,
  currency,
  availability: stock,
  availabilityText: str(200),
  deliveryEstimate: str(200),
  deliveryDaysMin: days,
  deliveryDaysMax: days,
  shippingCost: money,
  seller: str(160),
  sellerRating: str(80),
  reviewCount: count,
  starRating: rating,
  variation: str(200),
  features: textList(12, 300),
  /** A visible public indicator such as "1K+ bought in past month" — text only, never converted into sales. */
  salesIndicator: str(120),
});

export const listingSchema = z.object({
  title: str(300),
  listingId: str(40),
  price: money,
  postage: money,
  currency,
  condition: str(80),
  seller: str(160),
  sellerFeedbackScore: count,
  sellerFeedbackPct: z.number().finite().min(0).max(100).nullable().optional().transform((v) => v ?? null),
  /** Only when the page visibly shows it (e.g. "23 sold"). */
  soldIndicator: str(120),
  soldCount: count,
  availableIndicator: str(120),
});

export const reviewsSchema = z.object({
  averageRating: rating,
  reviewCount: count,
  /** Percent of reviews per star, when visible. */
  distribution: z
    .object({ 5: z.number().min(0).max(100).nullable().optional(), 4: z.number().min(0).max(100).nullable().optional(), 3: z.number().min(0).max(100).nullable().optional(), 2: z.number().min(0).max(100).nullable().optional(), 1: z.number().min(0).max(100).nullable().optional() })
    .partial()
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  /** Review excerpts the user chose to include (no reviewer names). */
  excerpts: textList(10, 500),
  positiveThemes: textList(10, 160),
  complaints: textList(10, 160),
  recurringProblems: textList(10, 160),
});

export const supplierSchema = z.object({
  name: str(120),
  url: httpUrl,
  price: money,
  postage: money,
  currency,
  availability: stock,
  deliveryEstimate: str(200),
  deliveryDaysMax: days,
  variation: str(200),
});

export const trendSchema = z.object({
  query: str(200),
  region: str(60),
  period: str(60),
  values: z
    .array(z.object({ date: z.string().max(40), value: z.number().min(0).max(100).nullable() }))
    .max(500)
    .optional()
    .transform((v) => v ?? []),
  relatedQueries: textList(25, 120),
  relatedTopics: textList(25, 120),
});

/** One row of a public eBay results page, exactly as shown. */
export const resultItemSchema = z.object({
  itemId: z.string().regex(/^\d{9,15}$/).nullable().optional().transform((v) => v ?? null),
  title: z.string().trim().min(1).max(300),
  url: httpUrl,
  price: money,
  postage: money,
  currency,
  condition: str(80),
  seller: str(160),
  sellerFeedbackPct: z.number().finite().min(0).max(100).nullable().optional(),
  sellerFeedbackScore: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  identifiers: z.object({
    brand: z.string().trim().max(120).nullable().optional(),
    model: z.string().trim().max(120).nullable().optional(),
    mpn: z.string().trim().max(120).nullable().optional(),
    gtin: z.string().regex(/^\d{8,14}$/).nullable().optional(),
  }).optional(),
  status: z.enum(["active", "sold", "unsold"]),
  /** Sold / ended date shown on the page (ISO). */
  endedAt: z.string().max(40).refine((s) => !Number.isNaN(Date.parse(s)), "Invalid date").nullable().optional().transform((v) => v ?? null),
  endedText: str(80),
  /** Visible "23 sold" text — a listing's lifetime counter, never a dated sale. */
  quantitySoldText: str(60),
  quantitySold: count,
  bestOffer: z.enum(["none", "available", "accepted"]).optional().transform((v) => v ?? "none"),
  promoted: z.boolean().optional().transform((v) => v ?? false),
  position: z.number().int().min(1).max(10_000).nullable().optional().transform((v) => v ?? null),
});

/** A public eBay search / sold / completed results page (user-initiated capture). */
export const resultsSchema = z.object({
  kind: z.enum(["search", "sold", "completed"]),
  query: str(200),
  filters: z
    .record(z.string().max(40), z.string().max(100))
    .optional()
    .transform((v) => v ?? {})
    .refine((v) => Object.keys(v).length <= 20, "Too many filters"),
  pageNumber: z.number().int().min(1).max(500).nullable().optional().transform((v) => v ?? null),
  totalResults: count,
  sortedByRecent: z.boolean().nullable().optional().transform((v) => v ?? null),
  items: z.array(resultItemSchema).max(240).optional().transform((v) => v ?? []),
});

/**
 * One product on a supplier's public LIST page (Amazon search results or Best Sellers), exactly as
 * shown. A list position, badge or "bought in past month" text is the supplier's own signal — never
 * eBay demand and never dated sales.
 */
export const sourceListItemSchema = z.object({
  asin: z.string().regex(/^[A-Z0-9]{10}$/),
  title: z.string().trim().min(1).max(300),
  url: httpUrl,
  price: money,
  currency,
  rating,
  reviewCount: count,
  rank: z.number().int().min(1).max(10_000).nullable().optional().transform((v) => v ?? null),
  badge: str(60),
  salesIndicator: str(120),
  sponsored: z.boolean().optional().transform((v) => v ?? false),
  imageUrl: httpUrl.nullable().optional().transform((v) => v ?? null),
  position: z.number().int().min(1).max(10_000).nullable().optional().transform((v) => v ?? null),
});

/** A supplier's public list page the user is viewing (user-initiated capture). */
export const sourceListSchema = z.object({
  kind: z.enum(["search", "bestsellers", "new_releases", "movers"]),
  store: str(60),
  query: str(200),
  listName: str(200),
  pageNumber: z.number().int().min(1).max(500).nullable().optional().transform((v) => v ?? null),
  items: z.array(sourceListItemSchema).max(120).optional().transform((v) => v ?? []),
});

export const browserCaptureSchema = z.object({
  contractVersion: z.literal(BROWSER_CAPTURE_VERSION),
  /** Must be literally true — every capture is a deliberate user action. */
  userInitiated: z.literal(true, { message: "Captures must be started by the user" }),
  /** Client-generated id; re-sending the same capture is idempotent. */
  captureId: z.string().uuid(),
  capturedAt: z.string().refine((s) => !Number.isNaN(Date.parse(s)), "Invalid capture time"),
  captureMethod: z.enum(CAPTURE_METHODS),
  adapter: z.object({ id: z.enum(ADAPTER_IDS), version: z.number().int().min(1).max(1000) }),
  pageType: z.enum(PAGE_TYPES),
  source: z.object({ url: z.string().max(2000), domain: z.string().max(253), pageTitle: str(300) }),
  product: productSchema.nullable().optional().transform((v) => v ?? null),
  listing: listingSchema.nullable().optional().transform((v) => v ?? null),
  reviews: reviewsSchema.nullable().optional().transform((v) => v ?? null),
  supplier: supplierSchema.nullable().optional().transform((v) => v ?? null),
  trend: trendSchema.nullable().optional().transform((v) => v ?? null),
  results: resultsSchema.nullable().optional().transform((v) => v ?? null),
  sourceList: sourceListSchema.nullable().optional().transform((v) => v ?? null),
  /** Origin per field path, e.g. { "product.price": "observed", "product.currency": "inferred" }. */
  fieldOrigins: z
    .record(z.string().max(60), z.enum(FIELD_ORIGINS))
    .optional()
    .transform((v) => v ?? {})
    .refine((v) => Object.keys(v).length <= 120, "Too many field origins"),
  /** Field paths the page didn't show (never filled with defaults). */
  unavailable: z.array(z.string().max(60)).max(120).optional().transform((v) => v ?? []),
  /** 0–1 completeness of the core fields for this page type. */
  confidence: z.number().min(0).max(1),
  notes: str(1000),
  options: z
    .object({
      productId: z.string().uuid().nullable().optional(),
      createProduct: z.boolean().optional(),
      addToWatchlist: z.boolean().optional(),
    })
    .optional()
    .transform((v) => v ?? {}),
});

export type BrowserCaptureInput = z.input<typeof browserCaptureSchema>;
export type BrowserCapture = z.output<typeof browserCaptureSchema>;
export type ProductFields = z.output<typeof productSchema>;
export type ListingFields = z.output<typeof listingSchema>;
export type ReviewFields = z.output<typeof reviewsSchema>;
export type SupplierFields = z.output<typeof supplierSchema>;
export type TrendFields = z.output<typeof trendSchema>;
export type ResultsFields = z.output<typeof resultsSchema>;
export type ResultItem = z.output<typeof resultItemSchema>;
export type SourceListFields = z.output<typeof sourceListSchema>;
export type SourceListItem = z.output<typeof sourceListItemSchema>;
