import type { AnalysisResult } from "@/lib/domain/analysis";
import type { ResearchSettings } from "@/lib/domain/settings";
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
