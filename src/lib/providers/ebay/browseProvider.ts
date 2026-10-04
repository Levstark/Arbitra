import type { Currency, ListingCondition, MarketplaceCode, MarketplaceListing } from "@/lib/domain/types";
import { CURRENCY_FOR_MARKETPLACE } from "@/lib/domain/settings";
import { TtlCache, httpJson } from "../http";
import {
  ProviderError,
  type MarketplaceProvider,
  type MarketplaceSearchOptions,
  type MarketplaceSearchResult,
  type SellerSummary,
} from "../types";
import { EBAY_SCOPES, ebayApiBase, getEbayAppToken, invalidateEbayToken, type EbayCredentials } from "./oauth";

/**
 * eBay Browse API adapter (official, active listings).
 * Spec: https://developer.ebay.com/api-docs/buy/browse/static/overview.html
 *
 *   GET /buy/browse/v1/item_summary/search   q | gtin | category_ids, filter, limit ≤ 200, offset ≤ 9999
 *   GET /buy/browse/v1/item/{item_id}         brand, mpn, gtin, localizedAspects, estimatedAvailabilities
 *
 * What the Browse API does NOT provide: historical sold data or per-period sales.
 * The item detail exposes `estimatedSoldQuantity` (lifetime, multi-quantity listings),
 * which we snapshot over time to build our own observed sales — see salesProvider.ts.
 */

interface EbayMoney {
  value?: string;
  currency?: string;
}

interface EbayItemSummary {
  itemId: string;
  legacyItemId?: string;
  title: string;
  image?: { imageUrl?: string };
  thumbnailImages?: Array<{ imageUrl?: string }>;
  price?: EbayMoney;
  seller?: { username?: string; feedbackPercentage?: string; feedbackScore?: number; sellerAccountType?: string };
  condition?: string;
  conditionId?: string;
  shippingOptions?: Array<{ shippingCostType?: string; shippingCost?: EbayMoney }>;
  itemWebUrl?: string;
  categories?: Array<{ categoryId?: string; categoryName?: string }>;
  buyingOptions?: string[];
  itemCreationDate?: string;
  epid?: string;
  gtin?: string;
  mpn?: string;
  brand?: string;
  color?: string;
  size?: string;
  topRatedBuyingExperience?: boolean;
  itemGroupType?: string;
  itemGroupHref?: string;
  estimatedAvailabilities?: Array<{ estimatedSoldQuantity?: number; estimatedAvailableQuantity?: number }>;
}

interface EbayItemDetail extends EbayItemSummary {
  localizedAspects?: Array<{ name?: string; value?: string }>;
  categoryPath?: string;
  categoryId?: string;
  primaryItemGroup?: unknown;
}

const searchCache = new TtlCache<MarketplaceSearchResult>(10 * 60_000);
const itemCache = new TtlCache<MarketplaceListing | null>(30 * 60_000, 2000);
const categoryCache = new TtlCache<Array<{ id: string; name: string }>>(24 * 3_600_000, 20);

const COUNTRY: Record<MarketplaceCode, string> = {
  EBAY_GB: "GB",
  EBAY_US: "US",
  EBAY_DE: "DE",
  EBAY_FR: "FR",
  EBAY_IT: "IT",
  EBAY_ES: "ES",
  EBAY_CA: "CA",
  EBAY_AU: "AU",
};

function mapCondition(condition?: string, conditionId?: string): ListingCondition {
  const id = Number(conditionId);
  if (id >= 1000 && id < 2000) return "new";
  if (id >= 2000 && id < 3000) return "refurbished";
  if (id >= 3000 && id < 7000) return "used";
  if (id === 7000) return "for_parts";
  const c = (condition ?? "").toLowerCase();
  if (c.includes("new")) return "new";
  if (c.includes("refurb")) return "refurbished";
  if (c.includes("part")) return "for_parts";
  if (c.includes("used") || c.includes("pre-owned")) return "used";
  return "unknown";
}

function shippingCost(item: EbayItemSummary): number | null {
  const opts = item.shippingOptions ?? [];
  if (!opts.length) return null;
  const costs = opts
    .map((o) => (o.shippingCostType === "CALCULATED" && !o.shippingCost ? null : Number(o.shippingCost?.value ?? (o.shippingCostType === "FREE" ? 0 : NaN))))
    .filter((n): n is number => n !== null && Number.isFinite(n));
  return costs.length ? Math.min(...costs) : null;
}

export class EbayBrowseProvider implements MarketplaceProvider {
  readonly info;
  constructor(
    private creds: EbayCredentials,
    readonly marketplace: MarketplaceCode = "EBAY_GB",
  ) {
    this.info = {
      id: "ebay-browse",
      label: `eBay Browse API (${creds.environment})`,
      source: "ebay_api" as const,
      configured: !!(creds.clientId && creds.clientSecret),
      note: "Official eBay API: active listings, prices, sellers, item specifics. No historical sold data.",
    };
  }

  private get base() {
    return `${ebayApiBase(this.creds.environment)}/buy/browse/v1`;
  }

  private async call<T>(path: string, retry = true): Promise<T> {
    const token = await getEbayAppToken(this.creds, EBAY_SCOPES.public);
    try {
      return await httpJson<T>(`${this.base}${path}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          "X-EBAY-C-MARKETPLACE-ID": this.marketplace,
          "X-EBAY-C-ENDUSERCTX": `contextualLocation=${encodeURIComponent(`country=${COUNTRY[this.marketplace]}`)}`,
          Accept: "application/json",
        },
        provider: "ebay",
        service: "eBay",
      });
    } catch (err) {
      // Expired/revoked token: refresh once.
      if (retry && err instanceof ProviderError && err.code === "AUTH_FAILED") {
        invalidateEbayToken(this.creds, EBAY_SCOPES.public);
        return this.call<T>(path, false);
      }
      throw err;
    }
  }

  private toListing(item: EbayItemDetail): MarketplaceListing {
    const currency = (item.price?.currency as Currency) ?? CURRENCY_FOR_MARKETPLACE[this.marketplace];
    const aspects: Record<string, string> = {};
    for (const a of item.localizedAspects ?? []) if (a.name && a.value) aspects[a.name] = a.value;
    const avail = item.estimatedAvailabilities?.[0];
    const fb = item.seller?.feedbackPercentage !== undefined ? Number(item.seller.feedbackPercentage) : null;
    return {
      marketplace: this.marketplace,
      listingId: item.itemId,
      legacyItemId: item.legacyItemId ?? item.itemId.split("|")[1] ?? null,
      title: item.title,
      price: Number(item.price?.value ?? NaN),
      shipping: shippingCost(item),
      currency,
      url: item.itemWebUrl ?? "",
      imageUrl: item.image?.imageUrl ?? item.thumbnailImages?.[0]?.imageUrl ?? null,
      condition: mapCondition(item.condition, item.conditionId),
      brand: item.brand ?? aspects["Brand"] ?? null,
      mpn: item.mpn ?? aspects["MPN"] ?? null,
      gtin: item.gtin ?? aspects["EAN"] ?? aspects["UPC"] ?? null,
      color: item.color ?? aspects["Colour"] ?? aspects["Color"] ?? null,
      size: item.size ?? aspects["Size"] ?? null,
      aspects,
      categoryId: item.categoryId ?? item.categories?.[0]?.categoryId ?? null,
      categoryName: item.categories?.[0]?.categoryName ?? item.categoryPath?.split("|").at(-1) ?? null,
      itemCreationDate: item.itemCreationDate ?? null,
      buyingOptions: item.buyingOptions ?? [],
      seller: {
        username: item.seller?.username ?? "unknown",
        feedbackScore: item.seller?.feedbackScore ?? null,
        feedbackPercentage: fb !== null && Number.isFinite(fb) ? fb : null,
        topRated: item.topRatedBuyingExperience ?? null,
        accountType: item.seller?.sellerAccountType ?? null,
      },
      lifetimeSoldQuantity: avail?.estimatedSoldQuantity ?? null,
      availableQuantity: avail?.estimatedAvailableQuantity ?? null,
      multiVariation: !!item.itemGroupType || !!item.itemGroupHref,
      source: "ebay_api",
      fetchedAt: new Date().toISOString(),
    };
  }

  private buildFilter(o: MarketplaceSearchOptions): string | null {
    const parts: string[] = [];
    if (o.condition !== "any") parts.push("conditions:{NEW}");
    parts.push("buyingOptions:{FIXED_PRICE}");
    if (o.minPrice != null || o.maxPrice != null) {
      parts.push(`price:[${o.minPrice ?? ""}..${o.maxPrice ?? ""}]`);
      parts.push(`priceCurrency:${CURRENCY_FOR_MARKETPLACE[this.marketplace]}`);
    }
    if (o.sellers?.length) parts.push(`sellers:{${o.sellers.map((s) => s.replace(/[{}|,]/g, "")).join("|")}}`);
    if (o.domesticOnly) parts.push(`itemLocationCountry:${COUNTRY[this.marketplace]}`);
    return parts.length ? parts.join(",") : null;
  }

  async search(query: string, options: MarketplaceSearchOptions = {}): Promise<MarketplaceSearchResult> {
    const params = new URLSearchParams();
    if (options.gtin) params.set("gtin", options.gtin.replace(/\D/g, ""));
    else if (query.trim()) params.set("q", query.trim().slice(0, 100));
    if (options.categoryId) params.set("category_ids", options.categoryId);
    if (!params.has("q") && !params.has("gtin") && !params.has("category_ids")) {
      throw new ProviderError("BAD_RESPONSE", "An eBay search needs keywords, a barcode or a category.", "ebay");
    }
    params.set("limit", String(Math.min(200, Math.max(1, options.limit ?? 50))));
    if (options.offset) params.set("offset", String(Math.min(9999, options.offset)));
    const filter = this.buildFilter(options);
    if (filter) params.set("filter", filter);

    const key = `${this.marketplace}:${params.toString()}`;
    const cached = searchCache.get(key);
    if (cached) return cached;

    const res = await this.call<{ total?: number; itemSummaries?: EbayItemSummary[]; warnings?: Array<{ message?: string }> }>(
      `/item_summary/search?${params.toString()}`,
    );
    const result: MarketplaceSearchResult = {
      listings: (res.itemSummaries ?? []).map((i) => this.toListing(i)).filter((l) => Number.isFinite(l.price)),
      total: res.total ?? null,
      warnings: (res.warnings ?? []).map((w) => w.message ?? "").filter(Boolean),
    };
    searchCache.set(key, result);
    return result;
  }

  async getListing(listingId: string): Promise<MarketplaceListing | null> {
    const key = `${this.marketplace}:${listingId}`;
    const cached = itemCache.get(key);
    if (cached !== undefined) return cached;
    try {
      const item = await this.call<EbayItemDetail>(`/item/${encodeURIComponent(listingId)}`);
      const listing = this.toListing(item);
      itemCache.set(key, listing);
      return listing;
    } catch (err) {
      if (err instanceof ProviderError && err.code === "NOT_FOUND") {
        itemCache.set(key, null);
        return null;
      }
      throw err;
    }
  }

  async listCategories(): Promise<Array<{ id: string; name: string }>> {
    const key = this.marketplace;
    const cached = categoryCache.get(key);
    if (cached) return cached;
    const token = await getEbayAppToken(this.creds, EBAY_SCOPES.public);
    const base = `${ebayApiBase(this.creds.environment)}/commerce/taxonomy/v1`;
    const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
    const tree = await httpJson<{ categoryTreeId: string }>(`${base}/get_default_category_tree_id?marketplace_id=${this.marketplace}`, {
      headers,
      provider: "ebay",
      service: "eBay Taxonomy",
    });
    const full = await httpJson<{
      rootCategoryNode?: { childCategoryTreeNodes?: Array<{ category?: { categoryId?: string; categoryName?: string } }> };
    }>(`${base}/category_tree/${tree.categoryTreeId}`, { headers, provider: "ebay", service: "eBay Taxonomy", timeoutMs: 30_000 });
    const cats = (full.rootCategoryNode?.childCategoryTreeNodes ?? [])
      .map((n) => ({ id: n.category?.categoryId ?? "", name: n.category?.categoryName ?? "" }))
      .filter((c) => c.id && c.name);
    categoryCache.set(key, cats);
    return cats;
  }

  async searchBySeller(username: string, options: { keyword?: string | null; categoryId?: string | null; limit?: number } = {}) {
    const limit = options.limit ?? 200;
    const warnings: string[] = [];
    let listings: MarketplaceListing[] = [];
    let total: number | null = null;
    if (options.keyword || options.categoryId) {
      const r = await this.search(options.keyword ?? "", { sellers: [username], categoryId: options.categoryId, limit: Math.min(200, limit) });
      listings = r.listings;
      total = r.total;
      warnings.push(...r.warnings);
    } else {
      // The Browse API needs a keyword or category alongside a seller filter, so walk the top-level categories.
      const cats = await this.listCategories();
      warnings.push(`Scanned ${cats.length} top-level categories (one API call each). Add a keyword to narrow the search and save API calls.`);
      const seen = new Set<string>();
      for (let i = 0; i < cats.length && listings.length < limit; i += 4) {
        const batch = cats.slice(i, i + 4);
        const results = await Promise.allSettled(batch.map((c) => this.search("", { sellers: [username], categoryId: c.id, limit: 200 })));
        for (const r of results) {
          if (r.status !== "fulfilled") continue;
          total = (total ?? 0) + (r.value.total ?? 0);
          for (const l of r.value.listings) {
            if (!seen.has(l.listingId)) {
              seen.add(l.listingId);
              listings.push(l);
            }
          }
        }
      }
    }
    const first = listings[0];
    const seller: SellerSummary | null = first
      ? {
          username: first.seller.username,
          feedbackScore: first.seller.feedbackScore,
          feedbackPercentage: first.seller.feedbackPercentage,
          topRated: first.seller.topRated,
          accountType: first.seller.accountType,
        }
      : null;
    if (!listings.length) warnings.push(`No active listings found for seller "${username}". Check the username (it's case-sensitive on some marketplaces).`);
    return { listings: listings.slice(0, limit), total, warnings, seller };
  }
}
