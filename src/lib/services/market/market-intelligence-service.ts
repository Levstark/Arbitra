import "server-only";
import { and, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { realEvidence } from "@/lib/data-policy";
import { getDb, schema, type Db } from "@/lib/db/client";
import { loadUserSettings } from "../request-cache";
import { seasonalRelevance } from "@/lib/intelligence/seasonal";
import { buildMarketIntelligence, rankInputFor, type MarketIntelligence, type ResearchInput } from "@/lib/market/intelligence";
import { marketRank, type MarketRank } from "@/lib/market/ranking";
import { ebaySearchLinks, marketQuery } from "@/lib/market/search-links";
import { sellerScopeOf } from "@/lib/market/seller-scope";
import { PERIOD_LABELS, PERIODS, type BestOffer, type MarketRow, type MarketSnapshot, type MatchClass, type Period, type RowStatus, type SnapshotKind } from "@/lib/market/types";

/**
 * Loads a user's stored eBay market history and runs the ONE market engine over it. The
 * evidence service (which feeds every product decision), the product page and the market rank
 * all go through `marketIntelligenceFor`, so every screen sees the same numbers.
 */

const HISTORY_DAYS = 400;
const MAX_ROWS = 20_000;

type SnapRow = typeof schema.marketSnapshots.$inferSelect;
type ObsRow = typeof schema.marketObservations.$inferSelect;

export function toSnapshot(r: SnapRow): MarketSnapshot {
  return { id: r.id, capturedAt: r.observedAt.toISOString(), kind: r.kind as SnapshotKind, query: r.query, pageNumber: r.pageNumber, totalResults: r.totalResults, rowsOnPage: r.rowsOnPage, sortedByRecent: r.sortedByRecent, currency: r.currency };
}

export function toRow(r: ObsRow): MarketRow {
  return {
    id: r.id,
    snapshotId: r.snapshotId,
    itemId: r.itemId,
    title: r.title,
    price: r.price,
    postage: r.postage,
    currency: r.currency,
    condition: r.condition,
    seller: r.seller,
    status: r.status as RowStatus,
    endedAt: r.endedAt ? r.endedAt.toISOString() : null,
    quantitySold: r.quantitySold,
    bestOffer: r.bestOffer as BestOffer,
    promoted: r.promoted,
    position: r.position,
    observedAt: r.observedAt.toISOString(),
    matchClass: r.matchClass as MatchClass,
    matchScore: r.matchScore,
  };
}

export interface MarketHistory {
  snapshots: MarketSnapshot[];
  rows: MarketRow[];
}

/** Stored market snapshots + rows per product (last ~400 days). */
export async function loadMarketHistory(db: Db, userId: string, productIds: string[], now: Date = new Date()): Promise<Map<string, MarketHistory>> {
  const out = new Map<string, MarketHistory>();
  const ids = [...new Set(productIds)].slice(0, 500);
  if (!ids.length) return out;
  const since = new Date(now.getTime() - HISTORY_DAYS * 86_400_000);
  const snaps = await db
    .select()
    .from(schema.marketSnapshots)
    .where(and(eq(schema.marketSnapshots.userId, userId), inArray(schema.marketSnapshots.productId, ids), gte(schema.marketSnapshots.observedAt, since)))
    .orderBy(desc(schema.marketSnapshots.observedAt))
    .limit(5_000);
  if (!snaps.length) return out;
  const rows = await db
    .select()
    .from(schema.marketObservations)
    .where(and(eq(schema.marketObservations.userId, userId), inArray(schema.marketObservations.snapshotId, snaps.map((s) => s.id))))
    .limit(MAX_ROWS);
  const rowsBySnap = new Map<string, ObsRow[]>();
  for (const r of rows) {
    const list = rowsBySnap.get(r.snapshotId) ?? [];
    list.push(r);
    rowsBySnap.set(r.snapshotId, list);
  }
  for (const s of snaps) {
    // one seller's search page is Seller Intelligence evidence, never a sample of the product's market
    if (!s.productId || sellerScopeOf(s.sourceUrl).scoped) continue;
    const h = out.get(s.productId) ?? { snapshots: [], rows: [] };
    h.snapshots.push(toSnapshot(s));
    h.rows.push(...(rowsBySnap.get(s.id) ?? []).map(toRow));
    out.set(s.productId, h);
  }
  return out;
}

export interface ProductMeta {
  id: string;
  title: string;
  category: string | null;
  brand?: string | null;
  model?: string | null;
}

/** Run the engine for one product's stored history. */
export function marketIntelligenceFor(p: ProductMeta, history: MarketHistory | undefined, opts: { now: Date; strongSales30: number; research?: ResearchInput | null; decision?: string; sessionStartedAt?: string }): MarketIntelligence {
  const rel = seasonalRelevance({ title: p.title, category: p.category }, opts.now);
  return buildMarketIntelligence({
    identity: { title: p.title, brand: p.brand ?? null, model: p.model ?? null },
    decision: opts.decision,
    sessionStartedAt: opts.sessionStartedAt,
    productId: p.id,
    category: p.category,
    snapshots: history?.snapshots ?? [],
    rows: history?.rows ?? [],
    now: opts.now,
    strongSales30: opts.strongSales30,
    research: opts.research ?? null,
    calendar: { evergreen: rel.evergreen, best: rel.best ? { name: rel.best.name, kind: rel.best.kind } : null },
  });
}

export interface ProductMarketView {
  intel: MarketIntelligence;
  /** Research state for the product page: freshness, coverage, next action, query. */
  research: MarketIntelligence["research"];
  /** Market rank per period against the user's other products with market evidence. */
  rank: Record<Period, MarketRank>;
}

/**
 * The product page's market picture: this product's intelligence plus its ARBITRA MARKET RANK
 * among the user's other researched products (same engine, same settings, same moment).
 */
export async function getProductMarketView(userId: string, productId: string, now: Date = new Date(), dbIn?: Db, opts: { decision?: string; sessionStartedAt?: string } = {}): Promise<ProductMarketView> {
  return computeProductMarketView(await loadProductMarketInput(userId, productId, now, dbIn), opts);
}

export type ProductMarketInput = Awaited<ReturnType<typeof loadProductMarketInput>>;

/** The stored reads behind the market view — can start before the product's decision is known. */
export async function loadProductMarketInput(userId: string, productId: string, now: Date = new Date(), dbIn?: Db) {
  const db = dbIn ?? (await getDb());
  // the universe: every real product of this user that has market snapshots
  const [settings, withMarket] = await Promise.all([
    loadUserSettings(db, userId),
    db
      .selectDistinct({ id: schema.marketSnapshots.productId })
      .from(schema.marketSnapshots)
      .where(and(eq(schema.marketSnapshots.userId, userId), isNotNull(schema.marketSnapshots.productId), gte(schema.marketSnapshots.observedAt, new Date(now.getTime() - HISTORY_DAYS * 86_400_000))))
      .limit(500),
  ]);
  const ids = [...new Set([productId, ...withMarket.map((r) => r.id).filter((x): x is string => Boolean(x))])];
  // products, their market history and research are independent reads over the same ids
  const [products, history, research] = await Promise.all([
    db
      .select({ id: schema.products.id, title: schema.products.title, category: schema.products.category, brand: schema.products.brand, model: schema.products.model })
      .from(schema.products)
      .where(and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo), inArray(schema.products.id, ids))),
    loadMarketHistory(db, userId, ids, now),
    latestResearch(db, userId, ids),
  ]);
  return { productId, now, settings, products, history, research };
}

/** Market intelligence for the product and its ARBITRA MARKET RANK — pure computation over the input. */
export function computeProductMarketView(input: ProductMarketInput, opts: { decision?: string; sessionStartedAt?: string } = {}): ProductMarketView {
  const { productId, now, settings, products, history, research } = input;
  const intel = new Map<string, MarketIntelligence>();
  for (const p of products) intel.set(p.id, marketIntelligenceFor(p, history.get(p.id), { now, strongSales30: settings.strongSales30, research: research.get(p.id) ?? null, ...(p.id === productId ? opts : {}) }));
  const me = products.find((p) => p.id === productId);
  const mine = intel.get(productId) ?? marketIntelligenceFor(me ?? { id: productId, title: "", category: null }, undefined, { now, strongSales30: settings.strongSales30, research: research.get(productId) ?? null, ...opts });
  const rank = Object.fromEntries(
    PERIODS.map((period) => {
      const target = rankInputFor(mine, me?.category ?? null, period, settings.strongSales30);
      const universe = products.filter((p) => p.id !== productId).map((p) => rankInputFor(intel.get(p.id)!, p.category, period, settings.strongSales30));
      return [period, marketRank(target, universe, { strongSales30: settings.strongSales30, periodLabel: PERIOD_LABELS[period] })];
    }),
  ) as Record<Period, MarketRank>;
  return { intel: mine, research: mine.research, rank };
}

/** Latest Product Research per product (search-level fallback for velocity and competition). */
async function latestResearch(db: Db, userId: string, ids: string[]): Promise<Map<string, ResearchInput>> {
  const out = new Map<string, ResearchInput>();
  if (!ids.length) return out;
  const rows = await db
    .select({ productId: schema.marketResearchObservations.productId, query: schema.marketResearchObservations.query, totalSold: schema.marketResearchObservations.totalSold, periodDays: schema.marketResearchObservations.periodDays, sellerCount: schema.marketResearchObservations.sellerCount, observedAt: schema.marketResearchObservations.observedAt })
    .from(schema.marketResearchObservations)
    .where(and(eq(schema.marketResearchObservations.userId, userId), inArray(schema.marketResearchObservations.productId, ids)))
    .orderBy(desc(schema.marketResearchObservations.observedAt));
  for (const r of rows) if (r.productId && !out.has(r.productId)) out.set(r.productId, { query: r.query, totalSold: r.totalSold, periodDays: r.periodDays, sellerCount: r.sellerCount, observedAt: r.observedAt.toISOString() });
  return out;
}

export interface MarketCaptureTarget {
  id: string;
  title: string;
  query: string;
  sold: string;
  active: string;
  snapshots: number;
}

/** The user's own real product with the eBay links to open for a market capture (null if not theirs). */
export async function getMarketCaptureTarget(userId: string, productId: string, dbIn?: Db): Promise<MarketCaptureTarget | null> {
  const db = dbIn ?? (await getDb());
  const [p] = await db
    .select({ id: schema.products.id, title: schema.products.title, brand: schema.products.brand, model: schema.products.model })
    .from(schema.products)
    .where(and(eq(schema.products.id, productId), eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)))
    .limit(1);
  if (!p) return null;
  const query = marketQuery(p);
  let snapshots = 0;
  try {
    const rows = await db.select({ id: schema.marketSnapshots.id }).from(schema.marketSnapshots).where(and(eq(schema.marketSnapshots.userId, userId), eq(schema.marketSnapshots.productId, productId))).limit(1000);
    snapshots = rows.length;
  } catch {
    // market tables not migrated yet — the links still work
  }
  return { id: p.id, title: p.title, query, ...ebaySearchLinks(query), snapshots };
}
