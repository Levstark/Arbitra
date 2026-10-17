import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { apiRoute } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { realEvidence } from "@/lib/data-policy";
import { getDb, schema } from "@/lib/db/client";
import { getProductMarketView } from "@/lib/services/market/market-intelligence-service";

/**
 * GET /api/products/:id/market-research — the research state of YOUR product (sold / active
 * captures, freshness, coverage). Read-only: it reads what you captured; it never fetches eBay.
 * The GET EBAY MARKET DATA dialog polls it while open so it can tick off each step.
 */
export const GET = apiRoute<{ id: string }>(async ({ user, params, req }) => {
  const id = z.string().uuid().safeParse(params.id);
  if (!id.success) throw new AppError("NOT_FOUND", "Product not found.");
  const db = await getDb();
  const [owned] = await db.select({ id: schema.products.id }).from(schema.products).where(and(eq(schema.products.id, id.data), eq(schema.products.userId, user.id), realEvidence(schema.products.isDemo))).limit(1);
  if (!owned) throw new AppError("NOT_FOUND", "Product not found.");
  const since = req.nextUrl.searchParams.get("since");
  const sinceMs = since && !Number.isNaN(Date.parse(since)) ? Date.parse(since) : null;
  const { research } = await getProductMarketView(user.id, id.data, new Date(), db, { sessionStartedAt: sinceMs ? new Date(sinceMs).toISOString() : undefined });
  const after = (at: string | null) => (sinceMs === null ? at !== null : at !== null && Date.parse(at) >= sinceMs);
  return {
    state: research.status,
    query: research.query,
    freshness: research.freshness,
    sold: { count: research.sold.count, last30Days: research.sold.last30Days, at: research.sold.freshness.at, capturedThisSession: after(research.sold.freshness.at) },
    active: { count: research.active.count, at: research.active.freshness.at, capturedThisSession: after(research.active.freshness.at) },
    matched: research.coverage.exactRows + research.coverage.strongRows,
    possible: research.coverage.possibleRows,
  };
});
