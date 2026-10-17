import { describe, expect, it } from "vitest";
import { buildCase } from "@/lib/analyst/case";
import { productBrief } from "@/lib/analyst/brief";
import { decisionFromVerdict } from "@/lib/analyst/decision";
import type { ProductDossier } from "@/lib/analyst/dossier";
import { EvidencePool } from "@/lib/analyst/provenance";
import { DEFAULT_FEES, DEFAULT_SETTINGS } from "@/lib/domain/settings";
import type { SourceProduct } from "@/lib/domain/types";
import { identifyMatch } from "@/lib/market/identity";
import { competitionIntelligence } from "@/lib/market/competition";
import { cleanObservations, soldCoverage } from "@/lib/market/observations";
import { salesVelocity } from "@/lib/market/velocity";
import { seasonality } from "@/lib/market/seasonality";
import { allWindows } from "@/lib/market/history";
import type { MarketRow, MarketSnapshot } from "@/lib/market/types";
import type { VelocityPattern } from "@/lib/market/velocity";
import { opportunityScore } from "@/lib/domain/scoring";

const NOW = new Date("2026-10-17T12:00:00Z");
const DAY = 86_400_000;
const iso = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY).toISOString();

function baseDossier(over: Partial<ProductDossier> = {}): ProductDossier {
  const base: ProductDossier = {
    productId: "prod-cal-001",
    title: "Arbitra Test Product",
    category: "Home & Garden",
    href: "/products/prod-cal-001",
    isDemo: false,
    isCaptureProduct: false,
    currency: "GBP",
    analysedAt: iso(1),
    marketSource: "ebay_api",
    opportunity: { score: 70, summary: "Moderate" },
    classification: { code: "SELL", label: "SELL", summary: "Opportunity 70/100", concerns: [], supports: ["Good demand"], checks: [] },
    scores: {
      demand: { score: 70, summary: "good" },
      competition: { score: 35, summary: "low" },
      profitability: { score: 75, summary: "healthy" },
      risk: { score: 20, summary: "low" },
      momentum: { score: 60, summary: "steady" },
      dataConfidence: { score: 75, summary: "high" },
    },
    intelConfidence: { level: "HIGH", score: 75 },
    salesEvidence: "observed",
    historicalSalesUnavailable: false,
    market: { medianPrice: 25, lowestPrice: 22, uniqueSellers: 4, competitorCount: 5, freeShippingPct: 80, topSellerShare: 0.25, priceConcentration: 0.1, source: "browser_observed" },
    profit: {
      supplierPrice: 10,
      supplierPriceSource: "supplier_observation",
      salePrice: 25,
      salePriceBasis: "observed_sold",
      netProfit: 8.5,
      marginPct: 34,
      roiPct: 85,
      breakEven: 14,
      minViable: 17,
      riskAdjusted: 8,
      meetsMinProfit: true,
      meetsMinMargin: true,
      missing: [],
      warnings: [],
      assumptions: [],
      ownPostage: 2.5,
    },
    evidence: {
      market: {
        priceBasis: "sold",
        demandScope: "product",
        sellingNowPer30: 35,
        sellingNowAtLeast: false,
        sameProductSales: 35,
        independentCaptures: 2,
        sales30: 35,
        sales90: 80,
        trend30: "STABLE",
        typicalPrice: 25,
        typicalPriceIncludesPostage: true,
        priceStability: "STABLE",
        confidence: "STRONG",
        confidenceScore: 85,
        latestObservedAt: iso(1),
        contradiction: null,
        demandLevel: "MODERATE",
        competition: { level: "LOW", sellers: 4, listings: 5, topSellerShare: 0.25, scope: "product" },
      },
      supplier: { id: "s1", supplier: "Wholesale", title: "Test", price: 10, postage: 0, currency: "GBP", stockStatus: "in_stock", deliveryDaysMax: 2, productUrl: null, observedAt: iso(1), confidence: 0.9, viaCompanion: true },
      research: null,
      trend: null,
      ownSales: null,
    },
    importedApplied: true,
    importedNote: null,
    ownListing: null,
    seasonal: null,
    productRisks: [],
    signals: [],
    history: { count: 1, first: iso(5), latest: iso(1), previousAt: null, changes: [], classificationChange: null },
    watched: false,
    captures: { count: 2, latestAt: iso(1) },
    evidenceBadges: ["DIRECTLY_OBSERVED", "SUPPLIER_OBSERVATION"],
  };
  return { ...base, ...over };
}

const sourceProduct = (over: Partial<SourceProduct> = {}): SourceProduct => ({
  sourceMarketplace: "AMAZON_UK",
  sourceProductId: "B0TEST001",
  asin: "B0TEST001",
  url: "https://www.amazon.co.uk/dp/B0TEST001",
  title: "Arbitra Test Product",
  brand: "TestBrand",
  model: null,
  mpn: null,
  gtin: null,
  category: "Home & Garden",
  imageUrl: null,
  price: { value: 10, source: "supplier_observation" },
  shipping: { value: 0, source: "supplier_observation" },
  currency: "GBP",
  prime: { value: null, source: "unavailable" },
  rating: { value: 4.5, source: "browser_observed" },
  reviewCount: { value: 500, source: "browser_observed" },
  availability: { value: "in_stock", source: "supplier_observation" },
  specs: {},
  features: [],
  checkedAt: iso(1),
  source: "supplier_observation",
  ...over,
}) as SourceProduct;

describe("Controlled Calibration Cases", () => {
  it("CLEAR SELL: strong matched demand, high margin, low competition, postage set", () => {
    const d = baseDossier();
    const c = buildCase(d, new EvidencePool(NOW), { now: NOW, minMarginPct: 20 });
    const brief = productBrief(c, sourceProduct(), DEFAULT_FEES, NOW);

    expect(c.strength.strength).toBe("STRONG");
    expect(c.verdict.code).toBe("SELL");
    expect(decisionFromVerdict(c.verdict.code)).toBe("SELL");
    expect(brief.decision).toBe("SELL");
    expect(brief.profit.net).toBeCloseTo(8.5, 1);
    expect(brief.profit.excludesPostage).toBe(false);
  });

  it("CLEAR WATCH: promising demand and margin, but postage is unset", () => {
    const d = baseDossier({
      profit: { ...baseDossier().profit, ownPostage: null },
    });
    const c = buildCase(d, new EvidencePool(NOW), { now: NOW, minMarginPct: 20 });
    const brief = productBrief(c, sourceProduct(), DEFAULT_FEES, NOW);

    expect(brief.decision).toBe("WATCH");
    expect(brief.profit.excludesPostage).toBe(true);
    expect(c.verdict.blockers.some((b) => /postage/i.test(b.text))).toBe(true);
    expect(brief.profit.note).toMatch(/EXCLUDES your postage/i);
  });

  it("CLEAR AVOID: negative profit at the market price with excessive competition", () => {
    const concerns = [
      { code: "LOW_MARGIN" as const, dimension: "profit" as const, severity: 3 as const, title: "No profit at market price", detail: "Lose £4 per unit", evidence: [], evidenceId: "profit" },
      { code: "EXCESSIVE_COMPETITION" as const, dimension: "competition" as const, severity: 2 as const, title: "Excessive competition", detail: "60 sellers", evidence: [], evidenceId: "comp" },
    ];
    const d = baseDossier({
      opportunity: { score: 28, summary: "Poor" },
      classification: { code: "AVOID", label: "AVOID", summary: "Negative margin and crowded market", concerns, supports: [], checks: [] },
      scores: {
        ...baseDossier().scores,
        competition: { score: 85, summary: "heavy" },
        profitability: { score: 15, summary: "negative" },
      },
      profit: {
        ...baseDossier().profit,
        supplierPrice: 20,
        salePrice: 15,
        netProfit: -7.5,
        marginPct: -50,
        roiPct: -37.5,
      },
    });
    const c = buildCase(d, new EvidencePool(NOW), { now: NOW, minMarginPct: 20 });
    const brief = productBrief(c, sourceProduct(), DEFAULT_FEES, NOW);

    expect(c.verdict.code).toBe("AVOID");
    expect(decisionFromVerdict(c.verdict.code)).toBe("AVOID");
    expect(brief.decision).toBe("AVOID");
    expect(brief.headline).toMatch(/low margin|excessive competition/i);
  });

  it("CLEAR RESEARCH REQUIRED: missing demand evidence must never produce AVOID", () => {
    const d = baseDossier({
      salesEvidence: "none",
      historicalSalesUnavailable: true,
      evidence: null,
      profit: { ...baseDossier().profit, supplierPrice: null, salePrice: null, netProfit: null, marginPct: null },
      classification: {
        code: "INSUFFICIENT_DATA",
        label: "Not enough evidence to score",
        summary: "Not enough evidence",
        concerns: [{ code: "WEAK_MATCH" as const, dimension: "match" as const, severity: 2 as const, title: "No closely matched listings", detail: "Unproven", evidenceId: "match" }],
        supports: [],
        checks: ["Demand is unproven"],
      },
    });
    const c = buildCase(d, new EvidencePool(NOW), { now: NOW, minMarginPct: 20 });
    const brief = productBrief(c, sourceProduct({ price: { value: null, source: "unavailable" } as never }), DEFAULT_FEES, NOW);

    expect(c.strength.strength).toBe("RESEARCH_REQUIRED");
    expect(decisionFromVerdict(c.verdict.code)).toBe("RESEARCH_REQUIRED");
    expect(brief.decision).toBe("RESEARCH_REQUIRED");
  });
});

describe("Monotonicity Tests", () => {
  it("more demand cannot make opportunity worse", () => {
    const w = DEFAULT_SETTINGS.weights;
    const scoresLow = { demand: 30, competition: 40, profit: 70, risk: 20 };
    const scoresMid = { demand: 60, competition: 40, profit: 70, risk: 20 };
    const scoresHigh = { demand: 90, competition: 40, profit: 70, risk: 20 };

    const oppLow = opportunityScore(scoresLow, w)!;
    const oppMid = opportunityScore(scoresMid, w)!;
    const oppHigh = opportunityScore(scoresHigh, w)!;

    expect(oppMid).toBeGreaterThanOrEqual(oppLow);
    expect(oppHigh).toBeGreaterThanOrEqual(oppMid);
  });

  it("less competition cannot make opportunity worse", () => {
    const w = DEFAULT_SETTINGS.weights;
    // Lower competition score = less competition = better for opportunity
    const compHeavy = { demand: 70, competition: 85, profit: 70, risk: 20 };
    const compMod = { demand: 70, competition: 45, profit: 70, risk: 20 };
    const compLow = { demand: 70, competition: 15, profit: 70, risk: 20 };

    const oppHeavy = opportunityScore(compHeavy, w)!;
    const oppMod = opportunityScore(compMod, w)!;
    const oppLow = opportunityScore(compLow, w)!;

    expect(oppMod).toBeGreaterThanOrEqual(oppHeavy);
    expect(oppLow).toBeGreaterThanOrEqual(oppMod);
  });

  it("more profit cannot make opportunity worse", () => {
    const w = DEFAULT_SETTINGS.weights;
    const profLow = { demand: 70, competition: 40, profit: 25, risk: 20 };
    const profMid = { demand: 70, competition: 40, profit: 60, risk: 20 };
    const profHigh = { demand: 70, competition: 40, profit: 90, risk: 20 };

    const oppLow = opportunityScore(profLow, w)!;
    const oppMid = opportunityScore(profMid, w)!;
    const oppHigh = opportunityScore(profHigh, w)!;

    expect(oppMid).toBeGreaterThanOrEqual(oppLow);
    expect(oppHigh).toBeGreaterThanOrEqual(oppMid);
  });
});

describe("Audit Principles & Accuracy", () => {
  it("NO SOLD DATA != LOW DEMAND: unmeasured demand is NOT_MEASURED_YET, never LOW or VERY LOW", () => {
    const s: MarketSnapshot = { id: "snap-empty", kind: "sold", query: "widget", pageNumber: 1, totalResults: 0, rowsOnPage: 0, sortedByRecent: true, currency: "GBP", capturedAt: NOW.toISOString() };
    const clean = cleanObservations([s], [], { now: NOW });
    const coverage = soldCoverage(clean.snapshots, clean.rows);
    const windows = allWindows(clean.soldEvents, coverage, NOW);
    const vel = salesVelocity(windows, { historyDays: 0 });

    expect(vel.sellingNowLevel).toBeNull();
    expect(vel.sellingNowPer30).toBeNull();
    expect(vel.windows["30d"].level).toBeNull();
    expect(vel.windows["30d"].gap).toBe("NEEDS_MARKET_DATA");
  });

  it("NO HISTORY != DECLINING: absence of sales history never produces DECLINING", () => {
    const monthly = new Map<string, number>();
    const patterns: VelocityPattern[] = [];
    const season = seasonality(monthly, 0, patterns, null);

    expect(season.seasonClass).not.toBe("DECLINING");
    expect(season.seasonClass).toBe("EVERGREEN");
    expect(season.possible).toBe(true);
  });

  it("NO SELLER != EXTRA COMPETITOR: listings without visible sellers are not counted as extra sellers", () => {
    const s: MarketSnapshot = { id: "snap-1", kind: "search", query: "test", pageNumber: 1, totalResults: 10, rowsOnPage: 10, sortedByRecent: true, currency: "GBP", capturedAt: NOW.toISOString() };
    // 10 active listings from only 2 named sellers (8 listings have no seller shown)
    const rows: MarketRow[] = [
      { snapshotId: s.id, itemId: "1", title: "Test Product", price: 20, postage: 0, currency: "GBP", condition: "New", seller: "sellerA", status: "active", endedAt: null, quantitySold: null, bestOffer: "none", promoted: false, position: 1, observedAt: s.capturedAt, matchClass: "STRONG", matchScore: 90 },
      { snapshotId: s.id, itemId: "2", title: "Test Product", price: 20, postage: 0, currency: "GBP", condition: "New", seller: "sellerB", status: "active", endedAt: null, quantitySold: null, bestOffer: "none", promoted: false, position: 2, observedAt: s.capturedAt, matchClass: "STRONG", matchScore: 90 },
      ...Array.from({ length: 8 }, (_, i): MarketRow => ({
        snapshotId: s.id, itemId: `unnamed-${i}`, title: "Test Product", price: 20, postage: 0, currency: "GBP", condition: "New", seller: null, status: "active", endedAt: null, quantitySold: null, bestOffer: "none", promoted: false, position: i + 3, observedAt: s.capturedAt, matchClass: "STRONG", matchScore: 90,
      })),
    ];
    const clean = cleanObservations([s], rows, { now: NOW });
    const comp = competitionIntelligence(clean.active, clean.soldEvents, NOW, 30);

    expect(comp.unknownSellerListings).toBe(8);
    // When seller coverage is low, sellers count is null (not reported as confirmed), but level is LOW
    expect(comp.sellers).toBeNull();
    // 2 visible sellers is LOW competition (not inflated to 10 sellers / MODERATE / HIGH)
    expect(comp.level).toBe("LOW");
  });

  it("WRONG VARIANTS: model number differences from titles are flagged as variation conflicts", () => {
    const source = { title: "Tapo L530B B22 Smart Bulb Multicolour", brand: "Tapo" };
    const candVariant = { title: "Tapo L530E E27 Smart Bulb Multicolour", brand: "Tapo" };

    const match = identifyMatch(source, candVariant);
    expect(match.variationConflict).toBe(true);
    expect(["WEAK", "NONE"]).toContain(match.matchClass);
    expect(match.score).toBeLessThanOrEqual(60);
  });

  it("GENERIC ITEMS: unbranded listings cannot achieve STRONG match for branded sources", () => {
    const source = { title: "AstroAI Tyre Inflator Air Compressor 12V DC 150PSI", brand: "AstroAI" };
    const genericListing = { title: "Car Tyre Inflator Air Compressor 12V DC 150 PSI Digital Tyre Pump" };

    const match = identifyMatch(source, genericListing);
    expect(match.matchClass).not.toBe("STRONG");
    expect(match.matchClass).not.toBe("EXACT");
    expect(match.score).toBeLessThanOrEqual(70);
  });
});
