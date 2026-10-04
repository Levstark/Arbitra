import { SALES_WINDOWS, type ListingSales, type MarketplaceListing, type SalesWindow, type SourceProduct } from "@/lib/domain/types";
import { significantTokens } from "@/lib/domain/text";
import { DEMO_CATALOG, DEMO_SELLERS, type DemoArchetype } from "./catalog";
import { between, demoEan, intBetween, pick, poisson, retailPrice, rng, round2 } from "./random";

/**
 * Deterministic demo market generator. Given an archetype it produces a
 * realistic mix of eBay listings — exact matches, likely matches, unbranded
 * look-alikes, other brands, size/pack/colour variations, accessories and used
 * items — plus per-listing daily sales for 90 days. The real matcher and scoring
 * engine then run on this data exactly as they would on live data.
 */

const DAY = 86_400_000;

export function demoImage(label: string, tint: string): string {
  const initials = label
    .split(/\s+/)
    .filter((w) => /^[A-Za-z]/.test(w))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${tint}" stop-opacity="0.95"/><stop offset="1" stop-color="${tint}" stop-opacity="0.55"/></linearGradient></defs><rect width="240" height="240" rx="28" fill="url(#g)"/><text x="120" y="132" font-family="Inter,Arial,sans-serif" font-size="64" font-weight="700" fill="white" text-anchor="middle" dominant-baseline="middle">${initials}</text><text x="120" y="206" font-family="Inter,Arial,sans-serif" font-size="16" font-weight="600" fill="white" fill-opacity="0.85" text-anchor="middle" letter-spacing="3">DEMO</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function demoSourceProduct(a: DemoArchetype, now = new Date()): SourceProduct {
  return {
    sourceMarketplace: "AMAZON_UK",
    sourceProductId: a.asin,
    asin: a.asin,
    url: `https://www.amazon.co.uk/dp/${a.asin}`,
    title: a.title,
    brand: a.brand,
    model: a.model,
    mpn: a.model,
    gtin: demoEan(a.id),
    category: a.category,
    imageUrl: demoImage(a.title.replace(a.brand, "").trim(), a.tint),
    price: { value: a.amazonPrice, source: "demo", observedAt: now.toISOString() },
    shipping: { value: a.amazonShipping, source: "demo" },
    currency: "GBP",
    prime: { value: a.prime, source: "demo" },
    rating: { value: a.rating, source: "demo" },
    reviewCount: { value: a.reviews, source: "demo" },
    availability: { value: a.availability, source: "demo" },
    specs: a.specs,
    features: a.features,
    checkedAt: now.toISOString(),
    source: "demo",
  };
}

interface DemoListingRecord {
  listing: MarketplaceListing;
  daily: number[]; // index 0 = today
  archetypeId: string;
  kind: "exact" | "likely" | "generic" | "other_brand" | "variation" | "accessory" | "used";
}

interface DemoMarket {
  archetype: DemoArchetype;
  records: DemoListingRecord[];
}

let cache: { key: string; markets: Map<string, DemoMarket> } | null = null;

function dayKey(now: Date) {
  return now.toISOString().slice(0, 10);
}

function buildMarket(a: DemoArchetype, now: Date): DemoMarket {
  const r = rng(`market:${a.id}`);
  const records: DemoListingRecord[] = [];
  const gtin = demoEan(a.id);
  const sellerPool = [...DEMO_SELLERS];
  for (let i = sellerPool.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [sellerPool[i], sellerPool[j]] = [sellerPool[j], sellerPool[i]];
  }
  let sellerIdx = 0;
  const nextSeller = () => sellerPool[sellerIdx++ % sellerPool.length];
  let n = 0;

  const priceAround = (median: number, spread: number, priceWar = false) => {
    if (priceWar) return retailPrice(r, median * between(r, 0.97, 1.03));
    return retailPrice(r, median * (1 + spread * (r() * 2 - 1)));
  };

  const makeListing = (
    title: string,
    kind: DemoListingRecord["kind"],
    opts: { brand?: string | null; gtin?: string | null; mpn?: string | null; price: number; condition?: MarketplaceListing["condition"]; seller?: (typeof DEMO_SELLERS)[number]; colour?: string | null },
  ): MarketplaceListing => {
    n += 1;
    const seller = opts.seller ?? nextSeller();
    const id = `v1|${200000000000 + (Math.abs(hashCode(`${a.id}:${n}`)) % 99999999999)}|0`;
    const legacy = id.split("|")[1];
    const shipping = r() < 0.72 ? 0 : pick(r, [2.49, 2.99, 3.49, 3.99]);
    const created = new Date(now.getTime() - intBetween(r, 12, 420) * DAY).toISOString();
    return {
      marketplace: "EBAY_GB",
      listingId: id,
      legacyItemId: legacy,
      title,
      price: opts.price,
      shipping,
      currency: "GBP",
      url: `https://www.ebay.co.uk/itm/${legacy}`,
      imageUrl: demoImage(title.replace(opts.brand ?? "", "").trim(), a.tint),
      condition: opts.condition ?? "new",
      brand: opts.brand === undefined ? null : opts.brand,
      mpn: opts.mpn ?? null,
      gtin: opts.gtin ?? null,
      color: opts.colour ?? null,
      size: null,
      aspects: {},
      categoryId: a.categoryId,
      categoryName: a.category,
      itemCreationDate: created,
      buyingOptions: ["FIXED_PRICE"],
      seller: {
        username: seller.username,
        feedbackScore: seller.feedbackScore,
        feedbackPercentage: seller.feedbackPercentage,
        topRated: seller.topRated,
        accountType: "BUSINESS",
      },
      lifetimeSoldQuantity: null,
      availableQuantity: intBetween(r, 2, 60),
      multiVariation: false,
      source: "demo",
      fetchedAt: now.toISOString(),
    };
  };

  const p = a.profile;

  // Direct competitors ------------------------------------------------------------
  if (!p.noCloseMatches) {
    for (let i = 0; i < p.competitors; i++) {
      const seller = nextSeller();
      const copies = r() < 0.18 ? 2 : 1;
      for (let c = 0; c < copies; c++) {
        const title = a.ebayTitles[(i + c) % a.ebayTitles.length];
        const withGtin = r() < (p.gtinShare ?? 0.4);
        const kind = withGtin || title.includes(a.model ?? "§") ? "exact" : "likely";
        records.push({
          listing: makeListing(title, kind, {
            brand: r() < 0.85 ? a.brand : null,
            gtin: withGtin ? gtin : null,
            mpn: a.model && r() < 0.5 ? a.model : null,
            price: priceAround(a.ebayMedian, a.spread, p.priceWar),
            seller,
            colour: a.colour,
          }),
          daily: [],
          archetypeId: a.id,
          kind,
        });
      }
    }
  }

  // Similar products ------------------------------------------------------------------
  for (let i = 0; i < p.similar; i++) {
    const useOther = a.otherBrands.length && (i % 2 === 1 || !a.genericTitles.length);
    if (useOther) {
      const ob = a.otherBrands[i % a.otherBrands.length];
      records.push({
        listing: makeListing(ob.title, "other_brand", { brand: ob.brand, price: priceAround(a.ebayMedian * 0.92, a.spread + 0.05), colour: a.colour }),
        daily: [],
        archetypeId: a.id,
        kind: "other_brand",
      });
    } else if (a.genericTitles.length) {
      records.push({
        listing: makeListing(a.genericTitles[i % a.genericTitles.length], "generic", { brand: "Unbranded", price: priceAround(a.ebayMedian * 0.8, a.spread + 0.08), colour: a.colour }),
        daily: [],
        archetypeId: a.id,
        kind: "generic",
      });
    }
  }

  // Variations, accessories, used ----------------------------------------------------------
  for (const v of a.variations) {
    records.push({
      listing: makeListing(v, "variation", { brand: a.brand, price: priceAround(a.ebayMedian * between(r, 0.8, 1.45), a.spread) }),
      daily: [],
      archetypeId: a.id,
      kind: "variation",
    });
  }
  if (a.accessory) {
    records.push({ listing: makeListing(a.accessory, "accessory", { brand: null, price: retailPrice(r, between(r, 4, 9)) }), daily: [], archetypeId: a.id, kind: "accessory" });
  }
  if (a.ebayTitles.length) {
    records.push({
      listing: makeListing(`${a.ebayTitles[0]} - Used`, "used", { brand: a.brand, price: retailPrice(r, a.ebayMedian * 0.55), condition: "used" }),
      daily: [],
      archetypeId: a.id,
      kind: "used",
    });
  }

  // Sales ---------------------------------------------------------------------------------
  const competitors = records.filter((x) => x.kind === "exact" || x.kind === "likely");
  const weights = competitors.map(() => 0.4 + r());
  const wTotal = weights.reduce((s, w) => s + w, 0) || 1;
  const trend = p.trend;
  const shape = (t: number) => (t < 7 ? trend : t < 30 ? 1 : 1 / Math.sqrt(Math.max(0.3, trend)));
  const norm = 7 * trend + 23; // expected 30-day mass of `shape`
  competitors.forEach((rec, i) => {
    const base = (p.sales30 * (weights[i] / wTotal)) / norm;
    rec.daily = Array.from({ length: 90 }, (_, t) => poisson(r, base * shape(t)));
  });
  for (const rec of records) {
    if (rec.daily.length) continue;
    const base =
      rec.kind === "accessory" ? 0.08 : rec.kind === "used" ? 0.03 : rec.kind === "variation" ? (p.sales30 / 30) * 0.15 : (p.sales30 / 30) * 0.12;
    rec.daily = Array.from({ length: 90 }, () => poisson(r, base));
  }
  for (const rec of records) {
    const in90 = rec.daily.reduce((s, d) => s + d, 0);
    rec.listing.lifetimeSoldQuantity = in90 + intBetween(r, 0, Math.max(2, in90));
  }
  return { archetype: a, records };
}

function hashCode(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return h;
}

export function demoMarkets(now = new Date()): Map<string, DemoMarket> {
  const key = dayKey(now);
  if (cache?.key === key) return cache.markets;
  const markets = new Map<string, DemoMarket>();
  for (const a of DEMO_CATALOG) markets.set(a.id, buildMarket(a, now));
  cache = { key, markets };
  return markets;
}

export function allDemoRecords(now = new Date()): DemoListingRecord[] {
  return [...demoMarkets(now).values()].flatMap((m) => m.records);
}

export function demoSalesFor(record: DemoListingRecord, now = new Date()): ListingSales {
  const windows: Partial<Record<SalesWindow, number>> = {};
  for (const w of SALES_WINDOWS) windows[w] = record.daily.slice(0, w).reduce((s, d) => s + d, 0);
  const lastIdx = record.daily.findIndex((d) => d > 0);
  return {
    listingId: record.listing.listingId,
    windows,
    lastSoldAt: lastIdx >= 0 ? new Date(now.getTime() - lastIdx * DAY - 3_600_000 * 5).toISOString() : null,
    source: "demo",
    confidence: 0.9,
    method: "demo",
    note: "Demo data — generated, not real eBay sales",
  };
}

/** Relevance of a query to a listing title, for the demo search (token overlap). */
export function demoRelevance(query: string, title: string): number {
  const q = new Set(significantTokens(query));
  if (!q.size) return 0;
  const t = new Set(significantTokens(title));
  let hits = 0;
  q.forEach((x) => {
    if (t.has(x)) hits++;
  });
  return hits / q.size;
}

export { round2 };
