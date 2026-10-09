import type { AmazonMarketplace } from "@/lib/domain/amazon-url";
import type { SourceProduct } from "@/lib/domain/types";
import { sourced, unavailable } from "@/lib/domain/types";
import { ProviderError, type SourceProductProvider } from "../types";

/**
 * Manual (user-supplied) source provider. Used when no Amazon API is configured:
 * the user types the details they can see on the product page, and every value
 * is labelled "User supplied". We never scrape Amazon to fill these in.
 */

export interface ManualProductInput {
  title: string;
  features?: string[];
  price: number | null;
  shipping?: number | null;
  brand?: string | null;
  model?: string | null;
  mpn?: string | null;
  gtin?: string | null;
  category?: string | null;
  imageUrl?: string | null;
  rating?: number | null;
  reviewCount?: number | null;
  prime?: boolean | null;
  availability?: "in_stock" | "limited" | "out_of_stock" | "unknown";
  colour?: string | null;
  size?: string | null;
  packSize?: number | null;
}

export class ManualSourceProvider implements SourceProductProvider {
  readonly info = {
    id: "manual",
    label: "Manual entry",
    source: "user" as const,
    configured: true,
    note: "No Amazon API connected — you enter the product details yourself (labelled “User supplied”).",
  };

  async getProduct(asin: string, marketplace: AmazonMarketplace): Promise<SourceProduct> {
    throw new ProviderError(
      "MANUAL_INPUT_REQUIRED",
      `No Amazon data provider is connected, so product details for ${asin} on ${marketplace.domain} must be entered manually.`,
      "manual",
    );
  }
}

export function productFromManualInput(asin: string, marketplace: AmazonMarketplace, input: ManualProductInput, url: string): SourceProduct {
  const now = new Date().toISOString();
  const specs: Record<string, string> = {};
  if (input.colour) specs["Colour"] = input.colour;
  if (input.size) specs["Size"] = input.size;
  if (input.packSize && input.packSize > 1) specs["Number in pack"] = String(input.packSize);
  return {
    sourceMarketplace: marketplace.code,
    sourceProductId: asin,
    asin,
    url,
    title: input.title.trim(),
    brand: input.brand?.trim() || null,
    model: input.model?.trim() || null,
    mpn: input.mpn?.trim() || null,
    gtin: input.gtin?.replace(/\D/g, "") || null,
    category: input.category?.trim() || null,
    imageUrl: input.imageUrl?.trim() || null,
    price: input.price === null ? unavailable("Not entered") : sourced(input.price, "user", { observedAt: now }),
    shipping: input.shipping === null || input.shipping === undefined ? unavailable("Not entered") : sourced(input.shipping, "user"),
    currency: marketplace.currency,
    prime: input.prime === null || input.prime === undefined ? unavailable("Not entered") : sourced(input.prime, "user"),
    rating: input.rating === null || input.rating === undefined ? unavailable("Not entered") : sourced(input.rating, "user"),
    reviewCount: input.reviewCount === null || input.reviewCount === undefined ? unavailable("Not entered") : sourced(input.reviewCount, "user"),
    availability: sourced(input.availability ?? "unknown", input.availability ? "user" : "unavailable"),
    specs,
    features: input.features ?? [],
    checkedAt: now,
    source: "user",
  };
}
