import type { AmazonMarketplace } from "@/lib/domain/amazon-url";
import type { SourceProduct } from "@/lib/domain/types";
import { sourced, unavailable } from "@/lib/domain/types";
import { TtlCache, httpJson } from "../http";
import { ProviderError, type SourceProductProvider } from "../types";

/**
 * Keepa adapter — a licensed third-party Amazon data provider (paid API key).
 * Docs: https://keepa.com/#!api   Request: GET https://api.keepa.com/product?key=…&domain=2&asin=…&stats=1&rating=1
 *
 * Keepa prices are integers in the smallest currency unit; -1 means "no offer".
 * `stats.current` follows Keepa's csv type indices:
 *   0 AMAZON · 1 NEW (3rd party) · 10 NEW_FBA · 16 RATING (×10) · 17 COUNT_REVIEWS · 18 BUY_BOX_SHIPPING
 * Verify the index list against Keepa's current "Product Object" documentation when you subscribe.
 */

const IDX = { AMAZON: 0, NEW: 1, NEW_FBA: 10, RATING: 16, COUNT_REVIEWS: 17, BUY_BOX_SHIPPING: 18 } as const;
const cache = new TtlCache<SourceProduct>(30 * 60_000);

interface KeepaProduct {
  asin: string;
  title?: string;
  brand?: string;
  model?: string;
  partNumber?: string;
  eanList?: string[];
  upcList?: string[];
  imagesCSV?: string;
  images?: Array<{ l?: string; m?: string }>;
  categoryTree?: Array<{ name?: string }>;
  features?: string[];
  color?: string;
  size?: string;
  numberOfItems?: number;
  availabilityAmazon?: number;
  lastUpdate?: number;
  stats?: { current?: number[]; buyBoxPrice?: number; buyBoxShipping?: number };
}

const keepaMinutesToIso = (m?: number) => (m && m > 0 ? new Date((m + 21_564_000) * 60_000).toISOString() : new Date().toISOString());
const price = (v: number | undefined) => (v === undefined || v < 0 ? null : v / 100);

export class KeepaProvider implements SourceProductProvider {
  readonly info;
  constructor(private apiKey: string) {
    this.info = {
      id: "keepa",
      label: "Keepa (licensed Amazon data)",
      source: "keepa" as const,
      configured: !!apiKey,
      note: "Paid third-party provider. Provides prices, identifiers, rating and review counts.",
    };
  }

  async getProduct(asin: string, marketplace: AmazonMarketplace): Promise<SourceProduct> {
    const key = `${marketplace.keepaDomainId}:${asin}`;
    const hit = cache.get(key);
    if (hit) return { ...hit, price: { ...hit.price, source: "cached" } };
    const params = new URLSearchParams({ key: this.apiKey, domain: String(marketplace.keepaDomainId), asin, stats: "1", rating: "1", history: "0" });
    const res = await httpJson<{ products?: KeepaProduct[]; error?: { message?: string } }>(`https://api.keepa.com/product?${params}`, {
      provider: "keepa",
      service: "Keepa",
      timeoutMs: 25_000,
    });
    const p = res.products?.[0];
    if (!p || !p.title) throw new ProviderError("NOT_FOUND", `Keepa has no data for ${asin} on ${marketplace.domain}.`, "keepa");
    const cur = p.stats?.current ?? [];
    const buyBox = price(p.stats?.buyBoxPrice);
    const amazonPrice = price(cur[IDX.AMAZON]);
    const newPrice = price(cur[IDX.NEW]);
    const best = buyBox ?? amazonPrice ?? newPrice;
    const checkedAt = keepaMinutesToIso(p.lastUpdate);
    const rating = cur[IDX.RATING] !== undefined && cur[IDX.RATING] > 0 ? cur[IDX.RATING] / 10 : null;
    const reviews = cur[IDX.COUNT_REVIEWS] !== undefined && cur[IDX.COUNT_REVIEWS] >= 0 ? cur[IDX.COUNT_REVIEWS] : null;
    const image = p.images?.[0]?.l ?? p.imagesCSV?.split(",")[0];
    const specs: Record<string, string> = {};
    if (p.color) specs["Colour"] = p.color;
    if (p.size) specs["Size"] = p.size;
    if (p.numberOfItems && p.numberOfItems > 1) specs["Number in pack"] = String(p.numberOfItems);
    const product: SourceProduct = {
      sourceMarketplace: marketplace.code,
      sourceProductId: p.asin,
      asin: p.asin,
      url: `https://www.${marketplace.domain}/dp/${p.asin}`,
      title: p.title,
      brand: p.brand ?? null,
      model: p.model ?? null,
      mpn: p.partNumber ?? p.model ?? null,
      gtin: p.eanList?.[0] ?? p.upcList?.[0] ?? null,
      category: p.categoryTree?.at(-1)?.name ?? null,
      imageUrl: image ? `https://m.media-amazon.com/images/I/${image}` : null,
      price: best !== null ? sourced(best, "keepa", { observedAt: checkedAt }) : unavailable("No current offer on Amazon"),
      shipping: price(p.stats?.buyBoxShipping) !== null ? sourced(price(p.stats?.buyBoxShipping)!, "keepa") : unavailable(),
      currency: marketplace.currency,
      prime: unavailable("Prime status not provided"),
      rating: sourced(rating, "keepa"),
      reviewCount: sourced(reviews, "keepa"),
      availability: sourced(
        p.availabilityAmazon === 0 ? "in_stock" : best !== null ? "in_stock" : p.availabilityAmazon === -1 ? "out_of_stock" : "unknown",
        "keepa",
      ),
      specs,
      features: p.features ?? [],
      checkedAt,
      source: "keepa",
    };
    cache.set(key, product);
    return product;
  }
}
