import "server-only";
import { realEvidence } from "@/lib/data-policy";
import { and, count, desc, eq, gte, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db/client";
import type { AnalysisResult } from "@/lib/domain/analysis";
import type { VerdictCode } from "@/lib/domain/scoring";

/** Read models for the dashboard, history and competitor research pages. */

export interface AnalysisSummary {
  analysisId: string;
  productId: string;
  title: string;
  imageUrl: string | null;
  isDemo: boolean;
  opportunity: number | null;
  verdict: VerdictCode;
  demand: number | null;
  competition: number | null;
  profit: number | null;
  sourcePrice: number | null;
  medianPrice: number | null;
  sales30: number | null;
  salesSource: string | null;
  uniqueSellers: number | null;
  estimatedProfit: number | null;
  estimatedMargin: number | null;
  dataConfidence: number;
  calculatedAt: string;
}

async function latestAnalysesForUser(userId: string, limit = 200) {
  const db = await getDb();
  const rows = await db
    .select({
      analysisId: schema.productAnalysis.id,
      productId: schema.productAnalysis.productId,
      opportunity: schema.productAnalysis.opportunityScore,
      verdict: schema.productAnalysis.verdict,
      demand: schema.productAnalysis.demandScore,
      competition: schema.productAnalysis.competitionScore,
      profit: schema.productAnalysis.profitScore,
      sourcePrice: schema.productAnalysis.sourcePrice,
      medianPrice: schema.productAnalysis.medianPrice,
      sales30: schema.productAnalysis.sales30d,
      salesSource: schema.productAnalysis.salesSource,
      uniqueSellers: schema.productAnalysis.uniqueSellers,
      competitorCount: schema.productAnalysis.competitorCount,
      estimatedProfit: schema.productAnalysis.estimatedProfit,
      estimatedMargin: schema.productAnalysis.estimatedMargin,
      dataConfidence: schema.productAnalysis.dataConfidence,
      calculatedAt: schema.productAnalysis.calculatedAt,
      isDemo: schema.productAnalysis.isDemo,
      title: schema.products.title,
      imageUrl: schema.products.imageUrl,
    })
    .from(schema.productAnalysis)
    .innerJoin(schema.products, eq(schema.productAnalysis.productId, schema.products.id))
    .where(and(eq(schema.productAnalysis.userId, userId), realEvidence(schema.productAnalysis.isDemo)))
    .orderBy(desc(schema.productAnalysis.calculatedAt))
    .limit(limit);
  return rows.map(
    (r): AnalysisSummary => ({
      ...r,
      uniqueSellers: r.competitorCount ? r.uniqueSellers : null,
      competition: r.competitorCount ? r.competition : null,
      verdict: r.verdict as VerdictCode,
      calculatedAt: r.calculatedAt.toISOString(),
    }),
  );
}

function latestPerProduct(rows: AnalysisSummary[]) {
  const seen = new Map<string, AnalysisSummary>();
  for (const r of rows) if (!seen.has(r.productId)) seen.set(r.productId, r);
  return [...seen.values()];
}

export async function getDashboard(userId: string) {
  const db = await getDb();
  const all = await latestAnalysesForUser(userId, 400);
  const latest = latestPerProduct(all);
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const [usage] = await db
    .select({ n: count() })
    .from(schema.usageEvents)
    .where(and(eq(schema.usageEvents.userId, userId), gte(schema.usageEvents.createdAt, monthStart), inArray(schema.usageEvents.kind, ["analysis", "scan", "seller"])));
  const [watched] = await db.select({ n: count() }).from(schema.watchlists).innerJoin(schema.products, eq(schema.watchlists.productId, schema.products.id)).where(and(eq(schema.watchlists.userId, userId), realEvidence(schema.products.isDemo)));
  const recentScans = await db
    .select({
      id: schema.scans.id,
      name: schema.scans.name,
      type: schema.scans.type,
      status: schema.scans.status,
      processed: schema.scans.processed,
      total: schema.scans.total,
      strongFound: schema.scans.strongFound,
      createdAt: schema.scans.createdAt,
      isDemo: schema.scans.isDemo,
    })
    .from(schema.scans)
    .where(and(eq(schema.scans.userId, userId), realEvidence(schema.scans.isDemo)))
    .orderBy(desc(schema.scans.createdAt))
    .limit(5);

  // score changes: latest vs previous analysis of the same product
  const byProduct = new Map<string, AnalysisSummary[]>();
  for (const r of all) byProduct.set(r.productId, [...(byProduct.get(r.productId) ?? []), r]);
  const changes = [...byProduct.values()]
    .filter((list) => list.length >= 2 && list[0].opportunity !== null && list[1].opportunity !== null && list[0].opportunity !== list[1].opportunity)
    .map((list) => ({ ...list[0], previous: list[1].opportunity!, delta: list[0].opportunity! - list[1].opportunity! }))
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    .slice(0, 5);

  const margins = latest.map((l) => l.estimatedMargin).filter((m): m is number => m !== null);
  return {
    stats: {
      productsAnalysed: latest.length,
      strongOpportunities: latest.filter((l) => l.verdict === "EXCELLENT" || l.verdict === "STRONG").length,
      watched: Number(watched?.n ?? 0),
      averageMargin: margins.length ? Math.round((margins.reduce((a, b) => a + b, 0) / margins.length) * 10) / 10 : null,
      usageThisMonth: Number(usage?.n ?? 0),
    },
    recent: latest.slice(0, 6),
    recentScans,
    changes,
    hasDemo: latest.some((l) => l.isDemo) || recentScans.some((s) => s.isDemo),
  };
}

export async function getHistory(userId: string) {
  const rows = await latestAnalysesForUser(userId, 300);
  const groups = new Map<string, AnalysisSummary[]>();
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  const label = (d: Date) => {
    if (d.toDateString() === today.toDateString()) return "Today";
    if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
    return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
  };
  for (const r of rows) {
    const key = label(new Date(r.calculatedAt));
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.entries()].map(([day, items]) => ({ day, items }));
}

export interface CompetitorRow {
  key: string;
  productId: string;
  productTitle: string;
  productOpportunity: number | null;
  productVerdict: VerdictCode;
  productSellers: number | null;
  role: "competitor" | "similar";
  listingId: string;
  legacyItemId: string | null;
  title: string;
  url: string;
  imageUrl: string | null;
  seller: string;
  feedbackScore: number | null;
  feedbackPct: number | null;
  match: number;
  price: number;
  shipping: number | null;
  sold7: number | null;
  sold30: number | null;
  salesSource: string | null;
  lastSoldAt: string | null;
  listingAgeDays: number | null;
  marginPct: number | null;
  isDemo: boolean;
}

export async function getCompetitorRows(userId: string, productId?: string | null): Promise<CompetitorRow[]> {
  const db = await getDb();
  const latest = latestPerProduct(await latestAnalysesForUser(userId, 300)).filter((a) => !productId || a.productId === productId).slice(0, 60);
  if (!latest.length) return [];
  const results = await db
    .select({ id: schema.productAnalysis.id, result: schema.productAnalysis.result })
    .from(schema.productAnalysis)
    .where(inArray(schema.productAnalysis.id, latest.map((l) => l.analysisId)));
  const byId = new Map(results.map((r) => [r.id, r.result as AnalysisResult]));
  const rows: CompetitorRow[] = [];
  const now = Date.now();
  for (const a of latest) {
    const r = byId.get(a.analysisId);
    if (!r) continue;
    for (const l of r.listings) {
      if (l.role === "excluded") continue;
      rows.push({
        key: `${a.productId}:${l.listing.listingId}`,
        productId: a.productId,
        productTitle: a.title,
        productOpportunity: a.opportunity,
        productVerdict: a.verdict,
        productSellers: a.uniqueSellers,
        role: l.role,
        listingId: l.listing.listingId,
        legacyItemId: l.listing.legacyItemId,
        title: l.listing.title,
        url: l.listing.url,
        imageUrl: l.listing.imageUrl,
        seller: l.listing.seller.username,
        feedbackScore: l.listing.seller.feedbackScore,
        feedbackPct: l.listing.seller.feedbackPercentage,
        match: l.match.score,
        price: l.listing.price,
        shipping: l.listing.shipping,
        sold7: l.sales?.windows[7] ?? null,
        sold30: l.sales?.windows[30] ?? null,
        salesSource: l.sales?.source ?? null,
        lastSoldAt: l.sales?.lastSoldAt ?? null,
        listingAgeDays: l.listing.itemCreationDate ? Math.round((now - new Date(l.listing.itemCreationDate).getTime()) / 86_400_000) : null,
        marginPct: l.estimatedMarginPct,
        isDemo: l.listing.source === "demo",
      });
    }
  }
  return rows;
}

export async function listProductsForPicker(userId: string) {
  const db = await getDb();
  return db
    .select({ id: schema.products.id, title: schema.products.title })
    .from(schema.products)
    .where(and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)))
    .orderBy(desc(schema.products.updatedAt))
    .limit(200);
}
