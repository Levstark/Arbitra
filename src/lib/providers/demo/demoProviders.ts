import type { AmazonMarketplace } from "@/lib/domain/amazon-url";
import type { ListingSales, MarketplaceListing, SourceProduct } from "@/lib/domain/types";
import { normalizeGtin } from "@/lib/domain/text";
import type {
  MarketplaceProvider,
  MarketplaceSearchOptions,
  MarketplaceSearchResult,
  SalesDataProvider,
  SellerSummary,
  SourceProductProvider,
} from "../types";
import { DEMO_CATALOG, DEMO_CATEGORIES, DEMO_SELLERS, findArchetypeByAsin } from "./catalog";
import { allDemoRecords, demoImage, demoRelevance, demoSalesFor, demoSourceProduct } from "./generator";
import { demoEan, hashString, retailPrice, rng } from "./random";

/**
 * Demo supplier alternatives: other-brand and other-variant products for each
 * archetype, so the Alternative Product Finder has something realistic to show.
 */
function demoAlternatives(): SourceProduct[] {
  const out: SourceProduct[] = [];
  DEMO_CATALOG.forEach((a, i) => {
    const r = rng(`alts:${a.id}`);
    const base = demoSourceProduct(a);
    const alts = [
      ...a.otherBrands.map((o) => ({ title: o.title, brand: o.brand, factor: 0.8 + r() * 0.25 })),
      ...a.variations.slice(0, 1).map((v) => ({ title: v, brand: a.brand, factor: 1.15 + r() * 0.2 })),
    ];
    alts.forEach((alt, j) => {
      const asin = `B0DMA${String(i + 1).padStart(2, "0")}${j}00`;
      out.push({
        ...base,
        sourceProductId: asin,
        asin,
        url: `https://www.amazon.co.uk/dp/${asin}`,
        title: alt.title,
        brand: alt.brand,
        model: null,
        mpn: null,
        gtin: demoEan(`${a.id}:alt:${j}`),
        imageUrl: demoImage(alt.title.replace(alt.brand, "").trim(), a.tint),
        price: { value: retailPrice(r, a.amazonPrice * alt.factor), source: "demo", observedAt: base.checkedAt },
        rating: { value: Math.round((3.8 + r() * 0.9) * 10) / 10, source: "demo" },
        reviewCount: { value: Math.round(80 + r() * 2000), source: "demo" },
        specs: a.colour && !/(white|black|grey|pink|cream|navy|silver)/i.test(alt.title) ? { Colour: a.colour } : {},
        features: [],
      });
    });
  });
  return out;
}

/**
 * Demo providers. They implement the same contracts as the live adapters but
 * every record they return carries `source: "demo"`.
 */

export class DemoSourceProvider implements SourceProductProvider {
  readonly info = {
    id: "demo-amazon",
    label: "Demo supplier catalogue",
    source: "demo" as const,
    configured: true,
    note: "Fictional sample products for exploring the app. Not real Amazon data.",
  };

  async getProduct(asin: string, _marketplace: AmazonMarketplace): Promise<SourceProduct> {
    void _marketplace;
    const alt = demoAlternatives().find((p) => p.asin === asin.toUpperCase());
    if (alt) return alt;
    const direct = findArchetypeByAsin(asin);
    const archetype = direct ?? DEMO_CATALOG[hashString(asin) % DEMO_CATALOG.length];
    const product = demoSourceProduct(archetype);
    if (!direct) {
      product.specs = { ...product.specs, "Demo notice": `You entered ${asin}. Demo mode shows a sample product instead of real Amazon data.` };
    }
    return product;
  }

  async searchProducts(query: string, _marketplace: AmazonMarketplace, limit = 10): Promise<SourceProduct[]> {
    void _marketplace;
    const all = [...DEMO_CATALOG.map((a) => demoSourceProduct(a)), ...demoAlternatives()];
    return all
      .map((p) => ({ p, score: demoRelevance(query, p.title) }))
      .filter((x) => x.score >= 0.4)
      .sort((x, y) => y.score - x.score)
      .slice(0, limit)
      .map((x) => x.p);
  }
}

export class DemoMarketplaceProvider implements MarketplaceProvider {
  readonly marketplace = "EBAY_GB" as const;
  readonly info = {
    id: "demo-ebay",
    label: "Demo marketplace",
    source: "demo" as const,
    configured: true,
    note: "Generated listings and sellers. Not real eBay data.",
  };

  private filter(listings: MarketplaceListing[], o: MarketplaceSearchOptions): MarketplaceListing[] {
    return listings.filter((l) => {
      if (o.condition === "new" && l.condition !== "new") return false;
      if (o.minPrice != null && l.price < o.minPrice) return false;
      if (o.maxPrice != null && l.price > o.maxPrice) return false;
      if (o.categoryId && l.categoryId !== o.categoryId) return false;
      if (o.sellers?.length && !o.sellers.map((s) => s.toLowerCase()).includes(l.seller.username.toLowerCase())) return false;
      return true;
    });
  }

  async search(query: string, options: MarketplaceSearchOptions = {}): Promise<MarketplaceSearchResult> {
    const records = allDemoRecords();
    let hits: MarketplaceListing[];
    if (options.gtin) {
      const g = normalizeGtin(options.gtin);
      hits = records.filter((r) => normalizeGtin(r.listing.gtin) === g).map((r) => r.listing);
    } else if (query.trim()) {
      hits = records
        .map((r) => ({ l: r.listing, s: demoRelevance(query, r.listing.title) }))
        .filter((x) => x.s >= 0.5)
        .sort((a, b) => b.s - a.s)
        .map((x) => x.l);
    } else {
      hits = records.map((r) => r.listing);
    }
    hits = this.filter(hits, options);
    const offset = options.offset ?? 0;
    const limit = options.limit ?? 50;
    return { listings: hits.slice(offset, offset + limit).map((l) => ({ ...l })), total: hits.length, warnings: [] };
  }

  async getListing(listingId: string): Promise<MarketplaceListing | null> {
    const rec = allDemoRecords().find((r) => r.listing.listingId === listingId || r.listing.legacyItemId === listingId);
    return rec ? { ...rec.listing } : null;
  }

  async searchBySeller(username: string, options: { keyword?: string | null; categoryId?: string | null; limit?: number } = {}) {
    const known = DEMO_SELLERS.find((s) => s.username.toLowerCase() === username.trim().toLowerCase());
    const seller: SellerSummary | null = known
      ? { username: known.username, feedbackScore: known.feedbackScore, feedbackPercentage: known.feedbackPercentage, topRated: known.topRated, accountType: "BUSINESS" }
      : null;
    if (!known) return { listings: [], total: 0, warnings: [`No seller called "${username}" in the demo marketplace. Try one of: ${DEMO_SELLERS.slice(0, 4).map((s) => s.username).join(", ")}`], seller };
    let listings = allDemoRecords()
      .filter((r) => r.listing.seller.username === known.username)
      .map((r) => r.listing);
    if (options.keyword) listings = listings.filter((l) => demoRelevance(options.keyword!, l.title) >= 0.5);
    if (options.categoryId) listings = listings.filter((l) => l.categoryId === options.categoryId);
    return { listings: listings.slice(0, options.limit ?? 200), total: listings.length, warnings: [], seller };
  }

  async listCategories() {
    return DEMO_CATEGORIES;
  }
}

export class DemoSalesProvider implements SalesDataProvider {
  readonly info = {
    id: "demo-sales",
    label: "Demo sold data",
    source: "demo" as const,
    configured: true,
    note: "Generated sales history for demo listings. Not real eBay sales.",
  };

  async getListingSales(listings: MarketplaceListing[]): Promise<Map<string, ListingSales>> {
    const byId = new Map(allDemoRecords().map((r) => [r.listing.listingId, r]));
    const out = new Map<string, ListingSales>();
    for (const l of listings) {
      if (l.source !== "demo") continue; // never attach demo sales to real listings
      const rec = byId.get(l.listingId);
      if (rec) out.set(l.listingId, demoSalesFor(rec));
    }
    return out;
  }
}
