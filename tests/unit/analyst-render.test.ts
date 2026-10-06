import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AnswerView } from "@/components/analyst/answer-view";
import { composeAnswer } from "@/lib/analyst/compose";
import { emptyAnalystData } from "@/lib/analyst/data";
import type { ProductDossier } from "@/lib/analyst/dossier";
import { planQuery } from "@/lib/analyst/planner";

/** The analyst answer UI renders every section cleanly, marks inferred data and shows unavailable facts. */

const render = (el: ReactElement) => renderToStaticMarkup(createElement(TooltipProvider, null, el));
const BAD = /\bNaN\b|\bundefined\b|Infinity|\[object Object\]|Invalid Date/;
const NOW = new Date("2026-10-06T12:00:00Z");

const d: ProductDossier = {
  productId: "00000000-0000-4000-8000-0000000000c1",
  title: "Quiet Pet Fountain",
  category: null,
  href: "/products/00000000-0000-4000-8000-0000000000c1",
  isDemo: false,
  isCaptureProduct: true,
  currency: "GBP",
  analysedAt: "2026-10-05T10:00:00.000Z",
  marketSource: null,
  opportunity: { score: 70, summary: "From research" },
  classification: { code: "SELL", label: "SELL — strong candidate", summary: "Opportunity 70/100.", concerns: [], supports: ["Research demand"], checks: [] },
  scores: { demand: { score: 80, summary: "" }, competition: { score: 55, summary: "" }, profitability: { score: 70, summary: "" }, risk: { score: 25, summary: "" }, momentum: { score: null, summary: "No history" }, dataConfidence: { score: 70, summary: "" } },
  intelConfidence: { level: "MEDIUM", score: 60 },
  salesEvidence: "research",
  historicalSalesUnavailable: false,
  market: { medianPrice: null, lowestPrice: null, uniqueSellers: 38, competitorCount: null, freeShippingPct: null, topSellerShare: null, priceConcentration: null, source: null },
  profit: { supplierPrice: 12.5, supplierPriceSource: "supplier_observation", salePrice: 27.99, salePriceBasis: "research_sold", netProfit: 10.56, marginPct: 37.7, roiPct: 84, breakEven: 16, minViable: 19, riskAdjusted: 10.56, meetsMinProfit: true, meetsMinMargin: true, missing: [], warnings: [], assumptions: [] },
  evidence: {
    research: { query: "pet water fountain 2l", avgSoldPrice: 27.99, soldPriceMin: null, soldPriceMax: null, sellThroughPct: 62, totalSold: 540, sellerCount: 38, avgShipping: null, freeShippingPct: null, trend: "up", periodDays: 90, currency: "GBP", observedAt: "2026-10-05T10:00:00.000Z", confidence: 0.85 },
    supplier: null,
    trend: { keyword: "pet water fountain", geo: "GB", direction: "rising", changePct: 50, latestValue: 90, dateTo: "2026-10-01", observedAt: "2026-10-05T10:00:00.000Z" },
    ownSales: null,
    reviews: { averageRating: 4.4, reviewCount: 12483, distribution: null, complaints: ["Stopped working"], recurringProblems: ["Stopped working"], positiveThemes: ["Quiet"], themesOrigin: "inferred", sourceDomain: "amazon.co.uk", observedAt: "2026-10-05T10:00:00.000Z" },
    indicators: [{ text: "1K+ bought in past month", sourceDomain: "amazon.co.uk", observedAt: "2026-10-05T10:00:00.000Z" }],
  },
  importedApplied: true,
  importedNote: null,
  ownListing: { title: "Pet Fountain 2L", price: 27.99, impressions: 9000, pageViews: 250, clickThroughPct: 1.8, salesConversionPct: 0.4, watchers: 3, quantitySold: 1, observedAt: "2026-09-30T00:00:00.000Z" },
  seasonal: null,
  productRisks: [],
  signals: [],
  history: { count: 1, first: "2026-10-05T10:00:00.000Z", latest: "2026-10-05T10:00:00.000Z", previousAt: null, changes: [], classificationChange: null },
  watched: true,
  captures: { count: 2, latestAt: "2026-10-05T10:00:00.000Z" },
  evidenceBadges: ["EBAY_PRODUCT_RESEARCH"],
};

const ask = (q: string) => composeAnswer(planQuery({ question: q, mode: "AUTO", now: NOW, catalog: { products: [{ productId: d.productId, title: d.title }], sellers: [] } }), { ...emptyAnalystData(NOW), dossiers: [d], catalogProducts: [{ productId: d.productId, title: d.title, isDemo: false, opportunity: 70, analysedAt: d.analysedAt! }], portfolioSize: 1 });

describe("analyst answer rendering", () => {
  it("structured answer: verdict, contradictions, confidence factors, evidence cards with provenance", () => {
    const a = ask("Should I sell the quiet pet fountain?");
    const html = render(createElement(AnswerView, { answer: a, prefix: "x" }));
    expect(html).not.toMatch(BAD);
    for (const t of ["VERDICT", "WHY", "CONFIDENCE", "EVIDENCE", "Contradictory evidence", "NEXT BEST ACTION"]) expect(html).toContain(t);
    expect(html).toContain('data-testid="analyst-verdict"');
    expect(a.verdict!.code).toBe("WATCH"); // research vs own conversion + search interest
    for (const p of ["IMPORTED", "OWN STORE VERIFIED DATA", "DIRECTLY OBSERVED", "INFERRED"]) expect(html).toContain(p);
    expect(html).toContain('data-provenance="INFERRED"');
    expect(html).toContain("How Arbitra reached this");
    expect(html).toMatch(/href="#ev-x-\d+"/);
  });
  it("unavailable facts are shown as unavailable; indicators stay text", () => {
    const a = ask("Exactly how many quiet pet fountains were bought on Amazon last month?");
    const html = render(createElement(AnswerView, { answer: a, prefix: "y" }));
    expect(html).not.toMatch(BAD);
    expect(html).toContain("Not available — Arbitra won");
    expect(html).toContain("1K+ bought in past month");
    expect(html).not.toMatch(/\b1,?000\b/);
  });
  it("simple answers render items without forcing the decision structure", () => {
    const a = ask("What should I sell this month?");
    const html = render(createElement(AnswerView, { answer: a, prefix: "z" }));
    expect(html).not.toMatch(BAD);
    expect(a.format).toBe("simple");
    expect(html).not.toContain(">VERDICT<");
    expect(html).toContain('data-testid="analyst-items"');
  });
});
