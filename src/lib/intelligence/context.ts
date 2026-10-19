import type { AnalysisResult } from "@/lib/domain/analysis";
import type { ResearchSettings } from "@/lib/domain/settings";
import { isSameProduct, type MarketRow } from "@/lib/market/types";
import { factsFromSourceProduct, type MarketContext, type ProductFacts } from "./core";

/**
 * Adapters from a stored Arbitra analysis (AnalysisResult) to the provider-independent
 * inputs the intelligence modules use. Pure — safe in tests and client components.
 */

export function factsFromAnalysis(result: AnalysisResult): ProductFacts {
  return factsFromSourceProduct(result.product);
}

/** Lowest price meeting BOTH the user's minimum profit and minimum margin (null when unknown). */
export function minViablePrice(result: AnalysisResult): number | null {
  const t = result.profit.targets;
  if (!t) return null;
  const candidates = [t.forMinProfit, t.forMinMargin].filter((v): v is number => v !== null && Number.isFinite(v));
  return candidates.length ? Math.max(...candidates) : null;
}

export function marketContextFromAnalysis(result: AnalysisResult, settings: Pick<ResearchSettings, "currency">): MarketContext {
  const competitors = result.listings.filter((l) => l.role === "competitor");
  return {
    currency: settings.currency,
    competitorTitles: competitors.map((l) => l.listing.title),
    competitorAspectKeys: competitors.map((l) => Object.keys(l.listing.aspects ?? {})),
    medianPrice: result.competition.medianPrice,
    lowestPrice: result.competition.lowestPrice,
    breakEvenPrice: result.profit.targets?.breakEven ?? null,
    minViablePrice: minViablePrice(result),
    freeShippingPct: result.competition.freeShippingPct,
    competitorCount: competitors.length,
    isDemo: result.isDemo,
  };
}

/**
 * Add the eBay listings the user captured for THIS product (same-product matches only, last
 * `days` days) to the listing market context, so Listing Studio and drafts use the competitor
 * vocabulary Arbitra already holds instead of only official-API results. Titles are deduplicated;
 * prices and the competitor count are left to the analysis (asking prices here are never sold prices).
 */
export function withCapturedCompetitors(base: MarketContext, rows: ReadonlyArray<Pick<MarketRow, "itemId" | "title" | "matchClass" | "observedAt">>, now: Date, days = 90): MarketContext {
  const since = now.getTime() - days * 86_400_000;
  const seen = new Set(base.competitorTitles.map((t) => t.trim().toLowerCase()));
  const seenItems = new Set<string>();
  const added: string[] = [];
  for (const r of [...rows].sort((a, b) => b.observedAt.localeCompare(a.observedAt))) {
    const title = (r.title ?? "").trim();
    if (!title || !isSameProduct(r.matchClass) || Date.parse(r.observedAt) < since) continue;
    if (r.itemId && seenItems.has(r.itemId)) continue;
    const k = title.toLowerCase();
    if (seen.has(k)) continue;
    if (r.itemId) seenItems.add(r.itemId);
    seen.add(k);
    added.push(title);
    if (base.competitorTitles.length + added.length >= 120) break;
  }
  if (!added.length) return base;
  return {
    ...base,
    competitorTitles: [...base.competitorTitles, ...added],
    // captured result cards don't show item specifics — unknown, never "none filled".
    // competitorCount stays the analysis count: it describes the listings behind the median price.
    competitorAspectKeys: base.competitorAspectKeys,
  };
}
