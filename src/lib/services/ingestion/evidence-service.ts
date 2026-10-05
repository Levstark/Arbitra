import "server-only";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db/client";
import { ownSalesEvidenceFor, type OwnSale } from "@/lib/ingestion/own-business";
import type { ImportedEvidence, ResearchEvidence, SupplierEvidence, TrendEvidence } from "@/lib/intelligence/evidence";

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
    deliveryDaysMax: r.deliveryDaysMax,
    productUrl: r.productUrl,
    observedAt: r.observedAt.toISOString(),
    confidence: r.confidence,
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
export async function loadEvidenceByProduct(db: Db, userId: string, productIds: string[], now: Date = new Date()): Promise<Map<string, ImportedEvidence>> {
  const out = new Map<string, ImportedEvidence>();
  const ids = [...new Set(productIds)].slice(0, 500);
  if (!ids.length) return out;
  const [research, supplier, trend, products] = await Promise.all([
    db.select().from(schema.marketResearchObservations).where(and(eq(schema.marketResearchObservations.userId, userId), inArray(schema.marketResearchObservations.productId, ids))).orderBy(desc(schema.marketResearchObservations.observedAt)),
    db.select().from(schema.supplierObservations).where(and(eq(schema.supplierObservations.userId, userId), inArray(schema.supplierObservations.productId, ids))).orderBy(desc(schema.supplierObservations.observedAt)),
    db.select().from(schema.trendObservations).where(and(eq(schema.trendObservations.userId, userId), inArray(schema.trendObservations.productId, ids))).orderBy(desc(schema.trendObservations.observedAt)),
    db.select({ id: schema.products.id, asin: schema.products.asin, sourceProductId: schema.products.sourceProductId }).from(schema.products).where(and(eq(schema.products.userId, userId), inArray(schema.products.id, ids))),
  ]);
  const refsByProduct = new Map<string, string[]>();
  for (const p of products) refsByProduct.set(p.id, [...new Set([p.asin, p.sourceProductId].filter((x): x is string => Boolean(x)).map((x) => x.toLowerCase()))]);
  const allRefs = [...new Set([...refsByProduct.values()].flat())];
  const sales = await db
    .select()
    .from(schema.ownSales)
    .where(and(eq(schema.ownSales.userId, userId), allRefs.length ? or(inArray(schema.ownSales.productId, ids), inArray(sql`lower(${schema.ownSales.sku})`, allRefs)) : inArray(schema.ownSales.productId, ids)))
    .orderBy(desc(schema.ownSales.saleDate))
    .limit(20_000);

  const r = latestBy(research);
  const s = latestBy(supplier);
  const t = latestBy(trend);
  for (const id of ids) {
    const refs = new Set(refsByProduct.get(id) ?? []);
    const mine = sales.filter((x) => x.productId === id || (x.sku && refs.has(x.sku.toLowerCase())));
    const own = mine.length ? ownSalesEvidenceFor({ itemIds: mine.map((x) => x.itemId ?? "").filter(Boolean), skus: mine.map((x) => x.sku ?? "").filter(Boolean) }, mine.map(ownSaleRowToSale), now) : null;
    const ev: ImportedEvidence = {
      research: r.has(id) ? researchRowToEvidence(r.get(id)!) : null,
      supplier: s.has(id) ? supplierRowToEvidence(s.get(id)!) : null,
      trend: t.has(id) ? trendRowToEvidence(t.get(id)!) : null,
      ownSales: own,
    };
    if (ev.research || ev.supplier || ev.trend || ev.ownSales) out.set(id, ev);
  }
  return out;
}

export async function loadImportedEvidence(db: Db, userId: string, productId: string, now: Date = new Date()): Promise<ImportedEvidence | null> {
  return (await loadEvidenceByProduct(db, userId, [productId], now)).get(productId) ?? null;
}
