import { canonicalProductUrl, productAsin } from "@/lib/domain/product-identity";
import { runAnalysis, type AnalysisResult } from "@/lib/domain/analysis";
import { buildQueryPlan } from "@/lib/domain/query-builder";
import type { ResearchSettings } from "@/lib/domain/settings";
import type { PricePoint } from "@/lib/domain/price-history";
import { sourced, unavailable, type Currency, type SourceProduct } from "@/lib/domain/types";
import { fnv1a64 } from "./text";
import type { SupplierRecord } from "./types";

/**
 * Provider-independent products (Real Data Ingestion).
 *
 * Without marketplace API access every analysed product would be demo data. A supplier product
 * the user captured is real, so it can become a NON-demo product: the analysis runs with no
 * marketplace candidates (none are invented) and the user's imported evidence — Product
 * Research, own sales, Google Trends — drives the intelligence scores.
 */

export const CAPTURE_MARKETPLACE = "SUPPLIER_CAPTURE";


/** Stable product id for a captured supplier product (ASIN/SKU when present, else the URL or title). */
export function captureProductId(r: Pick<SupplierRecord, "supplier" | "supplierRef" | "productUrl" | "title">): string {
  if (r.supplierRef) return `${r.supplier.toLowerCase().replace(/[^a-z0-9]+/g, "-")}:${r.supplierRef.toUpperCase()}`;
  return `cap-${fnv1a64((r.productUrl ?? `${r.supplier}|${r.title}`).toLowerCase())}`;
}

/** Extra product facts a browser capture can add (observed on the page; never invented). */
export interface CaptureExtras {
  model?: string | null; mpn?: string | null; colour?: string | null; size?: string | null; material?: string | null;
  imageUrl?: string | null;
  category?: string | null;
  starRating?: number | null;
  reviewCount?: number | null;
  features?: string[];
  gtin?: string | null;
}

export function productFromSupplierCapture(r: SupplierRecord, observedAt: string, extras: CaptureExtras = {}): SourceProduct {
  const observed = "browser_observed" as const;

  const supplierSource = "supplier_observation" as const;
  const stock = r.stockStatus === "in_stock" ? "in_stock" : r.stockStatus === "low_stock" ? "limited" : r.stockStatus === "out_of_stock" ? "out_of_stock" : "unknown";
  const specs: Record<string, string> = { ...r.attributes };
  if (r.variation) specs["Variation"] = r.variation;
  for (const [key, value] of [["Colour", extras.colour], ["Size", extras.size], ["Material", extras.material]]) if (key && value) specs[key] = value;
  return {
    sourceMarketplace: CAPTURE_MARKETPLACE,
    sourceProductId: captureProductId(r),
    asin: productAsin(r.supplierRef, r.productUrl),
    url: r.productUrl ? canonicalProductUrl(r.productUrl) : "",
    title: r.title,
    brand: r.brand,
    model: extras.model ?? r.attributes.Model ?? null,
    mpn: extras.mpn ?? r.attributes.MPN ?? null,
    gtin: extras.gtin ?? null,
    category: extras.category ?? r.attributes.Category ?? null,
    imageUrl: extras.imageUrl && /^https?:\/\//.test(extras.imageUrl) ? extras.imageUrl : null,
    price: r.price === null ? unavailable("No price in the capture") : sourced(r.price, supplierSource, { note: `Captured from ${r.supplier}` }),
    shipping: r.postage === null ? unavailable("Postage not captured") : sourced(r.postage, supplierSource),
    currency: (r.currency || "GBP") as Currency,
    prime: unavailable(),
    rating: extras.starRating === null || extras.starRating === undefined ? unavailable() : sourced(extras.starRating, observed),
    reviewCount: extras.reviewCount === null || extras.reviewCount === undefined ? unavailable() : sourced(extras.reviewCount, observed),
    availability: r.stockStatus === "unknown" ? unavailable("Stock not captured") : sourced(stock, supplierSource),
    specs,
    features: (extras.features ?? []).slice(0, 12),
    checkedAt: observedAt,
    source: supplierSource,
  };
}

/** Run the standard analysis for a captured product with NO marketplace candidates (none are invented). */
export function analysisFromCapture(product: SourceProduct, settings: ResearchSettings, priceHistory: PricePoint[], now: Date, overrides?: { supplierPrice?: number | null; targetSalePrice?: number | null }): AnalysisResult {
  const result = runAnalysis({
    product,
    queryPlan: buildQueryPlan({ title: product.title, brand: product.brand }),
    candidates: [],
    salesByListing: new Map(),
    priceHistory,
    settings,
    overrides,
    now,
  });
  result.notes.unshift("Created from your supplier capture — no marketplace API is connected, so no eBay listings were searched. Import eBay Product Research for this product to measure demand and competition.");
  return result;
}
