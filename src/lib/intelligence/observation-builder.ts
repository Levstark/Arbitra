import type { AnalysisResult } from "@/lib/domain/analysis";
import type { DataSource } from "@/lib/domain/types";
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
}): ProductObservation {
  const { result: r, intel } = args;
  const competitors = r.listings.filter((l) => l.role === "competitor");
  const similar = r.listings.filter((l) => l.role === "similar").length;
  const listingSource: DataSource = r.listings[0]?.listing.source ?? r.product.source;
  const hasMarket = r.listings.length > 0;
  return {
    productId: args.productId,
    observedAt: r.calculatedAt,
    isDemo: r.isDemo,
    dataSource: listingSource,
    supplierPrice: r.profit.supplierPrice.value,
    supplierPriceSource: r.profit.supplierPrice.value === null ? null : r.profit.supplierPrice.source,
    marketMedianPrice: r.competition.medianPrice,
    marketLowestPrice: r.competition.lowestPrice,
    marketHighestPrice: r.competition.highestPrice,
    competitorCount: hasMarket ? competitors.length : null,
    uniqueSellers: hasMarket ? r.competition.uniqueSellers : null,
    similarCount: hasMarket ? similar : null,
    competitorListingIds: [...new Set(competitors.map((c) => c.listing.listingId))],
    competitorSellerKeys: [...new Set(args.sellerKeys)],
    marginPct: r.profit.result?.marginPct ?? null,
    netProfit: r.profit.result?.profit ?? null,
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
  };
}
