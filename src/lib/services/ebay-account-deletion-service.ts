import { eq, inArray, or, sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db/client";
import { isSellerPageFor } from "@/lib/market/seller-scope";
import type { AccountDeletionNotification } from "@/lib/providers/ebay/notifications";

/**
 * Honour an eBay Marketplace Account Deletion notification by removing that eBay user's data
 * from everything Arbitra has persisted:
 *   - their seller row (matched by username, or by eBay userId when no username is supplied)
 *   - their listings (cascades to product matches, listing snapshots and sold observations)
 *   - their username inside saved analysis results, scan results, scan parameters and scan names
 * The run is idempotent per notificationId (eBay re-sends until acknowledged) and happens in one
 * transaction. Nothing identifying the eBay user is logged or kept — the compliance log stores only
 * the notification id, dates and counts.
 */

export const DELETED_USER_LABEL = "[deleted eBay user]";

export interface DeletionResult {
  matchedBy: "username" | "userId" | "username+userId" | "none";
  sellersDeleted: number;
  listingsDeleted: number;
  analysesScrubbed: number;
  scanResultsScrubbed: number;
  scansScrubbed: number;
}

export type DeletionOutcome = { status: "processed"; result: DeletionResult } | { status: "duplicate"; result: DeletionResult | null };

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function processAccountDeletion(db: Db, n: AccountDeletionNotification): Promise<DeletionOutcome> {
  const id = n.notification.notificationId;
  const eventDate = n.notification.eventDate && !Number.isNaN(Date.parse(n.notification.eventDate)) ? new Date(n.notification.eventDate) : null;

  const inserted = await db
    .insert(schema.ebayAccountDeletions)
    .values({ notificationId: id, eventDate, status: "processing" })
    .onConflictDoNothing()
    .returning({ id: schema.ebayAccountDeletions.notificationId });
  if (!inserted.length) {
    const [existing] = await db.select().from(schema.ebayAccountDeletions).where(eq(schema.ebayAccountDeletions.notificationId, id)).limit(1);
    if (existing?.status === "processed") return { status: "duplicate", result: existing.result as DeletionResult };
    // a previous attempt failed or was interrupted — deleting again is safe, so retry
    await db.update(schema.ebayAccountDeletions).set({ status: "processing", error: null }).where(eq(schema.ebayAccountDeletions.notificationId, id));
  }

  try {
    const result = await db.transaction(async (tx) => {
      const username = n.notification.data.username?.trim().toLowerCase() || null;
      const userId = n.notification.data.userId?.trim() || null;
      const conds = [];
      if (username) conds.push(eq(schema.sellers.sellerId, username));
      if (userId) conds.push(eq(schema.sellers.ebayUserId, userId));

      const sellers = conds.length
        ? await tx.select({ id: schema.sellers.id, sellerId: schema.sellers.sellerId, ebayUserId: schema.sellers.ebayUserId }).from(schema.sellers).where(or(...conds))
        : [];
      const names = [...new Set([...(username ? [username] : []), ...sellers.map((s) => s.sellerId.toLowerCase())])];

      let listingsDeleted = 0;
      const deletedListingIds: string[] = [];
      let analysesScrubbed = 0;
      let scanResultsScrubbed = 0;
      let scansScrubbed = 0;
      if (names.length) {
        const deleted = await tx
          .delete(schema.marketplaceListings)
          .where(inArray(schema.marketplaceListings.sellerId, names))
          .returning({ id: schema.marketplaceListings.id, listingId: schema.marketplaceListings.listingId });
        listingsDeleted = deleted.length;
        deletedListingIds.push(...deleted.map((d) => d.listingId));

        for (const name of names) {
          const jsonValue = `"${escapeRegex(name)}"`; // the username as a whole JSON string value
          const replacement = `"${DELETED_USER_LABEL}"`;
          const a = await tx
            .update(schema.productAnalysis)
            .set({ result: sql`regexp_replace(${schema.productAnalysis.result}::text, ${jsonValue}, ${replacement}, 'gi')::jsonb` })
            .where(sql`${schema.productAnalysis.result}::text ~* ${jsonValue}`)
            .returning({ id: schema.productAnalysis.id });
          analysesScrubbed += a.length;

          const r = await tx
            .update(schema.scanResults)
            .set({ data: sql`regexp_replace(${schema.scanResults.data}::text, ${jsonValue}, ${replacement}, 'gi')::jsonb` })
            .where(sql`${schema.scanResults.data}::text ~* ${jsonValue}`)
            .returning({ id: schema.scanResults.id });
          scanResultsScrubbed += r.length;

          // scan parameters (seller scans store the username) and human-readable scan names
          const word = `(^|[^A-Za-z0-9._-])${escapeRegex(name)}($|[^A-Za-z0-9._-])`;
          const s = await tx
            .update(schema.scans)
            .set({
              params: sql`regexp_replace(${schema.scans.params}::text, ${jsonValue}, ${replacement}, 'gi')::jsonb`,
              name: sql`regexp_replace(${schema.scans.name}, ${word}, ${`\\1${DELETED_USER_LABEL}\\2`}, 'gi')`,
            })
            .where(sql`${schema.scans.params}::text ~* ${jsonValue} or ${schema.scans.name} ~* ${word}`)
            .returning({ id: schema.scans.id });
          scansScrubbed += s.length;

          // Browser Companion: seller names seen on eBay listing pages the user captured.
          await tx.update(schema.listingObservations).set({ seller: DELETED_USER_LABEL }).where(sql`lower(${schema.listingObservations.seller}) = ${name}`);
          // Market observations: seller names shown on captured eBay results pages.
          await tx.update(schema.marketObservations).set({ seller: DELETED_USER_LABEL }).where(sql`lower(${schema.marketObservations.seller}) = ${name}`);
          await tx
            .update(schema.companionCaptures)
            .set({ payload: sql`regexp_replace(${schema.companionCaptures.payload}::text, ${jsonValue}, ${replacement}, 'gi')::jsonb` })
            .where(sql`${schema.companionCaptures.payload}::text ~* ${jsonValue}`);
          // Seller Intelligence: the user's captures of THIS seller's own search pages (`_ssn=<name>`)
          // are about the deleted user and carry the username in their URL — remove them (their market
          // snapshots and rows cascade). Exact seller filter only: `clockhub_uk` never removes `clockhub_uk2`.
          const pageCaptures = await tx
            .select({ id: schema.companionCaptures.id, url: schema.companionCaptures.sourceUrl })
            .from(schema.companionCaptures)
            .where(sql`position(${name} in lower(${schema.companionCaptures.sourceUrl})) > 0`);
          const captureIds = pageCaptures.filter((p) => isSellerPageFor(p.url, name)).map((p) => p.id);
          if (captureIds.length) await tx.delete(schema.companionCaptures).where(inArray(schema.companionCaptures.id, captureIds));
          const pageSnaps = await tx
            .select({ id: schema.marketSnapshots.id, url: schema.marketSnapshots.sourceUrl })
            .from(schema.marketSnapshots)
            .where(sql`position(${name} in lower(${schema.marketSnapshots.sourceUrl})) > 0`);
          const snapIds = pageSnaps.filter((p) => isSellerPageFor(p.url, name)).map((p) => p.id);
          if (snapIds.length) await tx.delete(schema.marketSnapshots).where(inArray(schema.marketSnapshots.id, snapIds));
        }
      }

      // Commerce Intelligence observations reference listings and sellers only by id — drop those ids too.
      // (seller_observations rows cascade with the seller row.)
      const sellerUuids = sellers.map((s) => s.id);
      if (deletedListingIds.length || sellerUuids.length) {
        const arr = (xs: string[]) => sql`ARRAY[${sql.join(xs.length ? xs.map((x) => sql`${x}`) : [sql`''`], sql`, `)}]::text[]`;
        await tx
          .update(schema.productObservations)
          .set({
            competitorListingIds: sql`${schema.productObservations.competitorListingIds} - ${arr(deletedListingIds)}`,
            competitorSellerKeys: sql`${schema.productObservations.competitorSellerKeys} - ${arr(sellerUuids)}`,
          })
          .where(sql`${schema.productObservations.competitorListingIds} ?| ${arr(deletedListingIds)} or ${schema.productObservations.competitorSellerKeys} ?| ${arr(sellerUuids)}`);
      }

      let sellersDeleted = 0;
      if (sellers.length) {
        const d = await tx.delete(schema.sellers).where(inArray(schema.sellers.id, sellers.map((s) => s.id))).returning({ id: schema.sellers.id });
        sellersDeleted = d.length;
      }

      const byName = !!username && sellers.some((s) => s.sellerId.toLowerCase() === username);
      const byId = !!userId && sellers.some((s) => s.ebayUserId === userId);
      const matchedBy: DeletionResult["matchedBy"] = byName && byId ? "username+userId" : byName ? "username" : byId ? "userId" : "none";
      return { matchedBy, sellersDeleted, listingsDeleted, analysesScrubbed, scanResultsScrubbed, scansScrubbed } satisfies DeletionResult;
    });

    await db
      .update(schema.ebayAccountDeletions)
      .set({ status: "processed", processedAt: new Date(), result, error: null })
      .where(eq(schema.ebayAccountDeletions.notificationId, id));
    return { status: "processed", result };
  } catch (err) {
    await db
      .update(schema.ebayAccountDeletions)
      .set({ status: "failed", error: (err instanceof Error ? err.message : "failed").slice(0, 300) })
      .where(eq(schema.ebayAccountDeletions.notificationId, id))
      .catch(() => {});
    throw err;
  }
}
