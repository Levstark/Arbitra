import "server-only";
import { eq } from "drizzle-orm";
import { schema, type Db } from "@/lib/db/client";
import type { BrowserCapture } from "@/lib/companion/contract";
import { identifyMatch, rowSubject, type IdentitySubject } from "@/lib/market/identity";
import type { MatchClass } from "@/lib/market/types";

/**
 * Stores a captured public eBay page as market history: one snapshot (the page, its query and
 * filters) and one observation per result row, each identity-matched to the linked product.
 * Rows are kept exactly as shown and NEVER overwrite earlier captures — every capture is a new
 * point in time. Rows on a page not linked to a product are kept unmatched (NOT A MATCH).
 */

export type ProductRow = typeof schema.products.$inferSelect;

const specOf = (specs: unknown, names: string[]): string | null => {
  if (!specs || typeof specs !== "object") return null;
  const entries = Object.entries(specs as Record<string, unknown>);
  for (const n of names) {
    const hit = entries.find(([k, v]) => k.toLowerCase() === n && typeof v === "string" && v.trim());
    if (hit) return String(hit[1]).trim();
  }
  return null;
};

/** The product's identity facts (Amazon / supplier side). */
export function productIdentity(p: Pick<ProductRow, "title" | "brand" | "model" | "mpn" | "gtin" | "asin" | "category" | "specs">): IdentitySubject {
  return {
    title: p.title,
    brand: p.brand,
    model: p.model ?? specOf(p.specs, ["model", "model number", "item model number"]),
    mpn: p.mpn ?? specOf(p.specs, ["mpn", "manufacturer part number", "part number"]),
    gtin: p.gtin ?? specOf(p.specs, ["ean", "gtin", "upc", "barcode"]),
    asin: p.asin,
    color: specOf(p.specs, ["colour", "color"]),
    size: specOf(p.specs, ["size", "capacity", "volume"]),
    material: specOf(p.specs, ["material", "main material"]),
    category: p.category,
    aspects: p.specs && typeof p.specs === "object" ? Object.fromEntries(Object.entries(p.specs as Record<string, unknown>).filter(([, v]) => typeof v === "string").map(([k, v]) => [k, String(v)])) : {},
  };
}

export async function loadProductRow(db: Db, productId: string): Promise<ProductRow | null> {
  const [row] = await db.select().from(schema.products).where(eq(schema.products.id, productId)).limit(1);
  return row ?? null;
}

interface StoredCounts {
  snapshotId: string | null;
  rows: number;
  matched: number;
  possible: number;
}

export async function storeMarketCapture(db: Db, userId: string, captureRowId: string, capture: BrowserCapture, product: ProductRow | null, provenance: Record<string, unknown>, sourceUrl: string): Promise<StoredCounts> {
  const observedAt = new Date(capture.capturedAt);
  const source = product && !product.isDemo ? productIdentity(product) : null;
  const match = (title: string, condition: string | null, extra: { brand?: string | null; model?: string | null; mpn?: string | null; gtin?: string | null } = {}) => {
    if (!source) return { matchClass: "NONE" as MatchClass, matchScore: 0, matchReasons: { note: "Not linked to a product" } };
    const m = identifyMatch(source, rowSubject({ title, condition, ...extra }));
    return { matchClass: m.matchClass, matchScore: Math.max(0, Math.min(100, m.score)), matchReasons: { label: m.label, matched: m.matched.slice(0, 8), differences: m.differences.slice(0, 8) } };
  };

  if (capture.pageType === "search_results" && capture.results) {
    const r = capture.results;
    const [snap] = await db
      .insert(schema.marketSnapshots)
      .values({
        userId,
        productId: product?.id ?? null,
        captureRowId,
        kind: r.kind,
        query: r.query,
        filters: r.filters,
        pageNumber: r.pageNumber,
        totalResults: r.totalResults,
        rowsOnPage: r.items.length,
        sortedByRecent: r.sortedByRecent,
        sourceUrl,
        currency: r.items.find((i) => i.currency)?.currency ?? null,
        observedAt,
        provenance,
      })
      .returning({ id: schema.marketSnapshots.id });
    let matched = 0;
    let possible = 0;
    const values = r.items.map((i) => {
      const m = match(i.title, i.condition, i.identifiers);
      if (m.matchClass === "EXACT" || m.matchClass === "STRONG") matched++;
      if (m.matchClass === "POSSIBLE") possible++;
      return {
        userId,
        snapshotId: snap.id,
        productId: product?.id ?? null,
        itemId: i.itemId,
        title: i.title,
        url: i.url,
        price: i.price,
        postage: i.postage,
        currency: i.currency,
        condition: i.condition,
        seller: i.seller,
        status: i.status,
        endedAt: i.endedAt ? new Date(i.endedAt) : null,
        quantitySold: i.quantitySold,
        quantitySoldText: i.quantitySoldText,
        bestOffer: i.bestOffer,
        promoted: i.promoted,
        position: i.position,
        pageNumber: r.pageNumber,
        identifiers: i.identifiers ?? {},
        itemSpecifics: { sellerFeedbackPct: i.sellerFeedbackPct ?? null, sellerFeedbackScore: i.sellerFeedbackScore ?? null },
        ...m,
        observedAt,
      };
    });
    for (let k = 0; k < values.length; k += 100) await db.insert(schema.marketObservations).values(values.slice(k, k + 100));
    return { snapshotId: snap.id, rows: values.length, matched, possible };
  }

  const l = capture.listing;
  if (capture.pageType === "listing" && l && l.title) {
    const [snap] = await db
      .insert(schema.marketSnapshots)
      .values({ userId, productId: product?.id ?? null, captureRowId, kind: "listing", query: null, filters: {}, pageNumber: null, totalResults: null, rowsOnPage: 1, sortedByRecent: null, sourceUrl, currency: l.currency, observedAt, provenance })
      .returning({ id: schema.marketSnapshots.id });
    const m = match(l.title, l.condition, { brand: capture.product?.brand ?? null, gtin: capture.product?.gtin ?? null });
    await db.insert(schema.marketObservations).values({
      userId,
      snapshotId: snap.id,
      productId: product?.id ?? null,
      itemId: l.listingId,
      title: l.title,
      url: sourceUrl,
      price: l.price,
      postage: l.postage,
      currency: l.currency,
      condition: l.condition,
      seller: l.seller,
      status: "active",
      endedAt: null,
      quantitySold: l.soldCount,
      quantitySoldText: l.soldIndicator,
      bestOffer: "none",
      promoted: false,
      position: null,
      pageNumber: null,
      identifiers: { gtin: capture.product?.gtin ?? null, brand: capture.product?.brand ?? null },
      itemSpecifics: {},
      ...m,
      observedAt,
    });
    return { snapshotId: snap.id, rows: 1, matched: m.matchClass === "EXACT" || m.matchClass === "STRONG" ? 1 : 0, possible: m.matchClass === "POSSIBLE" ? 1 : 0 };
  }
  return { snapshotId: null, rows: 0, matched: 0, possible: 0 };
}
