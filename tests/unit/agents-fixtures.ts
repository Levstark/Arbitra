import { emptyAnalystData, type AnalystData, type ListingBrief, type CreativeBrief } from "@/lib/analyst/data";
import type { ProductDossier } from "@/lib/analyst/dossier";
import { planQuery } from "@/lib/analyst/planner";

/** Shared fixtures for the multi-agent tests (pure data — nothing generated at random). */

export const NOW = new Date("2026-10-06T12:00:00Z");
const DAY = 86_400_000;
export const iso = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY).toISOString();

export const PID = {
  fountain: "00000000-0000-4000-8000-0000000000a1",
  lamp: "00000000-0000-4000-8000-0000000000a2",
  bed: "00000000-0000-4000-8000-0000000000a3",
  knife: "00000000-0000-4000-8000-0000000000a4",
};

/** A well-evidenced SELL product (eBay Product Research sold data + a fresh supplier capture). */
export function dossier(over: Partial<ProductDossier> = {}): ProductDossier {
  const productId = over.productId ?? PID.fountain;
  const base: ProductDossier = {
    productId,
    title: "Quiet Pet Fountain",
    category: "Pet Supplies",
    href: `/products/${productId}`,
    isDemo: false,
    isCaptureProduct: false,
    currency: "GBP",
    analysedAt: iso(1),
    marketSource: "ebay_api",
    opportunity: { score: 78, summary: "Strong" },
    classification: { code: "SELL", label: "SELL — strong candidate", summary: "Opportunity 78/100 with 4 supporting signals.", concerns: [], supports: ["Demand from research"], checks: [] },
    scores: { demand: { score: 72, summary: "research" }, competition: { score: 30, summary: "few sellers" }, profitability: { score: 70, summary: "" }, risk: { score: 20, summary: "" }, momentum: { score: 60, summary: "" }, dataConfidence: { score: 75, summary: "" } },
    intelConfidence: { level: "HIGH", score: 75 },
    salesEvidence: "research",
    historicalSalesUnavailable: false,
    market: { medianPrice: 26, lowestPrice: 22, uniqueSellers: 6, competitorCount: 8, freeShippingPct: 80, topSellerShare: 0.2, priceConcentration: 0.1, source: "ebay_api" },
    profit: { supplierPrice: 11, supplierPriceSource: "supplier_observation", salePrice: 27.99, salePriceBasis: "research_sold", netProfit: 9.5, marginPct: 34, roiPct: 80, breakEven: 15, minViable: 18, riskAdjusted: 9, meetsMinProfit: true, meetsMinMargin: true, missing: [], warnings: [], assumptions: ["Fees from your settings"] },
    evidence: {
      research: { id: "r1", query: "pet fountain", avgSoldPrice: 27.99, soldPriceMin: 20, soldPriceMax: 35, sellThroughPct: 64, totalSold: 520, sellerCount: 30, avgShipping: 0, freeShippingPct: 80, trend: "up", periodDays: 90, currency: "GBP", observedAt: iso(2), confidence: 0.85 },
      supplier: { id: "s1", supplier: "Amazon UK", title: "Fountain", price: 11, postage: 0, currency: "GBP", stockStatus: "in_stock", deliveryDaysMax: 2, productUrl: null, observedAt: iso(1), confidence: 0.8, viaCompanion: true },
      trend: null,
      ownSales: null,
    },
    importedApplied: true,
    importedNote: null,
    ownListing: null,
    seasonal: null,
    productRisks: [],
    signals: [],
    history: { count: 2, first: iso(10), latest: iso(1), previousAt: iso(10), changes: [], classificationChange: null },
    watched: false,
    captures: { count: 1, latestAt: iso(1) },
    evidenceBadges: ["EBAY_PRODUCT_RESEARCH", "SUPPLIER_OBSERVATION"],
  };
  return { ...base, ...over, href: `/products/${productId}` };
}

/** SELL classification, but no sold data at all (demand unevidenced). */
export function noSoldData(over: Partial<ProductDossier> = {}): ProductDossier {
  const d = dossier(over);
  return {
    ...d,
    salesEvidence: "none",
    historicalSalesUnavailable: true,
    scores: { ...d.scores, demand: { score: null, summary: "HISTORICAL SALES DATA UNAVAILABLE" } },
    evidence: { ...d.evidence!, research: null },
    profit: { ...d.profit, salePrice: 26, salePriceBasis: "market_asking", marginPct: 31, netProfit: 8.2 },
    ...over,
  };
}

export function listingBrief(productId: string, over: Partial<ListingBrief> = {}): ListingBrief {
  return {
    productId,
    basis: "generated",
    analysedTitle: "Quiet Pet Fountain 2L Silent Pump Cat Dog Water Dispenser",
    ownTitle: null,
    ownTitleObservedAt: null,
    titleScore: { score: 62, summary: "Front-loads the product type", reasons: [{ label: "Length", detail: "Under 60 characters", impact: "negative" }] },
    suggestedTitles: [{ text: "Quiet Pet Fountain 2L Silent Pump Water Dispenser for Cats & Dogs", style: "Keyword-first", rationale: "Uses supported terms", score: 78 }],
    marketTerms: [{ term: "silent", sharePct: 60, supported: true, inTitle: true }, { term: "filter", sharePct: 45, supported: true, inTitle: false }],
    description: { placeholders: ["Warranty"], missingSpecifics: ["Material"], warnings: [], completeness: { score: 55, summary: "Missing two specifics" }, readability: { score: 70, summary: "Clear" } },
    psychology: { score: 58, summary: "Benefit framing could be stronger", weakest: [{ label: "Risk reversal", score: 30, summary: "No returns promise shown" }], recommendations: [{ title: "State the returns policy", detail: "UK buyers look for 30-day returns", priority: "high" }], warnings: [], disclaimer: "Behavioural heuristics, not guarantees." },
    searchVisibility: { score: 66, summary: "Good keyword coverage" },
    trust: { score: 50, summary: "Some trust signals missing", missing: [{ title: "Returns policy", detail: "Not stated", priority: "high" }], warnings: [] },
    competitorCount: 12,
    isDemo: false,
    ...over,
  };
}

export function creativeBrief(productId: string): CreativeBrief {
  return {
    productId,
    prompts: [{ shot: "hero", title: "Hero shot", prompt: "Product on a clean white background, front view", negativePrompt: "text, logos", notes: [] }, { shot: "scale", title: "Scale reference", prompt: "Fountain next to a cat for size", negativePrompt: "text", notes: [] }],
    notes: ["Built from product facts only"],
    facts: { brand: null, colour: "white", size: "2L", material: null, featureCount: 3, source: "ebay_api" },
  };
}

export function data(dossiers: ProductDossier[], over: Partial<AnalystData> = {}): AnalystData {
  return {
    ...emptyAnalystData(NOW),
    dossiers,
    catalogProducts: dossiers.map((d) => ({ productId: d.productId, title: d.title, isDemo: d.isDemo, opportunity: d.opportunity.score, analysedAt: d.analysedAt! })),
    portfolioSize: dossiers.length,
    ...over,
  };
}

export const plan = (q: string, ds: ProductDossier[], extra: { contextProductIds?: string[]; sellers?: Array<{ sellerKey: string; username: string }> } = {}) =>
  planQuery({ question: q, mode: "AUTO", now: NOW, catalog: { products: ds.map((x) => ({ productId: x.productId, title: x.title, category: x.category })), sellers: extra.sellers ?? [] }, contextProductIds: extra.contextProductIds });
