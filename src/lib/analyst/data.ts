import type { OwnBusinessIntelligence } from "@/lib/ingestion/own-business";
import type { SeasonalView, SeasonalWindow } from "@/lib/intelligence/seasonal";
import type { SellerComparison, SellerDossier, SellerPerformance } from "@/lib/intelligence/seller-intel";
import type { ExternalBrief } from "@/lib/external/evidence";
import type { ProductDossier } from "./dossier";

/**
 * The data bundle the analyst reasons over. The server's structured tools fill it from the
 * existing services (one field per tool family); the pure composer turns it into an answer.
 * Nothing here is generated — every value comes from stored analyses, observations, imports,
 * captures or the user's own Seller Hub data.
 */

export interface SellerBrief {
  dossier: SellerDossier;
  performance: SellerPerformance;
  currency: string;
}

export interface SellerTrend {
  sellerKey: string;
  username: string;
  feedbackGrowth: number | null;
  listingsGrowth: number | null;
  overlapGrowth: number | null;
  since: string | null;
  signals: string[];
}

export interface ListingBrief {
  productId: string;
  /** What was analysed: your own Seller Hub listing title, or Arbitra's listing generated from product facts. */
  basis: "own_listing_title" | "generated";
  analysedTitle: string;
  ownTitle: string | null;
  ownTitleObservedAt: string | null;
  titleScore: { score: number | null; summary: string; reasons: Array<{ label: string; detail: string; impact: string }> };
  suggestedTitles: Array<{ text: string; style: string; rationale: string; score: number | null }>;
  marketTerms: Array<{ term: string; sharePct: number; supported: boolean; inTitle: boolean }>;
  description: {
    placeholders: string[];
    missingSpecifics: string[];
    warnings: string[];
    completeness: { score: number | null; summary: string };
    readability: { score: number | null; summary: string };
  };
  psychology: {
    score: number | null;
    summary: string;
    weakest: Array<{ label: string; score: number | null; summary: string }>;
    recommendations: Array<{ title: string; detail: string; priority: string }>;
    warnings: Array<{ text: string; issue: string; suggestion: string }>;
    disclaimer: string;
  };
  searchVisibility: { score: number | null; summary: string };
  trust: { score: number | null; summary: string; missing: Array<{ title: string; detail: string; priority: string }>; warnings: string[] };
  competitorCount: number;
  isDemo: boolean;
}

export interface CreativeBrief {
  productId: string;
  prompts: Array<{ shot: string; title: string; prompt: string; negativePrompt: string; notes: string[] }>;
  notes: string[];
  facts: { brand: string | null; colour: string | null; size: string | null; material: string | null; featureCount: number; source: string };
}

export interface CaptureBrief {
  id: string;
  productId: string | null;
  sourceDomain: string;
  pageType: string;
  adapter: string;
  provenanceCategory: string;
  capturedAt: string;
  status: string;
  confidence: number;
  unavailable: string[];
}

export interface AnalystData {
  now: Date;
  currency: string;
  minMarginPct: number;
  minProfit: number;
  /** Case files for the products in focus (or the whole portfolio for list questions, capped). */
  dossiers: ProductDossier[];
  /** Every analysed product in one line (for "which product?" prompts and portfolio size). */
  catalogProducts: Array<{ productId: string; title: string; isDemo: boolean; opportunity: number | null; analysedAt: string }>;
  seasonal: { view: SeasonalView; windows: SeasonalWindow[] } | null;
  sellers: SellerBrief[];
  sellerComparison: SellerComparison | null;
  sellerTrends: SellerTrend[];
  ownBusiness: OwnBusinessIntelligence | null;
  /** Extra own-store facts from your Seller Hub imports (OWN STORE VERIFIED). */
  ownStoreExtras: { freePostageSharePct: number | null; ordersWithPostageKnown: number; activeListings: number | null; latestListingReportAt: string | null } | null;
  listings: ListingBrief[];
  creative: CreativeBrief[];
  watchlist: Array<{ productId: string; title: string }>;
  /** Sellers in your research (for "which seller?" prompts). */
  catalogSellers: Array<{ sellerKey: string; username: string; productsOverlapping: number; isDemo: boolean }>;
  captures: CaptureBrief[];
  /** How many products the portfolio has in total (dossiers may be capped). */
  portfolioSize: number;
  /**
   * External Intelligence (Phase 9): your STORED external observations for the products in focus
   * (+ your FX rates). Social interest, news attention, company registration, reference rates and
   * community product data — context only, never sales or demand. Agents never fetch these.
   */
  external: ExternalBrief | null;
  /**
   * Opportunity Radar: candidates Arbitra found in the user's OWN captures and imports (eBay searches,
   * sellers' pages, supplier pages) — not yet researched as products unless productId is set.
   */
  radar: RadarBrief | null;
  toolRuns: Array<{ tool: string; ok: boolean; note: string | null }>;
}

export interface RadarBrief {
  counts: Record<string, number>;
  weakHidden: number;
  items: Array<{
    id: string;
    title: string;
    label: string;
    labelText: string;
    decision: "SELL" | "WATCH" | "AVOID" | "RESEARCH_REQUIRED";
    why: string[];
    productId: string | null;
    href: string | null;
    sources: string[];
    latestAt: string | null;
    demand: string | null;
    soldPrice: number | null;
    supplierPrice: number | null;
    profit: number | null;
    /** What the profit estimate leaves out (e.g. "supplier delivery", "your postage") — never treated as free. */
    profitExcludes: string[];
  }>;
}

export function emptyAnalystData(now: Date, currency = "GBP"): AnalystData {
  return {
    now,
    currency,
    minMarginPct: 20,
    minProfit: 3,
    dossiers: [],
    catalogProducts: [],
    seasonal: null,
    sellers: [],
    sellerComparison: null,
    sellerTrends: [],
    ownBusiness: null,
    ownStoreExtras: null,
    listings: [],
    creative: [],
    watchlist: [],
    catalogSellers: [],
    captures: [],
    portfolioSize: 0,
    external: null,
    radar: null,
    toolRuns: [],
  };
}
