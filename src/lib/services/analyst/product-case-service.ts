import "server-only";
import { getDb, type Db } from "@/lib/db/client";
import { buildCase, type ProductCase } from "@/lib/analyst/case";
import { decisionFromVerdict, type Decision, type EvidenceStrength } from "@/lib/analyst/decision";
import { EvidencePool } from "@/lib/analyst/provenance";
import type { AnalysisResult } from "@/lib/domain/analysis";
import type { ResearchSettings } from "@/lib/domain/settings";
import { researchSold30 } from "@/lib/intelligence/evidence";
import { loadUserSettings } from "../intelligence/observation-service";
import { buildDossiers } from "./dossier-service";

/**
 * The analyst case for one product — the single source of truth for its decision on every
 * screen (product page, Command Center, watchlist, history, AI Analyst, agents).
 */
export async function getProductCase(userId: string, productId: string, now = new Date(), dbIn?: Db): Promise<{ case: ProductCase; result: AnalysisResult; settings: ResearchSettings } | null> {
  const db = dbIn ?? (await getDb());
  const [bundle, settings] = await Promise.all([buildDossiers(db, userId, { productIds: [productId], now }), loadUserSettings(db, userId)]);
  const d = bundle.dossiers[0];
  const result = bundle.results.get(productId);
  if (!d || !result) return null;
  return { case: buildCase(d, new EvidencePool(now), { now, minMarginPct: settings.minMarginPct }), result, settings };
}

export interface ProductDecisionSummary {
  decision: Decision;
  strength: EvidenceStrength;
  opportunity: number | null;
  marginPct: number | null;
  netProfit: number | null;
  demand: number | null;
  competition: number | null;
  profitability: number | null;
  /** ≈ sold per 30 days from Product Research (search-level) or your own sales; null when unknown. */
  sold30: number | null;
  sold30Scope: "own" | "search" | "matched" | null;
  sellers: number | null;
}

/** Decisions for many products at once (lists: watchlist, history, analyse, discover). */
export async function getProductDecisions(userId: string, productIds: string[], now = new Date(), dbIn?: Db): Promise<Map<string, ProductDecisionSummary>> {
  const out = new Map<string, ProductDecisionSummary>();
  const ids = [...new Set(productIds)].slice(0, 50);
  if (!ids.length) return out;
  const db = dbIn ?? (await getDb());
  const [bundle, settings] = await Promise.all([buildDossiers(db, userId, { productIds: ids, limit: 50, now }), loadUserSettings(db, userId)]);
  const pool = new EvidencePool(now);
  for (const d of bundle.dossiers) {
    const c = buildCase(d, pool, { now, minMarginPct: settings.minMarginPct });
    out.set(d.productId, summarizeProductCase(c));
  }
  return out;
}

/** Reuse an already computed authoritative case on overview screens. */
export function summarizeProductCase(c: ProductCase): ProductDecisionSummary {
  const d = c.d;
    const r = d.evidence?.research ?? null;
    const market = d.evidence?.market;
    const matched = d.salesEvidence === "observed" && market?.demandScope === "product";
    const sold30 = matched ? market.sales30 : d.salesEvidence === "research" && r ? researchSold30(r) : d.salesEvidence === "own_sales" ? (d.evidence?.ownSales?.units30 ?? null) : null;
    return {
      decision: decisionFromVerdict(c.verdict.code),
      strength: c.strength.strength,
      opportunity: d.opportunity.score,
      marginPct: d.profit.marginPct,
      netProfit: d.profit.netProfit,
      demand: d.scores.demand.score,
      competition: d.scores.competition.score,
      profitability: d.scores.profitability.score,
      sold30: sold30 === null ? null : Math.round(sold30),
      sold30Scope: sold30 === null ? null : matched ? "matched" : d.salesEvidence === "own_sales" ? "own" : "search",
      sellers: market?.competition.scope === "product" ? market.competition.sellers : d.market.uniqueSellers ?? r?.sellerCount ?? null,
    };
}
