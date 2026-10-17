import "server-only";
import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { getDb, schema, type Db } from "@/lib/db/client";
import { ebaySellerSearchLinks, normaliseSellerUsername } from "@/lib/market/search-links";
import { buildSellerProducts, type SellerEvidenceRow, type SellerProductsResult } from "@/lib/market/seller-products";
import { toRow, toSnapshot } from "./market-intelligence-service";

/**
 * Seller market research read model.
 *
 * Loads the public eBay seller pages the user captured with the Companion (stored as market
 * snapshots whose URL carries the seller filter `_ssn`, deliberately NOT linked to any product)
 * and turns them into the seller's observed products. No official eBay API is required, nothing
 * private is read, and a seller we didn't recognise produces an error rather than a guess.
 */

const HISTORY_DAYS = 400;
const MAX_ROWS = 20_000;

export interface SellerMarketView {
  seller: string;
  links: { profile: string; active: string; sold: string } | null;
  research: SellerProductsResult | null;
  /** Set (and links/research left empty) when the username is missing or malformed. */
  error: string | null;
}

export async function getSellerMarketResearch(
  userId: string,
  seller: string,
  opts: { now?: Date; strongSales30?: number; db?: Db } = {},
): Promise<SellerMarketView> {
  const now = opts.now ?? new Date();
  const username = normaliseSellerUsername(seller);
  if (!username) return { seller: (seller ?? "").trim(), links: null, research: null, error: "That doesn't look like an eBay username." };
  const links = ebaySellerSearchLinks(username);
  const db = opts.db ?? (await getDb());

  const since = new Date(now.getTime() - HISTORY_DAYS * 86_400_000);
  const needle = `_ssn=${username.toLowerCase()}`;
  const snapRows = await db
    .select()
    .from(schema.marketSnapshots)
    .where(
      and(
        eq(schema.marketSnapshots.userId, userId),
        isNull(schema.marketSnapshots.productId),
        sql`position(${needle} in lower(${schema.marketSnapshots.sourceUrl})) > 0`,
        gte(schema.marketSnapshots.observedAt, since),
      ),
    )
    .orderBy(desc(schema.marketSnapshots.observedAt))
    .limit(5_000);

  if (!snapRows.length) {
    return { seller: username, links, research: buildSellerProducts({ seller: username, snapshots: [], rows: [], now, strongSales30: opts.strongSales30 }), error: null };
  }

  const obsRows = await db
    .select()
    .from(schema.marketObservations)
    .where(and(eq(schema.marketObservations.userId, userId), inArray(schema.marketObservations.snapshotId, snapRows.map((s) => s.id))))
    .limit(MAX_ROWS);

  const snapshots = snapRows.map(toSnapshot);
  const rows: SellerEvidenceRow[] = obsRows.map((o) => ({ ...toRow(o), identifiers: (o.identifiers as SellerEvidenceRow["identifiers"]) ?? null }));
  const research = buildSellerProducts({ seller: username, snapshots, rows, now, strongSales30: opts.strongSales30 });
  return { seller: username, links, research, error: null };
}
