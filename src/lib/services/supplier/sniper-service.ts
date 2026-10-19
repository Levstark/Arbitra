import "server-only";
import { and, desc, eq, gte } from "drizzle-orm";
import { getDb, schema, type Db } from "@/lib/db/client";
import { realEvidence } from "@/lib/data-policy";
import { isSameProduct } from "@/lib/market/types";
import { offerFacts, snipe, type OfferOrigin, type SniperResult, type SniperTarget, type SupplierOffer } from "@/lib/supplier/sniper";
import { getProductCase } from "../analyst/product-case-service";
import { loadMarketHistory } from "../market/market-intelligence-service";
import { loadUserSettings } from "../request-cache";

/**
 * PRODUCT SNIPER service: one of your researched products (what sells on eBay) against every
 * supplier offer you've captured, imported or entered. Reads only your own stored evidence.
 */

const OFFER_DAYS = 365;
const MAX_OFFERS = 3_000;

export interface CompetitorListing {
  title: string;
  seller: string | null;
  price: number;
  postage: number | null;
  itemId: string | null;
  observedAt: string;
}

export interface SniperView {
  productId: string;
  target: SniperTarget;
  decision: string;
  competitors: CompetitorListing[];
  result: SniperResult;
  offersConsidered: number;
  settings: { minProfit: number; minMarginPct: number; postageSet: boolean };
}

function originOf(provenance: unknown): OfferOrigin {
  const p = (provenance ?? {}) as { sourceType?: string };
  if (p.sourceType === "companion") return "companion";
  if (p.sourceType === "manual") return "manual";
  if (p.sourceType === "api") return "provider";
  return "import";
}

/** Every supplier offer this user holds (newest first), as engine input. */
export async function loadSupplierOffers(db: Db, userId: string, now = new Date()): Promise<SupplierOffer[]> {
  const rows = await db
    .select()
    .from(schema.supplierObservations)
    .where(and(eq(schema.supplierObservations.userId, userId), gte(schema.supplierObservations.observedAt, new Date(now.getTime() - OFFER_DAYS * 86_400_000))))
    .orderBy(desc(schema.supplierObservations.observedAt))
    .limit(MAX_OFFERS);
  return rows.map((r) => {
    const attributes = Object.fromEntries(Object.entries((r.attributes as Record<string, unknown>) ?? {}).filter((e): e is [string, string] => typeof e[1] === "string"));
    const facts = offerFacts(attributes);
    return {
      id: r.id,
      supplier: r.supplier,
      title: r.title,
      url: r.productUrl,
      ref: r.supplierRef,
      brand: r.brand,
      variation: r.variation,
      imageUrl: attributes.Image ?? null,
      price: r.price,
      postage: r.postage,
      currency: r.currency,
      stock: (["in_stock", "low_stock", "out_of_stock"].includes(r.stockStatus) ? r.stockStatus : "unknown") as SupplierOffer["stock"],
      deliveryDaysMax: r.deliveryDaysMax,
      observedAt: r.observedAt.toISOString(),
      origin: originOf(r.provenance),
      attributes,
      ...facts,
    };
  });
}

export async function getSniperView(userId: string, productId: string, opts: { db?: Db; now?: Date } = {}): Promise<SniperView | null> {
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  const [pc, productRows, offers, settings, market] = await Promise.all([
    getProductCase(userId, productId, now, db),
    db.select().from(schema.products).where(and(eq(schema.products.id, productId), eq(schema.products.userId, userId), realEvidence(schema.products.isDemo))).limit(1),
    loadSupplierOffers(db, userId, now),
    loadUserSettings(db, userId),
    loadMarketHistory(db, userId, [productId], now),
  ]);
  const p = productRows[0];
  if (!pc || !p) return null;
  const d = pc.case.d;
  const rp = pc.result.product;
  const specs = Object.fromEntries(Object.entries((p.specs as Record<string, unknown>) ?? {}).filter((e): e is [string, string] => typeof e[1] === "string"));
  const soldBasis = d.profit.salePriceBasis === "observed_sold" || d.profit.salePriceBasis === "research_sold";
  // current matched asking prices (last 7 days of captures) — competition, never a sold price
  const h = market.get(productId);
  const recentActive = (h?.rows ?? []).filter((r) => r.status === "active" && isSameProduct(r.matchClass) && r.price !== null && r.price > 0 && now.getTime() - Date.parse(r.observedAt) <= 7 * 86_400_000);
  const byItem = new Map<string, (typeof recentActive)[number]>();
  for (const r of recentActive) {
    const k = r.itemId ?? `${r.seller}|${r.title}`;
    const prev = byItem.get(k);
    if (!prev || r.observedAt > prev.observedAt) byItem.set(k, r);
  }
  const competitors = [...byItem.values()].sort((a, b) => a.price! - b.price!).slice(0, 8).map((r) => ({ title: r.title, seller: r.seller, price: r.price!, postage: r.postage, itemId: r.itemId, observedAt: r.observedAt }));
  const lowestAsking = competitors[0]?.price ?? d.market.lowestPrice ?? null;
  const target: SniperTarget = {
    title: p.title,
    brand: p.brand ?? rp.brand ?? null,
    model: p.model ?? rp.model ?? null,
    mpn: p.mpn ?? rp.mpn ?? null,
    gtin: p.gtin ?? rp.gtin ?? null,
    colour: specs.Colour ?? specs.Color ?? null,
    size: specs.Size ?? null,
    material: specs.Material ?? null,
    imageUrl: p.imageUrl,
    aspects: specs,
    currency: d.currency,
    typicalSold: soldBasis ? d.profit.salePrice : null,
    typicalSoldIncludesPostage: Boolean(d.evidence?.market?.typicalPriceIncludesPostage),
    lowestAsking,
    competitors: d.market.uniqueSellers ?? d.evidence?.market?.competition.sellers ?? null,
    currentSupplierCost: d.profit.supplierPrice,
  };
  const s = { fees: settings.fees, minProfit: settings.minProfit, minMarginPct: settings.minMarginPct };
  return {
    productId,
    target,
    decision: pc.case.verdict.code,
    competitors,
    result: snipe(target, offers, s),
    offersConsidered: offers.length,
    settings: { minProfit: settings.minProfit, minMarginPct: settings.minMarginPct, postageSet: settings.fees.postageCostPerOrder !== null },
  };
}
