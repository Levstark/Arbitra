import type { AnalysisResult } from "@/lib/domain/analysis";
import type { DataSource } from "@/lib/domain/types";
import type { ImportedEvidence } from "./evidence";
import type { ProductObservation } from "./observations";
import type { OpportunityIntelligence } from "./opportunity";

/**
 * Turn one stored analysis (+ the intelligence computed from it) into a ProductObservation.
 * Only values the analysis actually contains are recorded; anything unknown stays null.
 */
export function observationFromAnalysis(args: {
  productId: string;
  result: AnalysisResult;
  intel: OpportunityIntelligence;
  /** sellers.id UUIDs of the competitor set (never usernames). */
  sellerKeys: string[];
  /** Imported evidence the intelligence was computed with (only recorded when it was applied). */
  evidence?: ImportedEvidence | null;
  /** "import" when a data import / capture created this observation (observedAt is then the import time). */
  trigger?: "analysis" | "import";
  observedAt?: string;
}): ProductObservation {
  const { result: r, intel } = args;
  const ev = intel.importedEvidence.applied ? (args.evidence ?? null) : null;
  const ep = intel.evidenceProfit;
  const competitors = r.listings.filter((l) => l.role === "competitor");
  const similar = r.listings.filter((l) => l.role === "similar").length;
  const listingSource: DataSource = r.listings[0]?.listing.source ?? r.product.source;
  const hasMarket = r.listings.length > 0;
  return {
    productId: args.productId,
    observedAt: args.observedAt ?? r.calculatedAt,
    isDemo: r.isDemo,
    dataSource: listingSource,
    supplierPrice: ep ? ep.supplierPrice : r.profit.supplierPrice.value,
    supplierPriceSource: ep && ev?.supplier && ep.supplierPrice === ev.supplier.price ? "supplier_observation" : r.profit.supplierPrice.value === null ? null : r.profit.supplierPrice.source,
    marketMedianPrice: r.competition.medianPrice,
    marketLowestPrice: r.competition.lowestPrice,
    marketHighestPrice: r.competition.highestPrice,
    competitorCount: hasMarket ? competitors.length : null,
    uniqueSellers: hasMarket ? r.competition.uniqueSellers : null,
    similarCount: hasMarket ? similar : null,
    competitorListingIds: [...new Set(competitors.map((c) => c.listing.listingId))],
    competitorSellerKeys: [...new Set(args.sellerKeys)],
    marginPct: ep ? ep.marginPct : (r.profit.result?.marginPct ?? null),
    netProfit: ep ? ep.profit : (r.profit.result?.profit ?? null),
    matchConfidence: r.matchConfidence,
    dataConfidence: intel.confidence.score,
    opportunityScore: intel.opportunity.score,
    demandScore: intel.scores.demand.score,
    competitionScore: intel.scores.competition.score,
    profitabilityScore: intel.scores.profitability.score,
    riskScore: intel.scores.risk.score,
    momentumScore: intel.scores.momentum.score,
    classification: intel.classification.code,
    salesEvidence: intel.salesEvidence,
    sellThroughPct: ev?.research?.sellThroughPct ?? null,
    researchSellerCount: ev?.research?.sellerCount ?? null,
    researchAvgSoldPrice: ev?.research?.avgSoldPrice ?? null,
    searchInterest: ev?.trend?.latestValue ?? null,
    stockStatus: ev?.supplier?.stockStatus ?? null,
    reviewRating: ev?.reviews?.averageRating ?? (r.product.rating.source === "browser_observed" ? r.product.rating.value : null),
    reviewCount: ev?.reviews?.reviewCount ?? (r.product.reviewCount.source === "browser_observed" ? r.product.reviewCount.value : null),
    evidenceSources: intel.evidenceBadges,
    trigger: args.trigger ?? "analysis",
  };
}
