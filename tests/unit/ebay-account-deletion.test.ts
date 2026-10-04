import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { schema, type Db } from "@/lib/db/client";
import { accountDeletionNotificationSchema } from "@/lib/providers/ebay/notifications";
import { DELETED_USER_LABEL, processAccountDeletion } from "@/lib/services/ebay-account-deletion-service";
import { samplePayload } from "../helpers/ebay-notify";
import { createTestDb, seedResearch } from "../helpers/test-db";

let db: Db;
let close: () => Promise<void>;
let seed: Awaited<ReturnType<typeof seedResearch>>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  seed = await seedResearch(db);
});
afterEach(async () => close());

const notice = (over: Parameters<typeof samplePayload>[0] = {}) => accountDeletionNotificationSchema.parse(samplePayload(over));

describe("eBay account deletion — data removal", () => {
  it("deletes the seller, their listings (and dependent rows) and scrubs their username everywhere", async () => {
    const out = await processAccountDeletion(db, notice({ username: "ClockHub_UK", userId: "u1TestSellerIdClockhub" }));
    expect(out.status).toBe("processed");
    expect(out.result).toEqual({
      matchedBy: "username+userId",
      sellersDeleted: 1,
      listingsDeleted: 2,
      analysesScrubbed: 1,
      scanResultsScrubbed: 1,
      scansScrubbed: 1,
    });

    const sellers = (await db.select().from(schema.sellers)).map((s) => s.sellerId).sort();
    expect(sellers).toEqual(["clockhub_uk2", "homestyle-outlet"]);
    const listings = (await db.select().from(schema.marketplaceListings)).map((l) => l.legacyItemId).sort();
    expect(listings).toEqual(["211", "311"]);
    const matches = await db.select().from(schema.productListingMatches);
    expect(matches.map((m) => m.listingUuid).sort()).toEqual([seed.listingIds.L211, seed.listingIds.L311].sort());
    expect(await db.select().from(schema.listingSnapshots)).toHaveLength(0); // cascaded with the listing

    const [analysis] = await db.select().from(schema.productAnalysis);
    const text = JSON.stringify(analysis.result);
    expect(text.toLowerCase()).not.toContain('"clockhub_uk"');
    expect(text).toContain(DELETED_USER_LABEL);
    expect(text).toContain('"clockhub_uk2"'); // a different seller with a similar name is untouched
    expect(text).toContain('"homestyle-outlet"');

    const [scan] = await db.select().from(schema.scans);
    expect(scan.name).toBe(`Seller: ${DELETED_USER_LABEL}`);
    expect((scan.params as { seller: string }).seller).toBe(DELETED_USER_LABEL);
    const [result] = await db.select().from(schema.scanResults);
    expect(JSON.stringify(result.data)).not.toContain("clockhub_uk");
  });

  it("keeps a compliance record without any of the user's identifiers", async () => {
    await processAccountDeletion(db, notice());
    const [row] = await db.select().from(schema.ebayAccountDeletions);
    expect(row.status).toBe("processed");
    expect(row.processedAt).toBeInstanceOf(Date);
    expect(row.eventDate?.toISOString()).toBe("2026-10-05T09:43:59.462Z");
    const stored = JSON.stringify(row).toLowerCase();
    for (const secret of ["clockhub_uk", "u1testselleridclockhub", "ny+shz2prbmdj6wvny+sez2pra2dj6wfk4glczagpq+seq=="]) expect(stored).not.toContain(secret);
  });

  it("is idempotent: a re-sent notification changes nothing and reports a duplicate", async () => {
    const first = await processAccountDeletion(db, notice());
    const again = await processAccountDeletion(db, notice());
    expect(again.status).toBe("duplicate");
    expect(again.result).toEqual(first.result);
    expect(await db.select().from(schema.ebayAccountDeletions)).toHaveLength(1);
  });

  it("honours a notification that carries only the immutable userId", async () => {
    const out = await processAccountDeletion(db, notice({ id: "n-userid-only", username: "", userId: "u2TestSellerIdHomestyle" }));
    expect(out.result?.matchedBy).toBe("userId");
    expect(out.result?.sellersDeleted).toBe(1);
    expect(out.result?.listingsDeleted).toBe(1);
    const [analysis] = await db.select().from(schema.productAnalysis);
    expect(JSON.stringify(analysis.result)).not.toContain("homestyle-outlet");
  });

  it("acknowledges users we never stored (nothing to delete)", async () => {
    const out = await processAccountDeletion(db, notice({ id: "n-unknown", username: "never_seen_seller", userId: "u9Unknown" }));
    expect(out).toEqual({
      status: "processed",
      result: { matchedBy: "none", sellersDeleted: 0, listingsDeleted: 0, analysesScrubbed: 0, scanResultsScrubbed: 0, scansScrubbed: 0 },
    });
    expect(await db.select().from(schema.sellers)).toHaveLength(3);
  });

  it("records a failure without partial deletion, then succeeds when eBay retries", async () => {
    const realTransaction = db.transaction.bind(db);
    let failOnce = true;
    (db as unknown as { transaction: typeof db.transaction }).transaction = (async (fn: Parameters<typeof db.transaction>[0]) => {
      if (failOnce) {
        failOnce = false;
        throw new Error("simulated database outage");
      }
      return realTransaction(fn);
    }) as typeof db.transaction;

    await expect(processAccountDeletion(db, notice())).rejects.toThrow("simulated database outage");
    const [failed] = await db.select().from(schema.ebayAccountDeletions);
    expect(failed.status).toBe("failed");
    expect(await db.select().from(schema.sellers)).toHaveLength(3); // nothing half-deleted

    const retry = await processAccountDeletion(db, notice());
    expect(retry.status).toBe("processed");
    const [done] = await db.select().from(schema.ebayAccountDeletions).where(eq(schema.ebayAccountDeletions.notificationId, notice().notification.notificationId));
    expect(done.status).toBe("processed");
    expect(done.error).toBeNull();
  });
});
