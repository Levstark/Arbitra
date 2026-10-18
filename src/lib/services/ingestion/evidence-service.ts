import "server-only";
import { realEvidence } from "@/lib/data-policy";
import { and, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db/client";
import { ownSalesEvidenceFor, type OwnSale } from "@/lib/ingestion/own-business";
import { loadUserSettings, memoForRequest } from "../request-cache";
import { marketEvidence } from "@/lib/market/intelligence";
import { loadMarketHistory, marketIntelligenceFor } from "../market/market-intelligence-service";
import type { ImportedEvidence, ListingEvidence, ResearchEvidence, ReviewEvidence, SupplierEvidence, TrendEvidence, VisibleIndicator } from "@/lib/intelligence/evidence";

/**
 * Loads the imported evidence (Real Data Ingestion) linked to the user's products: the latest
 * eBay Product Research capture, supplier capture and Google Trends export per product, plus
 * the user's own Seller Hub sales matched by product link or SKU = ASIN / product id.
 */

type ResearchRow = typeof schema.marketResearchObservations.$inferSelect;
type SupplierRow = typeof schema.supplierObservations.$inferSelect;
type TrendRow = typeof schema.trendObservations.$inferSelect;
type OwnSaleRow = typeof schema.ownSales.$inferSelect;

export function researchRowToEvidence(r: ResearchRow): ResearchEvidence {
  return {
    id: r.id,
    query: r.query,
    avgSoldPrice: r.avgSoldPrice,
    soldPriceMin: r.soldPriceMin,
    soldPriceMax: r.soldPriceMax,
    sellThroughPct: r.sellThroughPct,
    totalSold: r.totalSold,
    sellerCount: r.sellerCount,
    avgShipping: r.avgShipping,
    freeShippingPct: r.freeShippingPct,
    trend: (r.trend as ResearchEvidence["trend"]) ?? null,
    periodDays: r.periodDays,
    currency: r.currency,
    observedAt: r.observedAt.toISOString(),
    confidence: r.confidence,
  };
}

export function supplierRowToEvidence(r: SupplierRow): SupplierEvidence {
  return {
    id: r.id,
    supplier: r.supplier,
    title: r.title,
    price: r.price,
    postage: r.postage,
    currency: r.currency,
    stockStatus: r.stockStatus as SupplierEvidence["stockStatus"],
    // captures saved before the stale-date fix could hold ~360 days for a date that had already passed
    deliveryDaysMax: r.deliveryDaysMax !== null && r.deliveryDaysMax <= 60 ? r.deliveryDaysMax : null,
    productUrl: r.productUrl,
    observedAt: r.observedAt.toISOString(),
    confidence: r.confidence,
    viaCompanion: (r.provenance as { sourceType?: string } | null)?.sourceType === "companion",
  };
}

type ReviewRow = typeof schema.reviewObservations.$inferSelect;
type ListingRow = typeof schema.listingObservations.$inferSelect;
const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function reviewRowToEvidence(r: ReviewRow): ReviewEvidence {
  return {
    averageRating: r.averageRating,
    reviewCount: r.reviewCount,
    distribution: (r.distribution as Record<string, number> | null) ?? null,
    complaints: strArr(r.complaints),
    recurringProblems: strArr(r.recurringProblems),
    positiveThemes: strArr(r.positiveThemes),
    themesOrigin: (r.themesOrigin as ReviewEvidence["themesOrigin"]) ?? null,
    sourceDomain: r.sourceDomain,
    observedAt: r.observedAt.toISOString(),
  };
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const a = [...xs].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return Math.round((a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2) * 100) / 100;
};

/** Viewed listings (latest per listing id) → a small, labelled sample of asking prices. */
export function listingRowsToEvidence(rows: ListingRow[]): ListingEvidence | null {
  if (!rows.length) return null;
  const latest = new Map<string, ListingRow>();
  for (const r of rows) {
    const k = r.listingId ?? r.sourceUrl;
    if (!latest.has(k)) latest.set(k, r); // rows arrive newest first
  }
  const list = [...latest.values()];
  const cur = list.map((r) => r.currency).find(Boolean) ?? "GBP";
  const totals = list.filter((r) => r.price !== null && r.postage !== null && (r.currency ?? cur) === cur).map((r) => Math.round((r.price! + r.postage!) * 100) / 100);
  return {
    count: list.length,
    sellers: new Set(list.map((r) => r.seller?.trim().toLowerCase()).filter(Boolean)).size || null,
    medianTotalPrice: median(totals),
    lowestTotalPrice: totals.length ? Math.min(...totals) : null,
    currency: cur,
    latestObservedAt: list[0].observedAt.toISOString(),
  };
}

export function trendRowToEvidence(r: TrendRow): TrendEvidence {
  return {
    id: r.id,
    keyword: r.keyword,
    geo: r.geo,
    direction: r.direction as TrendEvidence["direction"],
    changePct: r.changePct,
    latestValue: r.latestValue,
    dateTo: r.dateTo.toISOString(),
    observedAt: r.observedAt.toISOString(),
  };
}

export function ownSaleRowToSale(r: OwnSaleRow): OwnSale {
  return {
    itemId: r.itemId,
    sku: r.sku,
    title: r.title,
    quantity: r.quantity,
    unitPrice: r.unitPrice,
    postageCharged: r.postageCharged,
    totalPrice: r.totalPrice,
    ebayFees: r.ebayFees,
    adFees: r.adFees,
    soldViaPromoted: r.soldViaPromoted,
    currency: r.currency,
    saleDate: r.saleDate.toISOString(),
  };
}

function latestBy<T extends { productId: string | null }>(rows: T[]): Map<string, T> {
  const out = new Map<string, T>();
  for (const r of rows) if (r.productId && !out.has(r.productId)) out.set(r.productId, r); // rows arrive newest first
  return out;
}

/** Imported evidence for many products at once (missing products simply have none). */
export function loadEvidenceByProduct(db: Db, userId: string, productIds: string[], now: Date = new Date()): Promise<Map<string, ImportedEvidence>> {
  const ids = [...new Set(productIds)].slice(0, 500);
  // several services ask for the same products' evidence while rendering one page
  return memoForRequest("evidence", db, userId, [...ids].sort().join(","), now.getTime(), () => loadEvidenceUncached(db, userId, ids, now));
}

async function loadEvidenceUncached(db: Db, userId: string, ids: string[], now: Date): Promise<Map<string, ImportedEvidence>> {
  const out = new Map<string, ImportedEvidence>();
  if (!ids.length) return out;
  const since = new Date(now.getTime() - 30 * 86_400_000);
  // independent reads run together (two round trips instead of four). Market history is keyed by
  // the requested ids and owner; a product that is not this user's real product has no metadata
  // below, so its history is never used.
  const marketHistoryPromise = loadMarketHistory(db, userId, ids, now);
  marketHistoryPromise.catch(() => {});
  const [research, supplier, trend, products, settings, reviewRows, listingRows, captureRows] = await Promise.all([
    db.select().from(schema.marketResearchObservations).where(and(eq(schema.marketResearchObservations.userId, userId), inArray(schema.marketResearchObservations.productId, ids))).orderBy(desc(schema.marketResearchObservations.observedAt)),
    db.select().from(schema.supplierObservations).where(and(eq(schema.supplierObservations.userId, userId), inArray(schema.supplierObservations.productId, ids))).orderBy(desc(schema.supplierObservations.observedAt)),
    db.select().from(schema.trendObservations).where(and(eq(schema.trendObservations.userId, userId), inArray(schema.trendObservations.productId, ids))).orderBy(desc(schema.trendObservations.observedAt)),
    db.select({ id: schema.products.id, asin: schema.products.asin, sourceProductId: schema.products.sourceProductId, title: schema.products.title, category: schema.products.category }).from(schema.products).where(and(and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)), inArray(schema.products.id, ids))),
    loadUserSettings(db, userId),
    db.select().from(schema.reviewObservations).where(and(eq(schema.reviewObservations.userId, userId), inArray(schema.reviewObservations.productId, ids))).orderBy(desc(schema.reviewObservations.observedAt)),
    db.select().from(schema.listingObservations).where(and(eq(schema.listingObservations.userId, userId), inArray(schema.listingObservations.productId, ids), gte(schema.listingObservations.observedAt, since))).orderBy(desc(schema.listingObservations.observedAt)).limit(2000),
    db
      .select({ productId: schema.companionCaptures.productId, payload: schema.companionCaptures.payload, sourceDomain: schema.companionCaptures.sourceDomain, capturedAt: schema.companionCaptures.capturedAt })
      .from(schema.companionCaptures)
      .where(and(eq(schema.companionCaptures.userId, userId), inArray(schema.companionCaptures.productId, ids), eq(schema.companionCaptures.status, "saved"), gte(schema.companionCaptures.capturedAt, since)))
      .orderBy(desc(schema.companionCaptures.capturedAt))
      .limit(2000),
  ]);
  const strongSales30 = settings.strongSales30;
  const refsByProduct = new Map<string, string[]>();
  for (const p of products) refsByProduct.set(p.id, [...new Set([p.asin, p.sourceProductId].filter((x): x is string => Boolean(x)).map((x) => x.toLowerCase()))]);
  const allRefs = [...new Set([...refsByProduct.values()].flat())];
  // eBay market history → the same market engine the product page uses; own sales by link or SKU
  const [marketHistory, sales] = await Promise.all([
    marketHistoryPromise,
    db
      .select()
      .from(schema.ownSales)
      .where(and(eq(schema.ownSales.userId, userId), allRefs.length ? or(inArray(schema.ownSales.productId, ids), inArray(sql`lower(${schema.ownSales.sku})`, allRefs)) : inArray(schema.ownSales.productId, ids)))
      .orderBy(desc(schema.ownSales.saleDate))
      .limit(20_000),
  ]);
  const rv = latestBy(reviewRows);
  const r = latestBy(research);
  const s = latestBy(supplier);
  const t = latestBy(trend);
  const indicatorsBy = new Map<string, VisibleIndicator[]>();
  for (const c of captureRows) {
    if (!c.productId) continue;
    const p = c.payload as { product?: { salesIndicator?: unknown } | null; listing?: { soldIndicator?: unknown } | null };
    const text = typeof p.product?.salesIndicator === "string" ? p.product.salesIndicator : typeof p.listing?.soldIndicator === "string" ? p.listing.soldIndicator : null;
    if (!text) continue;
    const arr = indicatorsBy.get(c.productId) ?? [];
    if (arr.length < 3 && !arr.some((x) => x.text === text && x.sourceDomain === c.sourceDomain)) arr.push({ text, sourceDomain: c.sourceDomain, observedAt: c.capturedAt.toISOString() });
    indicatorsBy.set(c.productId, arr);
  }
  for (const id of ids) {
    const refs = new Set(refsByProduct.get(id) ?? []);
    const mine = sales.filter((x) => x.productId === id || (x.sku && refs.has(x.sku.toLowerCase())));
    const own = mine.length ? ownSalesEvidenceFor({ itemIds: mine.map((x) => x.itemId ?? "").filter(Boolean), skus: mine.map((x) => x.sku ?? "").filter(Boolean) }, mine.map(ownSaleRowToSale), now) : null;
    const ev: ImportedEvidence = {
      research: r.has(id) ? researchRowToEvidence(r.get(id)!) : null,
      supplier: s.has(id) ? supplierRowToEvidence(s.get(id)!) : null,
      trend: t.has(id) ? trendRowToEvidence(t.get(id)!) : null,
      ownSales: own,
      reviews: rv.has(id) ? reviewRowToEvidence(rv.get(id)!) : null,
      listings: listingRowsToEvidence(listingRows.filter((x) => x.productId === id)),
      indicators: indicatorsBy.get(id) ?? [],
      market: null,
    };
    const meta = products.find((p) => p.id === id);
    const mh = marketHistory.get(id);
    if (meta && mh?.snapshots.length) {
      const res = r.get(id);
      const intel = marketIntelligenceFor(meta, mh, { now, strongSales30, research: res ? { query: res.query, totalSold: res.totalSold, periodDays: res.periodDays, sellerCount: res.sellerCount, observedAt: res.observedAt.toISOString() } : null });
      ev.market = marketEvidence(intel);
    }
    if (ev.research || ev.supplier || ev.trend || ev.ownSales || ev.reviews || ev.listings || ev.indicators?.length || ev.market) out.set(id, ev);
  }
  return out;
}

export async function loadImportedEvidence(db: Db, userId: string, productId: string, now: Date = new Date()): Promise<ImportedEvidence | null> {
  return (await loadEvidenceByProduct(db, userId, [productId], now)).get(productId) ?? null;
}
