import "server-only";
import { and, eq, gte, inArray, or, sql } from "drizzle-orm";
import { getDb, schema, type Db } from "@/lib/db/client";
import { SALES_WINDOWS, type MarketplaceListing, type SalesWindow } from "@/lib/domain/types";
import type { CsvLoader, SnapshotLoader } from "@/lib/providers/salesProvider";

/** Persistence for marketplace listings, sellers, snapshots and sales observations. */

export async function upsertListings(db: Db, listings: MarketplaceListing[]): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  if (!listings.length) return ids;
  const now = new Date();

  // sellers
  const sellerRows = new Map<string, typeof schema.sellers.$inferInsert>();
  for (const l of listings) {
    if (!l.seller.username) continue; // the marketplace didn't say who sells it — don't invent a seller row
    const key = `${l.marketplace}:${l.seller.username.toLowerCase()}`;
    sellerRows.set(key, {
      marketplace: l.marketplace,
      sellerId: l.seller.username.toLowerCase(),
      username: l.seller.username,
      ebayUserId: l.seller.userId ?? sellerRows.get(key)?.ebayUserId ?? null,
      feedbackScore: l.seller.feedbackScore,
      feedbackPercentage: l.seller.feedbackPercentage,
      topRated: l.seller.topRated,
      accountType: l.seller.accountType,
      dataSource: l.source,
      isDemo: l.source === "demo",
      updatedAt: now,
    });
  }
  for (const chunk of chunks([...sellerRows.values()], 100)) {
    await db
      .insert(schema.sellers)
      .values(chunk)
      .onConflictDoUpdate({
        target: [schema.sellers.marketplace, schema.sellers.sellerId],
        set: {
          username: sql`excluded.username`,
          feedbackScore: sql`excluded.feedback_score`,
          feedbackPercentage: sql`excluded.feedback_percentage`,
          topRated: sql`excluded.top_rated`,
          accountType: sql`excluded.account_type`,
          ebayUserId: sql`coalesce(excluded.ebay_user_id, ${schema.sellers.ebayUserId})`,
          dataSource: sql`excluded.data_source`,
          updatedAt: now,
        },
      });
  }

  // listings
  const unique = [...new Map(listings.map((l) => [`${l.marketplace}:${l.listingId}`, l])).values()];
  for (const chunk of chunks(unique, 100)) {
    const rows = await db
      .insert(schema.marketplaceListings)
      .values(
        chunk.map((l) => ({
          marketplace: l.marketplace,
          listingId: l.listingId,
          legacyItemId: l.legacyItemId,
          sellerId: l.seller.username ? l.seller.username.toLowerCase() : null,
          title: l.title,
          price: Number.isFinite(l.price) ? l.price : null,
          shipping: l.shipping,
          currency: l.currency,
          url: l.url,
          imageUrl: l.imageUrl && !l.imageUrl.startsWith("data:") ? l.imageUrl : null,
          condition: l.condition,
          brand: l.brand,
          mpn: l.mpn,
          gtin: l.gtin,
          categoryId: l.categoryId,
          categoryName: l.categoryName,
          aspects: l.aspects,
          itemCreationDate: l.itemCreationDate ? new Date(l.itemCreationDate) : null,
          lifetimeSoldQuantity: l.lifetimeSoldQuantity,
          availableQuantity: l.availableQuantity,
          active: true,
          dataSource: l.source,
          isDemo: l.source === "demo",
          lastSeenAt: now,
        })),
      )
      .onConflictDoUpdate({
        target: [schema.marketplaceListings.marketplace, schema.marketplaceListings.listingId],
        set: {
          title: sql`excluded.title`,
          price: sql`excluded.price`,
          shipping: sql`coalesce(excluded.shipping, ${schema.marketplaceListings.shipping})`,
          sellerId: sql`excluded.seller_id`,
          imageUrl: sql`coalesce(excluded.image_url, ${schema.marketplaceListings.imageUrl})`,
          brand: sql`coalesce(excluded.brand, ${schema.marketplaceListings.brand})`,
          mpn: sql`coalesce(excluded.mpn, ${schema.marketplaceListings.mpn})`,
          gtin: sql`coalesce(excluded.gtin, ${schema.marketplaceListings.gtin})`,
          lifetimeSoldQuantity: sql`coalesce(excluded.lifetime_sold_quantity, ${schema.marketplaceListings.lifetimeSoldQuantity})`,
          availableQuantity: sql`coalesce(excluded.available_quantity, ${schema.marketplaceListings.availableQuantity})`,
          active: true,
          lastSeenAt: now,
        },
      })
      .returning({ id: schema.marketplaceListings.id, listingId: schema.marketplaceListings.listingId });
    rows.forEach((r) => ids.set(r.listingId, r.id));
  }
  return ids;
}

/** Record our own observation of price + lifetime sold counter (real listings only). */
export async function insertListingSnapshots(db: Db, listings: MarketplaceListing[], ids: Map<string, string>) {
  const rows = listings
    .filter((l) => l.source !== "demo" && ids.has(l.listingId))
    .map((l) => ({
      listingUuid: ids.get(l.listingId)!,
      price: Number.isFinite(l.price) ? l.price : null,
      shipping: l.shipping,
      lifetimeSoldQuantity: l.lifetimeSoldQuantity,
      availableQuantity: l.availableQuantity,
      dataSource: l.source,
      capturedAt: new Date(l.fetchedAt),
    }));
  for (const chunk of chunks(rows, 200)) await db.insert(schema.listingSnapshots).values(chunk);
}

export const snapshotLoader: SnapshotLoader = async (listingIds) => {
  const out = new Map<string, Array<{ capturedAt: string; soldQuantity: number | null }>>();
  if (!listingIds.length) return out;
  const db = await getDb();
  const since = new Date(Date.now() - 100 * 86_400_000);
  for (const chunk of chunks(listingIds, 200)) {
    const rows = await db
      .select({
        listingId: schema.marketplaceListings.listingId,
        capturedAt: schema.listingSnapshots.capturedAt,
        sold: schema.listingSnapshots.lifetimeSoldQuantity,
      })
      .from(schema.listingSnapshots)
      .innerJoin(schema.marketplaceListings, eq(schema.listingSnapshots.listingUuid, schema.marketplaceListings.id))
      .where(and(inArray(schema.marketplaceListings.listingId, chunk), gte(schema.listingSnapshots.capturedAt, since)));
    for (const r of rows) {
      const arr = out.get(r.listingId) ?? [];
      arr.push({ capturedAt: r.capturedAt.toISOString(), soldQuantity: r.sold });
      out.set(r.listingId, arr);
    }
  }
  return out;
};

export function csvLoader(userId: string): CsvLoader {
  return async (ids) => {
    const out = new Map<string, { windows: Partial<Record<SalesWindow, number>>; lastSoldAt: string | null }>();
    if (!ids.length) return out;
    const db = await getDb();
    const since = new Date(Date.now() - 91 * 86_400_000);
    const rows = await db
      .select({
        legacy: schema.marketplaceListings.legacyItemId,
        listingId: schema.marketplaceListings.listingId,
        qty: schema.salesObservations.soldQuantity,
        soldAt: schema.salesObservations.periodEnd,
      })
      .from(schema.salesObservations)
      .innerJoin(schema.marketplaceListings, eq(schema.salesObservations.listingUuid, schema.marketplaceListings.id))
      .where(
        and(
          eq(schema.salesObservations.userId, userId),
          eq(schema.salesObservations.dataSource, "csv_import"),
          gte(schema.salesObservations.periodEnd, since),
          or(inArray(schema.marketplaceListings.legacyItemId, ids), inArray(schema.marketplaceListings.listingId, ids)),
        ),
      );
    const grouped = new Map<string, Array<{ qty: number; soldAt: Date }>>();
    for (const r of rows) {
      const key = r.legacy ?? r.listingId;
      const arr = grouped.get(key) ?? [];
      arr.push({ qty: Number(r.qty), soldAt: r.soldAt });
      grouped.set(key, arr);
    }
    const now = Date.now();
    for (const [key, sales] of grouped) {
      const oldest = Math.min(...sales.map((s) => s.soldAt.getTime()));
      const coverageDays = (now - oldest) / 86_400_000;
      const windows: Partial<Record<SalesWindow, number>> = {};
      for (const w of SALES_WINDOWS) {
        if (w > coverageDays + 1 && w !== 1) continue; // don't claim totals for periods the import doesn't cover
        windows[w] = sales.filter((s) => now - s.soldAt.getTime() <= w * 86_400_000).reduce((t, s) => t + s.qty, 0);
      }
      const last = new Date(Math.max(...sales.map((s) => s.soldAt.getTime()))).toISOString();
      out.set(key, { windows, lastSoldAt: last });
    }
    return out;
  };
}

export function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
