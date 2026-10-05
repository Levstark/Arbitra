import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { factsFromAnalysis, marketContextFromAnalysis } from "@/lib/intelligence/context";
import { creativePrompts } from "@/lib/intelligence/creative";
import { buildMarketPulse } from "@/lib/intelligence/market-pulse";
import { analyseOpportunity } from "@/lib/intelligence/opportunity";
import { buildSellerDossier, compareSellers, sellerProductPerformance } from "@/lib/intelligence/seller-intel";
import { TooltipProvider } from "@/components/ui/tooltip";
import { OpportunityIntelligenceCard } from "@/components/intelligence/opportunity/opportunity-card";
import { ObservationHistoryCard } from "@/components/intelligence/opportunity/observation-history-card";
import { MarketPulseView, PulseFiltersForm } from "@/components/intelligence/pulse/market-pulse-view";
import { SellerComparisonView, SellerDossierView } from "@/components/intelligence/sellers/seller-views";
import { ListingStudio } from "@/components/intelligence/listing/listing-studio";
import { BehaviouralPanel } from "@/components/intelligence/behavioural/behavioural-panel";
import { ReviewIntelligencePanel } from "@/components/intelligence/reviews/review-panel";
import { AutopsyPanel } from "@/components/intelligence/autopsy/autopsy-panel";
import { ProfitIntelligence } from "@/components/intelligence/profit/profit-intelligence";
import { ImageAnalyser, PromptList } from "@/components/intelligence/creative/creative-studio";
import { emptyDraft } from "@/lib/intelligence/core";
import { demoAnalysis, liveLikeAnalysisWithoutSales } from "../helpers/analysis-fixture";

/** Server-render every Commerce Intelligence component and check nothing broken leaks into the page. */

const NOW = new Date("2026-10-05T10:00:00Z");
const render = (el: ReactElement) => renderToStaticMarkup(createElement(TooltipProvider, null, el));
const BAD = /\bNaN\b|\bundefined\b|Infinity|\[object Object\]|Invalid Date/;

describe("intelligence components render cleanly", () => {
  it("opportunity card (demo + no-sold-data) and observation history", async () => {
    for (const r of [await demoAnalysis("B0DEMO0005", DEFAULT_SETTINGS, NOW), await liveLikeAnalysisWithoutSales("B0DEMO0002", NOW)]) {
      const intel = analyseOpportunity(r, [], DEFAULT_SETTINGS, NOW);
      const html = render(createElement(OpportunityIntelligenceCard, { intel, productId: "p1" }));
      expect(html).not.toMatch(BAD);
      expect(html).toContain("Commerce intelligence");
      if (intel.historicalSalesUnavailable) expect(html).toContain("HISTORICAL SALES DATA UNAVAILABLE");
    }
    const html = render(createElement(ObservationHistoryCard, { observations: [], signals: [], currency: "GBP" }));
    expect(html).toContain("No signals yet");
  });

  it("market pulse with and without items", async () => {
    expect(render(createElement(MarketPulseView, { pulse: buildMarketPulse([], {}, NOW), currency: "GBP" }))).not.toMatch(BAD);
    expect(render(createElement(PulseFiltersForm, { filters: {}, categories: ["Home"], marketplaces: ["EBAY_GB"], seasons: [{ id: "christmas", name: "Christmas" }] }))).not.toMatch(BAD);
  });

  it("seller dossier and comparison", async () => {
    const r = await demoAnalysis("B0DEMO0002", DEFAULT_SETTINGS, NOW);
    const listings = r.listings.slice(0, 4).map((l) => ({
      listingId: l.listing.listingId,
      title: l.listing.title,
      categoryName: l.listing.categoryName,
      price: l.listing.price,
      shipping: l.listing.shipping,
      currency: "GBP",
      condition: "New",
      brand: l.listing.brand,
      firstSeenAt: "2026-09-01T10:00:00.000Z",
      lastSeenAt: "2026-10-05T09:00:00.000Z",
      active: true,
      itemCreationDate: null,
      lifetimeSoldQuantity: null,
      source: "demo" as const,
      snapshots: [],
      soldHistory: null,
      matchedProduct: null,
    }));
    const profile = { sellerKey: "s1", username: "homeharbour_uk", marketplace: "EBAY_GB", feedbackScore: 18432, feedbackPercentage: 99.6, topRated: true, accountType: null, isDemo: true, source: "demo" as const };
    const d = buildSellerDossier({ profile, listings, observations: [], now: NOW });
    const html = render(createElement(SellerDossierView, { dossier: d, performance: sellerProductPerformance(listings, NOW), currency: "GBP" }));
    expect(html).not.toMatch(BAD);
    expect(html).toContain("SELLER DOSSIER");
    const d2 = buildSellerDossier({ profile: { ...profile, sellerKey: "s2", username: "other", feedbackScore: null, feedbackPercentage: null }, listings: listings.slice(0, 1), observations: [], now: NOW });
    expect(render(createElement(SellerComparisonView, { comparison: compareSellers([d, d2]), currency: "GBP" }))).not.toMatch(BAD);
  });

  it("studios, autopsy and profit intelligence (client components, first render)", async () => {
    const r = await demoAnalysis("B0DEMO0001", DEFAULT_SETTINGS, NOW);
    const facts = factsFromAnalysis(r);
    const market = marketContextFromAnalysis(r, DEFAULT_SETTINGS);
    const pages = [
      createElement(ListingStudio, { facts, market, currency: "GBP" }),
      createElement(BehaviouralPanel, { draft: emptyDraft(), market: null }),
      createElement(ReviewIntelligencePanel, { market, draft: null }),
      createElement(AutopsyPanel, { analysis: r, seasonal: null, trend: null, currency: "GBP" }),
      createElement(ProfitIntelligence, { currency: "GBP", fees: DEFAULT_SETTINGS.fees, minProfit: 3, minMarginPct: 15, initial: { supplierPrice: 10, supplierShipping: 0, salePrice: 30, otherCosts: 0 } }),
      createElement(PromptList, { prompts: creativePrompts(facts) }),
      createElement(ImageAnalyser),
    ];
    for (const p of pages) expect(render(p)).not.toMatch(BAD);
    // the Playwright contract for the standalone calculator: supplier 10, sale 30, no other costs → £14.75 in #profit
    const calc = render(pages[4]);
    expect(calc).toContain('id="pc-supplierPrice"');
    expect(calc).toContain('id="profit"');
    expect(calc).toContain("£14.75");
  });
});
