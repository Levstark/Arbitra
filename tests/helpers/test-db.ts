import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/lib/db/schema";
import type { Db } from "@/lib/db/client";

/** A throwaway in-memory Postgres (PGlite) with every Drizzle migration applied. */
export async function createTestDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: path.resolve(process.cwd(), "drizzle") });
  return { db: db as unknown as Db, close: () => client.close() };
}

/** Seed one user's research that references two eBay sellers (plus a similarly named third). */
export async function seedResearch(db: Db) {
  const [user] = await db.insert(schema.users).values({ email: "researcher@example.com", authProvider: "local" }).returning();
  const [product] = await db
    .insert(schema.products)
    .values({ userId: user.id, sourceMarketplace: "AMAZON_UK", sourceUrl: "https://www.amazon.co.uk/dp/B0TEST0001", sourceProductId: "B0TEST0001", title: "Kelvora KX-125A Atomic Wall Clock", dataSource: "user" })
    .returning();
  await db.insert(schema.sellers).values([
    { marketplace: "EBAY_GB", sellerId: "clockhub_uk", username: "ClockHub_UK", ebayUserId: "u1TestSellerIdClockhub", dataSource: "ebay_api" },
    { marketplace: "EBAY_GB", sellerId: "homestyle-outlet", username: "homestyle-outlet", ebayUserId: "u2TestSellerIdHomestyle", dataSource: "ebay_api" },
    { marketplace: "EBAY_GB", sellerId: "clockhub_uk2", username: "clockhub_uk2", dataSource: "ebay_api" },
  ]);
  const listing = (id: string, seller: string) => ({
    marketplace: "EBAY_GB",
    listingId: `v1|${id}|0`,
    legacyItemId: id,
    sellerId: seller,
    title: `Kelvora clock ${id}`,
    price: 30,
    currency: "GBP",
    dataSource: "ebay_api",
  });
  const ls = await db
    .insert(schema.marketplaceListings)
    .values([listing("111", "clockhub_uk"), listing("112", "clockhub_uk"), listing("211", "homestyle-outlet"), listing("311", "clockhub_uk2")])
    .returning();
  const id = (legacy: string) => ls.find((l) => l.legacyItemId === legacy)!.id;
  await db.insert(schema.productListingMatches).values([
    { productId: product.id, listingUuid: id("111"), matchConfidence: 97, band: "exact", role: "competitor" },
    { productId: product.id, listingUuid: id("211"), matchConfidence: 92, band: "exact", role: "competitor" },
    { productId: product.id, listingUuid: id("311"), matchConfidence: 90, band: "exact", role: "competitor" },
  ]);
  await db.insert(schema.listingSnapshots).values({ listingUuid: id("111"), price: 30, lifetimeSoldQuantity: 312, dataSource: "ebay_api" });
  const result = {
    listings: [
      { listing: { listingId: "v1|111|0", title: "Kelvora clock 111", seller: { username: "ClockHub_UK", feedbackScore: 15832 } } },
      { listing: { listingId: "v1|211|0", title: "Kelvora clock 211", seller: { username: "homestyle-outlet", feedbackScore: 5120 } } },
      { listing: { listingId: "v1|311|0", title: "Kelvora clock 311", seller: { username: "clockhub_uk2", feedbackScore: 77 } } },
    ],
    competitors: [{ sellerId: "clockhub_uk" }],
  };
  const [analysis] = await db
    .insert(schema.productAnalysis)
    .values({ productId: product.id, userId: user.id, verdict: "STRONG", dataConfidence: 80, result })
    .returning();
  const [scan] = await db
    .insert(schema.scans)
    .values({ userId: user.id, type: "seller", name: "Seller: clockhub_uk", params: { seller: "clockhub_uk", keyword: "clock" }, paramsHash: "h1", status: "completed" })
    .returning();
  await db.insert(schema.scanResults).values({ scanId: scan.id, title: "Kelvora clock 111", data: { seller: { username: "clockhub_uk" } } });
  return { user, product, analysis, scan, listingIds: { L111: id("111"), L112: id("112"), L211: id("211"), L311: id("311") } };
}
