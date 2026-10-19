import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { getDb, schema, type Db } from "@/lib/db/client";
import { ebaySellerSearchLinks, normaliseSellerUsername } from "@/lib/market/search-links";
import { getSellerMarketResearch } from "../market/seller-market-service";
import { loadUserSettings } from "../request-cache";

/**
 * COMPETITOR DATABASE — every eBay seller seen on the result pages you captured (product searches,
 * wider searches and sellers' own pages), deduplicated by username (case-insensitive), with what
 * those pages actually showed: listings seen, dated sales in the period, prices and the products
 * of yours they compete on. Listings without a seller name are never counted as one seller.
 * Nothing is fetched; seller revenue and private data are never estimated.
 */

export const PERIODS = [7, 30, 90] as const;
export type CompetitorSort = "sold" | "listings" | "recent" | "price" | "products" | "name";
const PAGE_SIZE = 50;

export interface CompetitorProfile {
  key: string;
  seller: string;
  listingsSeen: number;
  activeSeen7: number;
  soldInPeriod: number;
  medianSoldPrice: number | null;
  lowPrice: number | null;
  highPrice: number | null;
  yourProducts: number;
  firstSeen: string;
  lastSeen: string;
  links: { profile: string; sold: string; active: string };
}

export interface CompetitorQuery {
  periodDays?: number;
  sort?: CompetitorSort;
  page?: number;
  search?: string;
  minSold?: number;
  overlapOnly?: boolean;
}

export interface CompetitorPage {
  rows: CompetitorProfile[];
  total: number;
  page: number;
  pages: number;
  periodDays: number;
  pageSize: number;
}

const clampPeriod = (d: number | undefined) => (Number.isFinite(d) && d! >= 1 ? Math.min(365, Math.round(d!)) : 30);

/** One page of the competitor database, aggregated in SQL (hundreds of sellers never load at once). */
export async function listCompetitors(userId: string, q: CompetitorQuery = {}, opts: { db?: Db; now?: Date } = {}): Promise<CompetitorPage> {
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  const periodDays = clampPeriod(q.periodDays);
  const since = new Date(now.getTime() - periodDays * 86_400_000);
  const week = new Date(now.getTime() - 7 * 86_400_000);
  const page = Math.max(1, Math.floor(q.page ?? 1));
  const o = schema.marketObservations;
  const key = sql<string>`lower(trim(${o.seller}))`;
  const item = sql`coalesce(${o.itemId}, ${o.title})`;
  const soldInPeriod = sql<number>`count(distinct case when ${o.status} = 'sold' and ${o.endedAt} >= ${since} then ${item} || '|' || to_char(${o.endedAt}, 'YYYY-MM-DD') end)::int`;
  const base = db
    .select({
      key: key.as("key"),
      seller: sql<string>`max(trim(${o.seller}))`.as("seller"),
      listingsSeen: sql<number>`count(distinct ${item})::int`.as("listingsSeen"),
      activeSeen7: sql<number>`count(distinct case when ${o.status} = 'active' and ${o.observedAt} >= ${week} then ${item} end)::int`.as("activeSeen7"),
      soldInPeriod: soldInPeriod.as("soldInPeriod"),
      medianSoldPrice: sql<number | null>`percentile_cont(0.5) within group (order by ${o.price}) filter (where ${o.status} = 'sold' and ${o.endedAt} >= ${since} and ${o.bestOffer} <> 'accepted' and ${o.price} is not null)`.as("medianSoldPrice"),
      lowPrice: sql<number | null>`min(${o.price})`.as("lowPrice"),
      highPrice: sql<number | null>`max(${o.price})`.as("highPrice"),
      yourProducts: sql<number>`count(distinct ${o.productId})::int`.as("yourProducts"),
      firstSeen: sql<string>`min(${o.observedAt})`.as("firstSeen"),
      lastSeen: sql<string>`max(${o.observedAt})`.as("lastSeen"),
    })
    .from(o)
    .where(and(eq(o.userId, userId), sql`${o.seller} is not null and length(trim(${o.seller})) > 0`, q.search ? sql`position(${q.search.trim().toLowerCase().slice(0, 80)} in lower(${o.seller})) > 0` : undefined))
    .groupBy(key)
    .as("competitors");
  const filters = and(q.minSold ? sql`${base.soldInPeriod} >= ${Math.max(0, Math.floor(q.minSold))}` : undefined, q.overlapOnly ? sql`${base.yourProducts} > 0` : undefined);
  const order = {
    sold: [desc(base.soldInPeriod), desc(base.listingsSeen)],
    listings: [desc(base.listingsSeen), desc(base.soldInPeriod)],
    recent: [desc(base.lastSeen)],
    price: [sql`${base.medianSoldPrice} desc nulls last`],
    products: [desc(base.yourProducts), desc(base.soldInPeriod)],
    name: [base.key],
  }[q.sort ?? "sold"];
  const [rows, [{ total }]] = await Promise.all([
    db.select().from(base).where(filters).orderBy(...order, base.key).limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE),
    db.select({ total: sql<number>`count(*)::int` }).from(base).where(filters),
  ]);
  return {
    rows: rows.map((r) => {
      const username = normaliseSellerUsername(r.seller) ?? r.key;
      const l = ebaySellerSearchLinks(username) ?? { profile: `https://www.ebay.co.uk/usr/${encodeURIComponent(username)}`, active: "", sold: "" };
      return {
        key: r.key,
        seller: r.seller,
        listingsSeen: Number(r.listingsSeen),
        activeSeen7: Number(r.activeSeen7),
        soldInPeriod: Number(r.soldInPeriod),
        medianSoldPrice: r.medianSoldPrice === null ? null : Math.round(Number(r.medianSoldPrice) * 100) / 100,
        lowPrice: r.lowPrice === null ? null : Number(r.lowPrice),
        highPrice: r.highPrice === null ? null : Number(r.highPrice),
        yourProducts: Number(r.yourProducts),
        firstSeen: new Date(r.firstSeen).toISOString(),
        lastSeen: new Date(r.lastSeen).toISOString(),
        links: { profile: l.profile, sold: l.sold, active: l.active },
      };
    }),
    total: Number(total),
    page,
    pages: Math.max(1, Math.ceil(Number(total) / PAGE_SIZE)),
    periodDays,
    pageSize: PAGE_SIZE,
  };
}

export interface SellerResearchSummary {
  seller: string;
  productsFound: number;
  sellerPagesCaptured: boolean;
  topProducts: Array<{ title: string; sold30: number | null; typicalPrice: number | null }>;
  captureLinks: { sold: string; active: string } | null;
  error: string | null;
}

/** Research several competitors at once from stored captures, a few at a time (bounded). */
export async function researchCompetitors(userId: string, sellersIn: string[], periodDays: number, opts: { db?: Db; now?: Date; save?: boolean; name?: string } = {}): Promise<{ sessionId: string | null; results: SellerResearchSummary[] }> {
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  const sellers = [...new Set(sellersIn.map((s) => normaliseSellerUsername(s)).filter((s): s is string => Boolean(s)))].slice(0, 25);
  const settings = await loadUserSettings(db, userId);
  const results: SellerResearchSummary[] = new Array(sellers.length);
  let next = 0;
  const worker = async () => {
    while (next < sellers.length) {
      const i = next++;
      const seller = sellers[i];
      try {
        const v = await getSellerMarketResearch(userId, seller, { now, db, strongSales30: settings.strongSales30 });
        const products = v.research?.strongest.length ? v.research.strongest : (v.research?.products ?? []);
        results[i] = {
          seller,
          productsFound: v.research?.products.length ?? 0,
          sellerPagesCaptured: (v.research?.capturedPages ?? 0) > 0,
          topProducts: products.slice(0, 5).map((p) => ({ title: p.title, sold30: p.soldIn30, typicalPrice: p.typicalSoldPrice ?? p.typicalAskingPrice })),
          captureLinks: v.links ? { sold: v.links.sold, active: v.links.active } : null,
          error: v.error,
        };
      } catch (err) {
        results[i] = { seller, productsFound: 0, sellerPagesCaptured: false, topProducts: [], captureLinks: null, error: err instanceof Error ? err.message.slice(0, 200) : "Research failed" };
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  let sessionId: string | null = null;
  if (opts.save !== false && sellers.length) {
    const [row] = await db
      .insert(schema.competitorResearchSessions)
      .values({ userId, name: (opts.name?.trim() || `${sellers.length} competitor${sellers.length === 1 ? "" : "s"} · ${now.toLocaleDateString("en-GB")}`).slice(0, 120), sellers, periodDays: clampPeriod(periodDays), results })
      .returning({ id: schema.competitorResearchSessions.id });
    sessionId = row.id;
  }
  return { sessionId, results };
}

export async function listResearchSessions(userId: string, db?: Db) {
  const d = db ?? (await getDb());
  return d.select({ id: schema.competitorResearchSessions.id, name: schema.competitorResearchSessions.name, sellers: schema.competitorResearchSessions.sellers, periodDays: schema.competitorResearchSessions.periodDays, createdAt: schema.competitorResearchSessions.createdAt }).from(schema.competitorResearchSessions).where(eq(schema.competitorResearchSessions.userId, userId)).orderBy(desc(schema.competitorResearchSessions.createdAt)).limit(50);
}

export async function getResearchSession(userId: string, id: string, db?: Db) {
  const d = db ?? (await getDb());
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await d.select().from(schema.competitorResearchSessions).where(and(eq(schema.competitorResearchSessions.id, id), eq(schema.competitorResearchSessions.userId, userId))).limit(1);
  return row ? { ...row, results: (row.results as SellerResearchSummary[]) ?? [], sellers: (row.sellers as string[]) ?? [] } : null;
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  // spreadsheet formula injection guard
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** CSV of a competitor page or a saved research session (what the captures showed — nothing estimated). */
export function competitorsCsv(rows: CompetitorProfile[], periodDays: number): string {
  const head = ["Seller", "Listings seen", "Active seen (7 days)", `Dated sales seen (${periodDays} days)`, "Median sold price", "Lowest price", "Highest price", "Your products overlapping", "First seen", "Last seen", "Profile"];
  return [head, ...rows.map((r) => [r.seller, r.listingsSeen, r.activeSeen7, r.soldInPeriod, r.medianSoldPrice, r.lowPrice, r.highPrice, r.yourProducts, r.firstSeen, r.lastSeen, r.links.profile])].map((r) => r.map(csvCell).join(",")).join("\n");
}

export function sessionCsv(results: SellerResearchSummary[]): string {
  const head = ["Seller", "Seller pages captured", "Products found", "Product", "Sold (30 days, observed)", "Typical price"];
  const lines: unknown[][] = [];
  for (const r of results) {
    if (!r.topProducts.length) lines.push([r.seller, r.sellerPagesCaptured ? "yes" : "no", r.productsFound, "", "", ""]);
    for (const p of r.topProducts) lines.push([r.seller, r.sellerPagesCaptured ? "yes" : "no", r.productsFound, p.title, p.sold30, p.typicalPrice]);
  }
  return [head, ...lines].map((r) => r.map(csvCell).join(",")).join("\n");
}
