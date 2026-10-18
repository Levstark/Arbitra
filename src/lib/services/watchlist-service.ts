import "server-only";
import { realEvidence } from "@/lib/data-policy";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema, type Db } from "@/lib/db/client";
import type { AnalysisResult } from "@/lib/domain/analysis";
import { AppError } from "@/lib/api/errors";
import type { ProductDossier } from "@/lib/analyst/dossier";
import { buildCase } from "@/lib/analyst/case";
import { decisionFromVerdict, DECISION_LABELS } from "@/lib/analyst/decision";
import { EvidencePool } from "@/lib/analyst/provenance";
import { researchSold30 } from "@/lib/intelligence/evidence";
import { buildDossiers } from "./analyst/dossier-service";
import { loadUserSettings } from "./intelligence/observation-service";

/** Watchlist: saved products with "then → now" comparisons. */

export interface WatchMetrics {
  supplierPrice: number | null;
  medianPrice: number | null;
  competitors: number | null;
  sales30: number | null;
  opportunity: number | null;
  margin: number | null;
  verdict: string | null;
  at: string | null;
}

export function metricsFrom(result: AnalysisResult | null | undefined, at?: Date | string | null): WatchMetrics {
  if (!result) return { supplierPrice: null, medianPrice: null, competitors: null, sales30: null, opportunity: null, margin: null, verdict: null, at: null };
  return {
    supplierPrice: result.profit.supplierPrice.value,
    medianPrice: result.competition.medianPrice,
    competitors: result.listings.length ? result.competition.uniqueSellers : null,
    sales30: result.sales.windows[30].value,
    opportunity: result.opportunity,
    margin: result.profit.result?.marginPct ?? null,
    verdict: result.verdict.code,
    at: at ? new Date(at).toISOString() : result.calculatedAt,
  };
}

/**
 * Watch metrics from the canonical analyst case — the same numbers and decision the product page
 * shows (imported research, supplier captures and analysis combined; nothing estimated).
 */
export function metricsFromDossier(d: ProductDossier, decisionLabel: string, at?: string | null): WatchMetrics {
  const r = d.evidence?.research ?? null;
  const sold30 = d.salesEvidence === "research" && r ? researchSold30(r) : d.salesEvidence === "own_sales" ? (d.evidence?.ownSales?.units30 ?? null) : null;
  return {
    supplierPrice: d.profit.supplierPrice,
    medianPrice: d.market.medianPrice,
    competitors: d.market.uniqueSellers ?? r?.sellerCount ?? null,
    sales30: sold30 === null ? null : Math.round(sold30),
    opportunity: d.opportunity.score,
    margin: d.profit.marginPct === null ? null : Math.round(d.profit.marginPct * 10) / 10,
    verdict: decisionLabel,
    at: at ?? d.analysedAt,
  };
}

async function caseMetrics(db: Db, userId: string, productIds: string[]): Promise<Map<string, WatchMetrics>> {
  const out = new Map<string, WatchMetrics>();
  if (!productIds.length) return out;
  const now = new Date();
  const [bundle, settings] = await Promise.all([buildDossiers(db, userId, { productIds, limit: 50, now }), loadUserSettings(db, userId)]);
  const pool = new EvidencePool(now);
  for (const d of bundle.dossiers) {
    const c = buildCase(d, pool, { now, minMarginPct: settings.minMarginPct });
    out.set(d.productId, metricsFromDossier(d, DECISION_LABELS[decisionFromVerdict(c.verdict.code)]));
  }
  return out;
}

export type WatchStatus = "IMPROVING" | "DECLINING" | "UNCHANGED" | "NEW";

export function watchStatus(baseline: WatchMetrics, current: WatchMetrics): WatchStatus {
  if (!baseline.at || baseline.at === current.at) return "NEW";
  let score = 0;
  if (baseline.opportunity !== null && current.opportunity !== null) score += Math.sign(current.opportunity - baseline.opportunity) * (Math.abs(current.opportunity - baseline.opportunity) >= 3 ? 2 : 0);
  if (baseline.supplierPrice !== null && current.supplierPrice !== null && current.supplierPrice !== baseline.supplierPrice) score += current.supplierPrice < baseline.supplierPrice ? 1 : -1;
  if (baseline.competitors !== null && current.competitors !== null && current.competitors !== baseline.competitors) score += current.competitors < baseline.competitors ? 1 : -1;
  if (score > 0) return "IMPROVING";
  if (score < 0) return "DECLINING";
  return "UNCHANGED";
}

export async function addToWatchlist(userId: string, productId: string, note?: string | null, dbIn?: Db) {
  const db = dbIn ?? (await getDb());
  const [p] = await db.select({ id: schema.products.id }).from(schema.products).where(and(eq(schema.products.id, productId), and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)))).limit(1);
  if (!p) throw new AppError("NOT_FOUND", "Product not found.");
  const [latest] = await db
    .select({ result: schema.productAnalysis.result, calculatedAt: schema.productAnalysis.calculatedAt })
    .from(schema.productAnalysis)
    .where(eq(schema.productAnalysis.productId, productId))
    .orderBy(desc(schema.productAnalysis.calculatedAt))
    .limit(1);
  const fromCase = (await caseMetrics(db, userId, [productId]).catch(() => new Map<string, WatchMetrics>())).get(productId);
  const baseline = fromCase ? { ...fromCase, at: latest?.calculatedAt ? latest.calculatedAt.toISOString() : fromCase.at } : metricsFrom(latest?.result as AnalysisResult | undefined, latest?.calculatedAt);
  const [row] = await db
    .insert(schema.watchlists)
    .values({ userId, productId, note: note ?? null, baseline })
    .onConflictDoUpdate({ target: [schema.watchlists.userId, schema.watchlists.productId], set: { note: note ?? null } })
    .returning();
  return row;
}

export async function removeFromWatchlist(userId: string, id: string) {
  const db = await getDb();
  // accept either the watchlist row id or the product id
  const res = await db
    .delete(schema.watchlists)
    .where(and(eq(schema.watchlists.userId, userId), eq(schema.watchlists.id, id)))
    .returning({ id: schema.watchlists.id });
  if (res.length) return;
  const res2 = await db
    .delete(schema.watchlists)
    .where(and(eq(schema.watchlists.userId, userId), eq(schema.watchlists.productId, id)))
    .returning({ id: schema.watchlists.id });
  if (!res2.length) throw new AppError("NOT_FOUND", "That product isn't on your watchlist.");
}

export async function listWatchlist(userId: string) {
  const db = await getDb();
  const rows = await db
    .select({
      id: schema.watchlists.id,
      note: schema.watchlists.note,
      baseline: schema.watchlists.baseline,
      createdAt: schema.watchlists.createdAt,
      product: schema.products,
    })
    .from(schema.watchlists)
    .innerJoin(schema.products, eq(schema.watchlists.productId, schema.products.id))
    .where(and(eq(schema.watchlists.userId, userId), realEvidence(schema.products.isDemo)))
    .orderBy(desc(schema.watchlists.createdAt));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.product.id);
  // latest analysis per watched product (not every historical result), alerts and the canonical
  // case metrics are independent reads
  const [analyses, alerts, byCase] = await Promise.all([
    db
      .selectDistinctOn([schema.productAnalysis.productId], { productId: schema.productAnalysis.productId, result: schema.productAnalysis.result, calculatedAt: schema.productAnalysis.calculatedAt })
      .from(schema.productAnalysis)
      .where(and(eq(schema.productAnalysis.userId, userId), inArray(schema.productAnalysis.productId, ids)))
      .orderBy(schema.productAnalysis.productId, desc(schema.productAnalysis.calculatedAt), desc(schema.productAnalysis.id)),
    db.select().from(schema.alerts).where(and(eq(schema.alerts.userId, userId), inArray(schema.alerts.productId, ids))),
    caseMetrics(db, userId, ids).catch(() => new Map<string, WatchMetrics>()),
  ]);
  const latestByProduct = new Map<string, { result: AnalysisResult; calculatedAt: Date }>();
  for (const a of analyses) if (!latestByProduct.has(a.productId)) latestByProduct.set(a.productId, { result: a.result as AnalysisResult, calculatedAt: a.calculatedAt });
  return rows.map((r) => {
    const latest = latestByProduct.get(r.product.id);
    const caseCurrent = byCase.get(r.product.id);
    const current = caseCurrent ? { ...caseCurrent, at: latest?.calculatedAt ? latest.calculatedAt.toISOString() : caseCurrent.at } : metricsFrom(latest?.result, latest?.calculatedAt);
    const baseline = r.baseline as WatchMetrics;
    return {
      id: r.id,
      note: r.note,
      createdAt: r.createdAt,
      product: { id: r.product.id, title: r.product.title, imageUrl: r.product.imageUrl, isDemo: r.product.isDemo, sourceUrl: r.product.sourceUrl, asin: r.product.asin },
      baseline,
      current,
      status: watchStatus(baseline, current),
      alerts: alerts.filter((a) => a.productId === r.product.id),
    };
  });
}
