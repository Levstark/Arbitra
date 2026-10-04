import type { MarketplaceCode, MarketplaceListing } from "@/lib/domain/types";
import { isValidGtin } from "@/lib/domain/text";
import { TtlCache } from "../http";
import { ProviderError, type MarketplaceProvider, type MarketplaceSearchOptions, type MarketplaceSearchResult, type SellerSummary } from "../types";
import { BROWSE_LIMITS, EBAY_MARKETPLACES } from "./config";
import { EbayClient } from "./client";
import { ebayHealth, type EbayHealth } from "./health";
import type { EbayHttpDeps } from "./http";
import type { EbayCredentials } from "./oauth";
import { parseEbayItem, parseSearchResponse, type EbayItemDetail, type EbaySearchResponse, type ParseContext } from "./parse";

/**
 * EbayProvider — the only place Arbitra talks to eBay's Browse API (official, active listings).
 *
 *   searchKeyword(q)        GET /buy/browse/v1/item_summary/search?q=…        (one page)
 *   searchByGtin(gtin)      GET /buy/browse/v1/item_summary/search?gtin=…     (UPC / EAN / ISBN; never combined with q)
 *   searchPages(q, {max})   walks offset/limit pages (offset is a multiple of limit; ≤ 10,000 results)
 *   getListing(id)          GET /buy/browse/v1/item/{item_id}                 (aspects, GTIN/MPN, seller userId, lifetime sold)
 *   getListings(ids)        GET /buy/browse/v1/item/?item_ids=…               (batches of ≤ 20)
 *   searchBySeller(user)    seller filter (+ keyword/category, or a walk over top-level categories)
 *   listCategories()        Taxonomy API top-level categories
 *   health()                integration health (no secrets)
 *
 * The Browse API has NO historical sold data. getItem's estimatedSoldQuantity is eBay's lifetime
 * counter for the listing; we keep it as official data and only turn it into period sales through
 * our own repeated observations (salesProvider.ts). Results are cached (search 10 min, items 30 min).
 */

const searchCache = new TtlCache<MarketplaceSearchResult>(10 * 60_000, 500);
const itemCache = new TtlCache<MarketplaceListing | null>(30 * 60_000, 3000);
const categoryCache = new TtlCache<Array<{ id: string; name: string }>>(24 * 3_600_000, 20);

export interface EbayProviderOptions {
  deliveryPostcode?: string | null;
  deps?: EbayHttpDeps;
}

export interface PagedSearchOptions extends MarketplaceSearchOptions {
  /** Stop after this many listings (default 200, hard cap 10,000). */
  maxResults?: number;
  /** Page size, 1–200 (default 200 for paging). */
  pageSize?: number;
}

export interface PagedSearchResult extends MarketplaceSearchResult {
  pagesFetched: number;
  truncated: boolean;
}

/** Clamp to eBay's rules: limit 1–200; offset a multiple of limit, ≤ 9,999, offset+limit ≤ 10,000. */
export function pageParams(limit?: number, offset?: number): { limit: number; offset: number } {
  const l = Math.min(BROWSE_LIMITS.maxLimit, Math.max(1, Math.floor(limit ?? BROWSE_LIMITS.defaultLimit)));
  let o = Math.max(0, Math.floor(offset ?? 0));
  o = Math.floor(o / l) * l;
  while (o > 0 && (o > BROWSE_LIMITS.maxOffset || o + l > BROWSE_LIMITS.maxResults)) o -= l;
  return { limit: l, offset: o };
}

export function cleanQuery(q: string): string {
  return q.replace(/\*/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

export class EbayProvider implements MarketplaceProvider {
  readonly info;
  private client: EbayClient;

  constructor(
    private creds: EbayCredentials,
    readonly marketplace: MarketplaceCode = "EBAY_GB",
    opts: EbayProviderOptions = {},
  ) {
    this.client = new EbayClient({ credentials: creds, marketplace, deliveryPostcode: opts.deliveryPostcode, deps: opts.deps });
    this.info = {
      id: "ebay-browse",
      label: `eBay Browse API (${creds.environment})`,
      source: "ebay_api" as const,
      configured: !!(creds.clientId && creds.clientSecret),
      note: "Official eBay API: active listings, prices, postage, sellers and item specifics. No historical sold data.",
    };
  }

  private get ctx(): ParseContext {
    return { marketplace: this.marketplace, environment: this.creds.environment };
  }

  private cacheKey(kind: string, rest: string) {
    return `${this.creds.environment}:${this.marketplace}:${kind}:${rest}`;
  }

  health(): EbayHealth {
    return ebayHealth(this.creds.environment);
  }

  /** Browse `filter` parameter. https://developer.ebay.com/api-docs/buy/static/ref-buy-browse-filters.html */
  buildFilter(o: MarketplaceSearchOptions): string | null {
    const country = EBAY_MARKETPLACES[this.marketplace].country;
    const parts: string[] = [];
    if (o.condition !== "any") parts.push("conditions:{NEW}");
    parts.push("buyingOptions:{FIXED_PRICE}");
    // Only items that can be delivered to the research marketplace's country (UK by default).
    parts.push(`deliveryCountry:${country}`);
    if (o.minPrice != null || o.maxPrice != null) {
      parts.push(`price:[${o.minPrice ?? ""}..${o.maxPrice ?? ""}]`);
      parts.push(`priceCurrency:${EBAY_MARKETPLACES[this.marketplace].currency}`);
    }
    if (o.sellers?.length) parts.push(`sellers:{${o.sellers.slice(0, 250).map((s) => s.replace(/[{}|,]/g, "")).join("|")}}`);
    if (o.domesticOnly) parts.push(`itemLocationCountry:${country}`);
    return parts.join(",");
  }

  private async searchPage(params: URLSearchParams): Promise<MarketplaceSearchResult & { hasNext: boolean }> {
    const key = this.cacheKey("search", params.toString());
    const cached = searchCache.get(key);
    if (cached) return { ...cached, hasNext: (cached as MarketplaceSearchResult & { hasNext?: boolean }).hasNext ?? false };
    const res = await this.client.get<EbaySearchResponse>("/buy/browse/v1/item_summary/search", params);
    const parsed = parseSearchResponse(res, this.ctx);
    const warnings = [...parsed.warnings];
    if (parsed.dropped) warnings.push(`${parsed.dropped} eBay result(s) had no usable price and were left out.`);
    const result = { listings: parsed.listings, total: parsed.total, warnings, hasNext: parsed.hasNext };
    searchCache.set(key, result);
    return result;
  }

  private baseParams(options: MarketplaceSearchOptions, page: { limit: number; offset: number }) {
    const params = new URLSearchParams();
    if (options.categoryId) params.set("category_ids", options.categoryId);
    params.set("limit", String(page.limit));
    if (page.offset) params.set("offset", String(page.offset));
    const filter = this.buildFilter(options);
    if (filter) params.set("filter", filter);
    return params;
  }

  /** One page of a keyword search. */
  async searchKeyword(query: string, options: MarketplaceSearchOptions = {}): Promise<MarketplaceSearchResult> {
    const q = cleanQuery(query);
    if (!q && !options.categoryId) throw new ProviderError("BAD_RESPONSE", "An eBay search needs keywords or a category.", "ebay");
    const params = this.baseParams(options, pageParams(options.limit, options.offset));
    if (q) params.set("q", q);
    const { hasNext: _hasNext, ...rest } = await this.searchPage(params);
    void _hasNext;
    return rest;
  }

  /** One page of a barcode search (UPC / EAN / ISBN). eBay doesn't allow gtin together with q. */
  async searchByGtin(gtin: string, options: MarketplaceSearchOptions = {}): Promise<MarketplaceSearchResult> {
    const digits = gtin.replace(/\D/g, "");
    if (!isValidGtin(digits)) {
      return { listings: [], total: null, warnings: [`"${gtin}" isn't a valid UPC/EAN/ISBN barcode, so the barcode search was skipped.`] };
    }
    const params = this.baseParams(options, pageParams(options.limit, options.offset));
    params.set("gtin", digits);
    const { hasNext: _hasNext, ...rest } = await this.searchPage(params);
    void _hasNext;
    return rest;
  }

  /** MarketplaceProvider.search — barcode search when a GTIN is given, keyword search otherwise. */
  async search(query: string, options: MarketplaceSearchOptions = {}): Promise<MarketplaceSearchResult> {
    return options.gtin ? this.searchByGtin(options.gtin, options) : this.searchKeyword(query, options);
  }

  /** Walk result pages until `maxResults`, the result total, or eBay's 10,000-item ceiling. */
  async searchPages(query: string, options: PagedSearchOptions = {}): Promise<PagedSearchResult> {
    const max = Math.min(BROWSE_LIMITS.maxResults, Math.max(1, options.maxResults ?? 200));
    const pageSize = Math.min(BROWSE_LIMITS.maxLimit, Math.max(1, options.pageSize ?? Math.min(200, max)));
    const seen = new Map<string, MarketplaceListing>();
    const warnings = new Set<string>();
    let total: number | null = null;
    let pages = 0;
    let truncated = false;
    for (let offset = 0; offset <= BROWSE_LIMITS.maxOffset; offset += pageSize) {
      const page = pageParams(pageSize, offset);
      if (page.offset !== offset) break; // would exceed eBay's 10,000-result window
      const params = this.baseParams(options, page);
      if (options.gtin) {
        const digits = options.gtin.replace(/\D/g, "");
        if (!isValidGtin(digits)) return { listings: [], total: null, warnings: [`"${options.gtin}" isn't a valid barcode.`], pagesFetched: 0, truncated: false };
        params.set("gtin", digits);
      } else {
        const q = cleanQuery(query);
        if (!q && !options.categoryId) throw new ProviderError("BAD_RESPONSE", "An eBay search needs keywords, a barcode or a category.", "ebay");
        if (q) params.set("q", q);
      }
      const r = await this.searchPage(params);
      pages++;
      total = r.total ?? total;
      r.warnings.forEach((w) => warnings.add(w));
      for (const l of r.listings) if (!seen.has(l.listingId)) seen.set(l.listingId, l);
      if (seen.size >= max) {
        truncated = (total ?? 0) > max;
        break;
      }
      const reachedEnd = !r.hasNext || r.listings.length === 0 || (total !== null && offset + pageSize >= total);
      if (reachedEnd) break;
    }
    if (total !== null && total > BROWSE_LIMITS.maxResults) warnings.add(`eBay found ${total.toLocaleString("en-GB")} results; its API returns at most 10,000. Narrow the search for complete coverage.`);
    return { listings: [...seen.values()].slice(0, max), total, warnings: [...warnings], pagesFetched: pages, truncated };
  }

  /** Full item detail. Returns null if the listing no longer exists. */
  async getListing(listingId: string): Promise<MarketplaceListing | null> {
    const key = this.cacheKey("item", listingId);
    const cached = itemCache.get(key);
    if (cached !== undefined) return cached;
    try {
      const item = await this.client.get<EbayItemDetail>(`/buy/browse/v1/item/${encodeURIComponent(listingId)}`);
      const listing = parseEbayItem(item, this.ctx);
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

  /** Batch item detail (eBay getItems, ≤ 20 ids per call). Missing/ended items are simply absent. */
  async getListings(listingIds: string[]): Promise<Map<string, MarketplaceListing>> {
    const out = new Map<string, MarketplaceListing>();
    const todo: string[] = [];
    for (const id of [...new Set(listingIds)]) {
      const hit = itemCache.get(this.cacheKey("item", id));
      if (hit) out.set(id, hit);
      else if (hit === undefined) todo.push(id);
    }
    for (let i = 0; i < todo.length; i += BROWSE_LIMITS.maxGetItemsIds) {
      const batch = todo.slice(i, i + BROWSE_LIMITS.maxGetItemsIds);
      const res = await this.client.get<{ items?: EbayItemDetail[] }>("/buy/browse/v1/item/", new URLSearchParams({ item_ids: batch.join(",") }));
      for (const raw of res.items ?? []) {
        const l = parseEbayItem(raw, this.ctx);
        if (!l) continue;
        out.set(l.listingId, l);
        itemCache.set(this.cacheKey("item", l.listingId), l);
      }
    }
    return out;
  }

  async listCategories(): Promise<Array<{ id: string; name: string }>> {
    const key = this.cacheKey("categories", "top");
    const cached = categoryCache.get(key);
    if (cached) return cached;
    const tree = await this.client.get<{ categoryTreeId?: string }>(
      "/commerce/taxonomy/v1/get_default_category_tree_id",
      new URLSearchParams({ marketplace_id: this.marketplace }),
      { service: "eBay Taxonomy", marketplaceHeaders: false },
    );
    if (!tree.categoryTreeId) throw new ProviderError("BAD_RESPONSE", "eBay Taxonomy didn't return a category tree.", "ebay");
    const full = await this.client.get<{ rootCategoryNode?: { childCategoryTreeNodes?: Array<{ category?: { categoryId?: string; categoryName?: string } }> } }>(
      `/commerce/taxonomy/v1/category_tree/${encodeURIComponent(tree.categoryTreeId)}`,
      undefined,
      { service: "eBay Taxonomy", marketplaceHeaders: false, timeoutMs: 30_000 },
    );
    const cats = (full.rootCategoryNode?.childCategoryTreeNodes ?? [])
      .map((n) => ({ id: n.category?.categoryId ?? "", name: n.category?.categoryName ?? "" }))
      .filter((c) => c.id && c.name);
    categoryCache.set(key, cats);
    return cats;
  }

  async searchBySeller(username: string, options: { keyword?: string | null; categoryId?: string | null; limit?: number } = {}) {
    const limit = Math.min(1000, options.limit ?? 200);
    const warnings: string[] = [];
    let listings: MarketplaceListing[] = [];
    let total: number | null = null;
    if (options.keyword || options.categoryId) {
      const r = await this.searchPages(options.keyword ?? "", { sellers: [username], categoryId: options.categoryId, maxResults: limit });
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
        const results = await Promise.allSettled(batch.map((c) => this.searchKeyword("", { sellers: [username], categoryId: c.id, limit: 200 })));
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
    const first = listings.find((l) => l.seller.username);
    const seller: SellerSummary | null = first
      ? {
          username: first.seller.username,
          feedbackScore: first.seller.feedbackScore,
          feedbackPercentage: first.seller.feedbackPercentage,
          topRated: first.seller.topRated,
          accountType: first.seller.accountType,
        }
      : null;
    if (!listings.length) warnings.push(`No active listings found for seller "${username}". Check the username.`);
    return { listings: listings.slice(0, limit), total, warnings, seller };
  }
}

/** @deprecated kept for older imports; use EbayProvider. */
export const EbayBrowseProvider = EbayProvider;

/** Test helper: clear the provider caches. */
export function resetEbayProviderCaches() {
  for (const c of [searchCache, itemCache, categoryCache] as Array<{ clear?: () => void }>) c.clear?.();
}
