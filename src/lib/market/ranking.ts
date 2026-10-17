import { logScale } from "@/lib/intelligence/core";
import type { CompetitionLevel, EvidenceLevel } from "./types";

/**
 * MarketRanking — the ARBITRA MARKET RANK.
 *
 * Arbitra does not know eBay's internal best-seller ranking, so it never claims one. It ranks a
 * product against the OTHER products Arbitra has observed (your researched products with market
 * evidence for the same period, the same category when there are enough), on observed selling
 * activity, recent velocity, consistency, competition, saturation, price stability and the
 * quality and quantity of the evidence. Wording: "Top 8% among the 24 comparable products
 * Arbitra has observed" — never "#1 on eBay".
 */

export interface RankInput {
  productId: string;
  category: string | null;
  /** Sales per 30 days for the period (measured, a minimum, or search-level). */
  ratePer30: number | null;
  atLeast: boolean;
  scope: "product" | "search" | null;
  /** 0–1: share of measured windows at MODERATE demand or better. */
  consistency: number;
  competition: CompetitionLevel | null;
  listingsPerMonthlySale: number | null;
  priceStability: "STABLE" | "VARIABLE" | "VOLATILE" | null;
  evidence: EvidenceLevel;
  soldCount: number;
}

export type RankBucket = "TOP_5" | "TOP_10" | "TOP_25" | "MIDDLE_50" | "BOTTOM_25";
export const RANK_BUCKET_LABELS: Record<RankBucket, string> = { TOP_5: "TOP 5%", TOP_10: "TOP 10%", TOP_25: "TOP 25%", MIDDLE_50: "MIDDLE 50%", BOTTOM_25: "BOTTOM 25%" };

export interface MarketRank {
  status: "RANKED" | "NOT_ENOUGH_COMPARABLES" | "NEEDS_MARKET_DATA";
  bucket: RankBucket | null;
  /** "Top N%" — rank ÷ comparables, rounded up. */
  topPct: number | null;
  position: number | null;
  comparables: number;
  scope: "category" | "all";
  score: number | null;
  /** Plain sentence, e.g. "Top 8% among the 24 comparable products Arbitra has observed (30 days)". */
  text: string;
}

export const MIN_COMPARABLES = 5;

const COMP_EASE: Record<CompetitionLevel, number> = { LOW: 1, MODERATE: 0.7, HIGH: 0.4, VERY_HIGH: 0.15 };
const EVIDENCE_Q: Record<EvidenceLevel, number> = { STRONG: 1, MODERATE: 0.7, WEAK: 0.4, RESEARCH_REQUIRED: 0 };

export function eligible(r: RankInput): boolean {
  return r.ratePer30 !== null && r.evidence !== "RESEARCH_REQUIRED";
}

export function rankScore(r: RankInput, strongSales30 = 30): number {
  const velocity = logScale(r.ratePer30 ?? 0, 2 * strongSales30) * (r.atLeast ? 0.9 : 1) * (r.scope === "search" ? 0.85 : 1);
  const competition = r.competition ? COMP_EASE[r.competition] : 0.5;
  const saturation = r.listingsPerMonthlySale === null ? 0.5 : r.listingsPerMonthlySale <= 0.5 ? 1 : r.listingsPerMonthlySale <= 1.5 ? 0.75 : r.listingsPerMonthlySale <= 3 ? 0.45 : 0.2;
  const stability = r.priceStability === "STABLE" ? 1 : r.priceStability === "VARIABLE" ? 0.6 : r.priceStability === "VOLATILE" ? 0.25 : 0.5;
  const quantity = Math.min(1, r.soldCount / 20);
  const quality = EVIDENCE_Q[r.evidence] * 0.7 + quantity * 0.3;
  return Math.round(100 * (0.45 * velocity + 0.15 * r.consistency + 0.15 * competition + 0.1 * saturation + 0.05 * stability + 0.1 * quality));
}

export function bucketFor(topPct: number): RankBucket {
  if (topPct <= 5) return "TOP_5";
  if (topPct <= 10) return "TOP_10";
  if (topPct <= 25) return "TOP_25";
  if (topPct <= 75) return "MIDDLE_50";
  return "BOTTOM_25";
}

export function marketRank(target: RankInput, universe: RankInput[], opts: { strongSales30?: number; periodLabel?: string } = {}): MarketRank {
  const period = opts.periodLabel ? ` (${opts.periodLabel})` : "";
  if (!eligible(target)) return { status: "NEEDS_MARKET_DATA", bucket: null, topPct: null, position: null, comparables: 0, scope: "all", score: null, text: "Needs market data for this period before it can be ranked" };
  const pool = [target, ...universe.filter((u) => u.productId !== target.productId)].filter(eligible);
  const sameCategory = target.category ? pool.filter((u) => u.category && u.category.toLowerCase() === target.category!.toLowerCase()) : [];
  const scope: MarketRank["scope"] = sameCategory.length >= MIN_COMPARABLES ? "category" : "all";
  const set = scope === "category" ? sameCategory : pool;
  const scored = set.map((u) => ({ id: u.productId, score: rankScore(u, opts.strongSales30) }));
  const mine = scored.find((s) => s.id === target.productId)!;
  if (set.length < MIN_COMPARABLES) {
    return { status: "NOT_ENOUGH_COMPARABLES", bucket: null, topPct: null, position: null, comparables: set.length, scope, score: mine.score, text: `Arbitra has market data for ${set.length} product${set.length === 1 ? "" : "s"}${period} — it needs at least ${MIN_COMPARABLES} to rank fairly` };
  }
  // ties share the better position
  const position = 1 + scored.filter((s) => s.score > mine.score).length;
  const topPct = Math.max(1, Math.ceil((position / set.length) * 100));
  const bucket = bucketFor(topPct);
  const where = scope === "category" ? `${target.category} products` : "products";
  const lead = bucket === "MIDDLE_50" ? "Middle 50%" : bucket === "BOTTOM_25" ? "Bottom 25%" : `Top ${topPct}%`;
  return { status: "RANKED", bucket, topPct, position, comparables: set.length, scope, score: mine.score, text: `${lead} among the ${set.length} comparable ${where} Arbitra has observed${period}` };
}
