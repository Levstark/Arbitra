import { describe, expect, it } from "vitest";
import { buildCase } from "@/lib/analyst/case";
import { productBrief } from "@/lib/analyst/brief";
import { decisionFromClassification, decisionFromVerdict, evidenceStrength } from "@/lib/analyst/decision";
import type { ProductDossier } from "@/lib/analyst/dossier";
import { EvidencePool } from "@/lib/analyst/provenance";
import { DEFAULT_FEES } from "@/lib/domain/settings";
import type { SourceProduct } from "@/lib/domain/types";

/**
 * One decision vocabulary (SELL / WATCH / AVOID / RESEARCH REQUIRED) with evidence strength,
 * and the product decision brief built from the same analyst case every screen uses.
 */

const NOW = new Date("2026-10-06T12:00:00Z");
const DAY = 86_400_000;
const iso = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY).toISOString();

function dossier(over: Partial<ProductDossier> = {}): ProductDossier {
  const base: ProductDossier = {
    productId: "00000000-0000-4000-8000-0000000000a1",
    title: "Quiet Pet Fountain",
    category: "Pet Supplies",
    href: "/products/00000000-0000-4000-8000-0000000000a1",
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
    profit: { supplierPrice: 11, supplierPriceSource: "supplier_observation", salePrice: 27.99, salePriceBasis: "research_sold", netProfit: 9.5, marginPct: 34, roiPct: 80, breakEven: 15, minViable: 18, riskAdjusted: 9, meetsMinProfit: true, meetsMinMargin: true, missing: [], warnings: [], assumptions: [] },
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
  return { ...base, ...over };
}


const caseOf = (d: ProductDossier) => buildCase(d, new EvidencePool(NOW), { now: NOW, minMarginPct: 20 });
const product = (over: Partial<SourceProduct> = {}): SourceProduct => ({
  sourceMarketplace: "AMAZON_UK", sourceProductId: "B0FOUNT001", asin: "B0FOUNT001", url: "https://www.amazon.co.uk/dp/B0FOUNT001", title: "Quiet Pet Fountain 2L", brand: "Acme", model: null, mpn: null, gtin: null, category: "Pet Supplies", imageUrl: null,
  price: { value: 11, source: "supplier_observation" }, shipping: { value: 0, source: "supplier_observation" }, currency: "GBP", prime: { value: null, source: "unavailable" }, rating: { value: 4.4, source: "browser_observed" }, reviewCount: { value: 1200, source: "browser_observed" },
  availability: { value: "in_stock", source: "supplier_observation" }, specs: {}, features: [], checkedAt: iso(1), source: "supplier_observation", ...over,
}) as SourceProduct;

describe("decision vocabulary", () => {
  it("maps every analyst verdict and classification to exactly four decisions", () => {
    expect(["STRONG_SELL", "SELL", "WATCH", "RESEARCH_MORE", "AVOID", "STRONG_AVOID"].map((v) => decisionFromVerdict(v as never))).toEqual(["SELL", "SELL", "WATCH", "RESEARCH_REQUIRED", "AVOID", "AVOID"]);
    expect(["SELL", "INVESTIGATE", "AVOID", "HIGH_RISK", "INSUFFICIENT_DATA", null].map((c) => decisionFromClassification(c))).toEqual(["SELL", "WATCH", "AVOID", "AVOID", "RESEARCH_REQUIRED", "RESEARCH_REQUIRED"]);
  });
});

describe("evidence strength", () => {
  it("query-level research is MODERATE; own verified sales of the item is STRONG; demo is never above WEAK", () => {
    expect(evidenceStrength(dossier(), NOW).strength).toBe("MODERATE");
    expect(evidenceStrength(dossier(), NOW).demandScope).toBe("query");
    const own = dossier({ salesEvidence: "own_sales", evidence: { ...dossier().evidence!, ownSales: { units30: 12, unitsTotal: 40, revenueTotal: 900, avgPrice: 27, firstSaleAt: iso(60), lastSaleAt: iso(2), currency: "GBP" } } });
    expect(evidenceStrength(own, NOW).strength).toBe("STRONG");
    expect(evidenceStrength({ ...own, isDemo: true }, NOW).strength).toBe("WEAK");
  });
  it("a target price or asking prices cap strength at MODERATE; a stale supplier capture weakens it", () => {
    const own = dossier({ salesEvidence: "own_sales", evidence: { ...dossier().evidence!, ownSales: { units30: 12, unitsTotal: 40, revenueTotal: 900, avgPrice: 27, firstSaleAt: iso(60), lastSaleAt: iso(2), currency: "GBP" } } });
    expect(evidenceStrength({ ...own, profit: { ...own.profit, salePriceBasis: "target" } }, NOW).strength).toBe("MODERATE");
    expect(evidenceStrength({ ...own, profit: { ...own.profit, salePriceBasis: "listing_asking" } }, NOW).strength).toBe("MODERATE");
    const stale = { ...own, evidence: { ...own.evidence!, supplier: { ...own.evidence!.supplier!, observedAt: iso(20) } } };
    const s = evidenceStrength(stale, NOW);
    expect(s.strength).toBe("MODERATE");
    expect(s.gaps.map((g) => g.key)).toContain("stale_supplier");
  });
  it("visible indicators, ratings and trends are never demand evidence", () => {
    const d = dossier({ salesEvidence: "none", historicalSalesUnavailable: true, evidence: { ...dossier().evidence!, research: null, indicators: [{ text: "1K+ bought in past month", sourceDomain: "amazon.co.uk", observedAt: iso(1) }], reviews: { averageRating: 4.7, reviewCount: 9000, distribution: null, complaints: [], recurringProblems: [], positiveThemes: [], themesOrigin: null, sourceDomain: "amazon.co.uk", observedAt: iso(1) }, trend: { id: "t", keyword: "pet fountain", geo: "GB", direction: "rising", changePct: 40, latestValue: 90, dateTo: iso(1), observedAt: iso(1) } } });
    const s = evidenceStrength(d, NOW);
    expect(s.demandScope).toBe("none");
    expect(s.strength).toBe("RESEARCH_REQUIRED");
    expect(s.gaps.find((g) => g.key === "demand")?.why).toMatch(/context, not sales/);
  });
});

describe("product decision brief", () => {
  it("answers ten questions and labels every profit input KNOWN / USER ASSUMPTION / ESTIMATE / UNKNOWN", () => {
    const b = productBrief(caseOf(dossier()), product(), DEFAULT_FEES, NOW);
    expect(b.decision).toBe("SELL");
    expect(b.strength).toBe("MODERATE");
    expect(b.questions).toHaveLength(10);
    expect(new Set(b.questions.map((q) => q.id)).size).toBe(10);
    const line = (l: string) => b.profit.lines.find((x) => x.label === l)!;
    expect(line("Supplier price").certainty).toBe("KNOWN");
    expect(line("Selling price").certainty).toBe("ESTIMATE");
    expect(line("eBay fees").certainty).toBe("ESTIMATE");
    expect(line("Other costs").certainty).toBe("USER_ASSUMPTION");
    expect(b.profit.certainty).toBe("ESTIMATE");
    expect(b.knows.find((k) => k.label === "Supplier price")?.value).toBe("£11.00 · free delivery");
    // Amazon is a retailer: eBay's sourcing rule is attached ONCE as the small policy note — not repeated in compliance
    expect(b.policyNote).toMatch(/not listing an item and then buying it from another retailer/);
    expect(b.compliance.join(" ")).not.toMatch(/another retailer/);
    expect(b.questions.find((q) => q.id === "risk")?.detail ?? "").not.toMatch(/another retailer/);
  });
  it("an unset postage cost makes profit an estimate EXCLUDING postage and holds the decision at WATCH", () => {
    const b = productBrief(caseOf(dossier({ profit: { ...dossier().profit, ownPostage: null } })), product(), DEFAULT_FEES, NOW);
    expect(b.decision).toBe("WATCH");
    expect(b.profit.excludesPostage).toBe(true);
    expect(b.profit.lines.find((l) => l.label === "Your postage")?.certainty).toBe("UNKNOWN");
    expect(b.profit.note).toMatch(/EXCLUDES your postage/);
    expect(b.next[0].href).toBe("/settings#fees");
  });
  it("missing supplier price → RESEARCH REQUIRED with the gap, why it matters and how to fill it", () => {
    const d = dossier({ salesEvidence: "none", historicalSalesUnavailable: true, evidence: null, profit: { ...dossier().profit, supplierPrice: null, supplierPriceSource: null, salePrice: null, salePriceBasis: "none", netProfit: null, marginPct: null, roiPct: null } });
    const b = productBrief(caseOf(d), product({ source: "unavailable", price: { value: null, source: "unavailable" } as never }), DEFAULT_FEES, NOW);
    expect(b.decision).toBe("RESEARCH_REQUIRED");
    expect(b.strength).toBe("RESEARCH_REQUIRED");
    expect(b.missing.filter((g) => g.blocking).map((g) => g.key)).toEqual(["supplier_price", "sale_price", "demand"]);
    expect(b.missing[0].actions[0].href).toMatch(/^\/companion\?/);
    expect(b.headline).toMatch(/won't guess/);
    expect(b.profit.net).toBeNull();
    expect(b.profit.lines.find((l) => l.label === "Supplier price")?.certainty).toBe("UNKNOWN");
    expect(b.questions.find((q) => q.id === "demand")?.status).toBe("unknown");
  });
  it("ratings and page indicators are shown as context, never as demand", () => {
    const d = dossier({ evidence: { ...dossier().evidence!, indicators: [{ text: "1K+ bought in past month", sourceDomain: "amazon.co.uk", observedAt: iso(1) }] } });
    const b = productBrief(caseOf(d), product(), DEFAULT_FEES, NOW);
    expect(b.knows.find((k) => k.label === "Page indicator")?.contextOnly).toBe(true);
    expect(b.knows.find((k) => k.label === "Rating")?.contextOnly).toBe(true);
    expect(b.questions.find((q) => q.id === "demand")?.answer).not.toMatch(/1K\+/);
  });
  it("AVOID explains the independent concerns and says not to buy", () => {
    const concerns = [
      { code: "LOW_MARGIN", dimension: "profit", severity: 3 as const, title: "Low margin", detail: "3%", evidenceId: "m" },
      { code: "OVERSATURATION", dimension: "competition", severity: 2 as const, title: "Oversaturated", detail: "60 sellers", evidenceId: "c" },
    ];
    const b = productBrief(caseOf(dossier({ classification: { code: "AVOID", label: "AVOID", summary: "x", concerns, supports: [], checks: [] } })), product(), DEFAULT_FEES, NOW);
    expect(b.decision).toBe("AVOID");
    expect(b.headline).toMatch(/low margin, oversaturated/);
    expect(b.next[0].label).toMatch(/Don't buy stock/);
  });
});
