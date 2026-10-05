import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { analysisFromCapture, captureProductId, productFromSupplierCapture } from "@/lib/ingestion/capture-product";
import { computeOwnBusiness, ownSalesEvidenceFor, OWN_STORE_LABEL, type OwnSale } from "@/lib/ingestion/own-business";
import type { SupplierRecord } from "@/lib/ingestion/types";
import type { ImportedEvidence, ResearchEvidence, SupplierEvidence, TrendEvidence } from "@/lib/intelligence/evidence";
import { observationFromAnalysis } from "@/lib/intelligence/observation-builder";
import { analyseOpportunity } from "@/lib/intelligence/opportunity";
import { demoAnalysis } from "../helpers/analysis-fixture";

const NOW = new Date("2026-10-05T10:00:00Z");

const supplierRecord = (over: Partial<SupplierRecord> = {}): SupplierRecord => ({
  kind: "supplier_product",
  dedupeKey: "k",
  supplier: "Amazon UK",
  productUrl: "https://www.amazon.co.uk/dp/B0TESTCAP1",
  supplierRef: "B0TESTCAP1",
  title: "Stainless Steel Pet Water Fountain 2L Quiet Pump",
  price: 12.5,
  postage: 0,
  currency: "GBP",
  deliveryEstimate: "2-3 days",
  deliveryDaysMin: 2,
  deliveryDaysMax: 3,
  stockStatus: "in_stock",
  variation: null,
  brand: null,
  attributes: {},
  productId: null,
  provenance: { source: "supplier_observation", label: "Supplier observation", sourceType: "manual", importedAt: NOW.toISOString(), observedAt: "2026-10-04T09:00:00.000Z", confidence: 0.8, rawRef: null, historical: true },
  ...over,
});

const research = (over: Partial<ResearchEvidence> = {}): ResearchEvidence => ({
  query: "pet water fountain 2l",
  avgSoldPrice: 27.99,
  soldPriceMin: 19.99,
  soldPriceMax: 34.99,
  sellThroughPct: 62,
  totalSold: 540,
  sellerCount: 38,
  avgShipping: 0,
  freeShippingPct: 85,
  trend: "up",
  periodDays: 90,
  currency: "GBP",
  observedAt: "2026-10-03T12:00:00.000Z",
  confidence: 0.85,
  ...over,
});

const supplier = (over: Partial<SupplierEvidence> = {}): SupplierEvidence => ({
  supplier: "Amazon UK",
  title: "Stainless Steel Pet Water Fountain 2L",
  price: 12.5,
  postage: 0,
  currency: "GBP",
  stockStatus: "in_stock",
  deliveryDaysMax: 3,
  productUrl: null,
  observedAt: "2026-10-04T09:00:00.000Z",
  confidence: 0.8,
  ...over,
});

const trend = (over: Partial<TrendEvidence> = {}): TrendEvidence => ({ keyword: "pet water fountain", geo: "GB", direction: "rising", changePct: 40, latestValue: 78, dateTo: "2026-10-01", observedAt: "2026-10-02T00:00:00.000Z", ...over });

const ev = (over: Partial<ImportedEvidence> = {}): ImportedEvidence => ({ research: null, supplier: null, trend: null, ownSales: null, ...over });

function captureAnalysis(rec = supplierRecord()) {
  const product = productFromSupplierCapture(rec, rec.provenance.observedAt);
  return analysisFromCapture(product, DEFAULT_SETTINGS, [], NOW);
}

describe("capture-created (non-demo) products", () => {
  it("creates a real, non-demo product with no invented marketplace listings", () => {
    const r = captureAnalysis();
    expect(r.isDemo).toBe(false);
    expect(r.listings).toHaveLength(0);
    expect(r.product.source).toBe("supplier_observation");
    expect(r.product.asin).toBe("B0TESTCAP1");
    expect(r.profit.supplierPrice.value).toBe(12.5);
    expect(r.sales.windows[30].value).toBeNull(); // nothing fabricated
    expect(captureProductId(supplierRecord())).toBe("amazon-uk:B0TESTCAP1");
    expect(captureProductId(supplierRecord({ supplierRef: null }))).toMatch(/^cap-[0-9a-f]+$/);
  });

  it("without imported evidence it stays unscored and says sales data is unavailable", () => {
    const i = analyseOpportunity(captureAnalysis(), [], DEFAULT_SETTINGS, NOW);
    expect(i.opportunity.score).toBeNull();
    expect(i.historicalSalesUnavailable).toBe(true);
    expect(i.classification.code).toBe("INSUFFICIENT_DATA");
  });

  it("Product Research + supplier capture drive demand, competition and profit", () => {
    const evidence = ev({ research: research(), supplier: supplier() });
    const i = analyseOpportunity(captureAnalysis(), [], DEFAULT_SETTINGS, NOW, evidence);
    expect(i.importedEvidence).toEqual({ present: true, applied: true, note: null });
    expect(i.salesEvidence).toBe("research");
    expect(i.historicalSalesUnavailable).toBe(false);
    expect(i.scores.demand.score).not.toBeNull();
    expect(i.scores.demand.summary).toContain("eBay Product Research");
    expect(i.scores.demand.reasons.some((r) => r.source === "ebay_product_research")).toBe(true);
    expect(i.scores.competition.score).not.toBeNull();
    expect(i.scores.competition.summary).toContain("38 sellers");
    expect(i.scores.profitability.score).not.toBeNull();
    expect(i.evidenceProfit?.salePrice).toBe(27.99);
    expect(i.evidenceProfit?.supplierPrice).toBe(12.5);
    expect(i.opportunity.score).not.toBeNull();
    expect(i.opportunity.score!).toBeLessThanOrEqual(80); // query-level research cap
    expect(i.evidenceBadges).toEqual(expect.arrayContaining(["EBAY_PRODUCT_RESEARCH", "SUPPLIER_OBSERVATION"]));
    expect(i.evidenceBadges).not.toContain("DEMO_DATA");
    expect(i.classification.concerns.find((c) => c.code === "WEAK_MATCH")?.severity).toBe(1);
    expect(i.headline).toContain("Product Research");
  });

  it("never combines imported evidence with demo data", async () => {
    const demo = await demoAnalysis("B0DEMO0002", DEFAULT_SETTINGS, NOW);
    const plain = analyseOpportunity(demo, [], DEFAULT_SETTINGS, NOW);
    const withEv = analyseOpportunity(demo, [], DEFAULT_SETTINGS, NOW, ev({ research: research(), supplier: supplier({ stockStatus: "out_of_stock" }), trend: trend() }));
    expect(withEv.opportunity.score).toBe(plain.opportunity.score);
    expect(withEv.scores.demand.score).toBe(plain.scores.demand.score);
    expect(withEv.scores.risk.score).toBe(plain.scores.risk.score);
    expect(withEv.importedEvidence.applied).toBe(false);
    expect(withEv.importedEvidence.note).toMatch(/never combined with demo data/);
    expect(withEv.evidenceBadges).toContain("DEMO_DATA");
    expect(withEv.evidenceBadges).not.toContain("EBAY_PRODUCT_RESEARCH");
  });

  it("confidence rises when verified Product Research values are present", () => {
    const base = analyseOpportunity(captureAnalysis(), [], DEFAULT_SETTINGS, NOW, ev({ supplier: supplier(), research: research({ totalSold: null, sellThroughPct: null, trend: null }) }));
    const rich = analyseOpportunity(captureAnalysis(), [], DEFAULT_SETTINGS, NOW, ev({ supplier: supplier(), research: research() }));
    expect(rich.confidence.score).toBeGreaterThan(base.confidence.score);
  });

  it("stale research raises risk and lowers confidence", () => {
    const fresh = analyseOpportunity(captureAnalysis(), [], DEFAULT_SETTINGS, NOW, ev({ supplier: supplier(), research: research() }));
    const stale = analyseOpportunity(captureAnalysis(), [], DEFAULT_SETTINGS, NOW, ev({ supplier: supplier(), research: research({ observedAt: "2026-07-01T00:00:00.000Z" }) }));
    expect(stale.scores.risk.score!).toBeGreaterThan(fresh.scores.risk.score!);
    expect(stale.scores.risk.reasons.some((r) => r.label === "Stale Product Research")).toBe(true);
    expect(stale.scores.demand.confidence.score).toBeLessThan(fresh.scores.demand.confidence.score);
    expect(stale.scores.demand.reasons.some((r) => r.label === "Stale capture")).toBe(true);
  });

  it("a supplier capture showing out of stock raises risk and a supplier concern", () => {
    const i = analyseOpportunity(captureAnalysis(), [], DEFAULT_SETTINGS, NOW, ev({ supplier: supplier({ stockStatus: "out_of_stock", observedAt: "2026-10-05T08:00:00.000Z" }), research: research() }));
    expect(i.scores.risk.reasons.some((r) => r.label === "Supplier out of stock")).toBe(true);
    expect(i.classification.concerns.some((c) => c.code === "SUPPLIER_VOLATILITY" && c.severity === 3)).toBe(true);
  });

  it("Google Trends shapes momentum only — labelled as search interest, never sales", () => {
    const i = analyseOpportunity(captureAnalysis(), [], DEFAULT_SETTINGS, NOW, ev({ supplier: supplier(), research: research({ trend: null }), trend: trend() }));
    expect(i.scores.momentum.score).toBeGreaterThan(50);
    expect(i.scores.momentum.reasons.find((r) => r.source === "google_trends")?.detail).toContain("never sales");
    // Trends never becomes demand
    expect(i.scores.demand.reasons.some((r) => r.source === "google_trends")).toBe(false);
  });

  it("verified own sales take priority as demand evidence", () => {
    const i = analyseOpportunity(captureAnalysis(), [], DEFAULT_SETTINGS, NOW, ev({ supplier: supplier(), research: research(), ownSales: { units30: 14, unitsTotal: 30, revenueTotal: 820, avgPrice: 27.33, firstSaleAt: "2026-08-01T00:00:00.000Z", lastSaleAt: "2026-10-01T00:00:00.000Z", currency: "GBP" } }));
    expect(i.salesEvidence).toBe("own_sales");
    expect(i.evidenceBadges).toContain("VERIFIED_OWN_SALES");
    expect(i.scores.demand.summary).toContain("VERIFIED OWN SALES");
  });

  it("observations record imported evidence and the import trigger", () => {
    const r = captureAnalysis();
    const evidence = ev({ supplier: supplier({ price: 11.0, stockStatus: "low_stock", observedAt: "2026-10-05T08:00:00.000Z" }), research: research(), trend: trend() });
    const intel = analyseOpportunity(r, [], DEFAULT_SETTINGS, NOW, evidence);
    const o = observationFromAnalysis({ productId: "p1", result: r, intel, sellerKeys: [], evidence, trigger: "import", observedAt: NOW.toISOString() });
    expect(o.trigger).toBe("import");
    expect(o.observedAt).toBe(NOW.toISOString());
    expect(o.isDemo).toBe(false);
    expect(o.sellThroughPct).toBe(62);
    expect(o.researchSellerCount).toBe(38);
    expect(o.searchInterest).toBe(78);
    expect(o.stockStatus).toBe("low_stock");
    expect(o.supplierPrice).toBe(11); // newer capture than the analysis
    expect(o.supplierPriceSource).toBe("supplier_observation");
    expect(o.salesEvidence).toBe("research");
    expect(o.evidenceSources).toEqual(expect.arrayContaining(["EBAY_PRODUCT_RESEARCH", "SUPPLIER_OBSERVATION", "GOOGLE_TRENDS"]));
  });
});

describe("own business intelligence (OWN STORE VERIFIED DATA)", () => {
  const sale = (over: Partial<OwnSale>): OwnSale => ({ itemId: "1001", sku: "FOUNT-2L", title: "Pet Fountain 2L", quantity: 1, unitPrice: 25, postageCharged: 0, totalPrice: 25, ebayFees: 3.5, adFees: null, soldViaPromoted: false, currency: "GBP", saleDate: "2026-09-10T10:00:00.000Z", ...over });
  const sales: OwnSale[] = [
    sale({}),
    sale({ saleDate: "2026-09-20T10:00:00.000Z", quantity: 2, totalPrice: 50, ebayFees: 7, adFees: 2, soldViaPromoted: true }),
    sale({ itemId: "2002", sku: "BOWL-1", title: "Ceramic Bowl", totalPrice: 12, unitPrice: 12, ebayFees: 1.8, saleDate: "2026-08-15T10:00:00.000Z" }),
    sale({ itemId: "3003", sku: null, title: "US item", currency: "USD", totalPrice: 30 }),
  ];

  it("computes revenue, units, ASP, velocity, repeat products and monthly figures", () => {
    const o = computeOwnBusiness({ sales, listings: [], ads: [], now: NOW });
    expect(o.label).toBe(OWN_STORE_LABEL);
    expect(o.currency).toBe("GBP");
    expect(o.totals.revenue).toBe(87);
    expect(o.totals.units).toBe(4);
    expect(o.totals.avgSellingPrice).toBe(21.75);
    expect(o.totals.ebayFees).toBe(12.3);
    expect(o.products[0].itemId).toBe("1001");
    expect(o.products[0].repeat).toBe(true);
    expect(o.repeatProducts).toBe(1);
    expect(o.monthly).toEqual([
      { month: "2026-08", units: 1, revenue: 12 },
      { month: "2026-09", units: 3, revenue: 75 },
    ]);
    expect(o.velocity?.units30).toBe(3); // 30 days to the last sale in the data (historical)
    expect(o.notes.some((n) => n.includes("other currencies"))).toBe(true);
    expect(o.totals.profit).toBeNull(); // no costs known → never guessed
  });

  it("calculates profit only where unit costs are known", () => {
    const o = computeOwnBusiness({ sales, listings: [], ads: [], unitCosts: new Map([["FOUNT-2L", 10]]), now: NOW });
    const fountain = o.products.find((p) => p.sku === "FOUNT-2L")!;
    expect(fountain.profit).toBe(75 - 3.5 - 7 - 2 - 30);
    expect(o.products.find((p) => p.sku === "BOWL-1")!.profit).toBeNull();
    expect(o.totals.profitCoveragePct).toBe(86);
  });

  it("measures ad efficiency from the marketing report", () => {
    const o = computeOwnBusiness({ sales, listings: [], ads: [{ itemId: "1001", title: null, campaign: "Autumn", impressions: 4000, clicks: 120, soldQuantity: 2, salesAmount: 50, adFees: 4, currency: "GBP" }], now: NOW });
    expect(o.ads?.acosPct).toBe(8);
    expect(o.ads?.roas).toBe(12.5);
    expect(o.ads?.promotedUnits).toBe(2);
  });

  it("own-sales evidence matches by item id or SKU and refuses stale 30-day rates", () => {
    const e = ownSalesEvidenceFor({ itemIds: [], skus: ["fount-2l"] }, sales, NOW)!;
    expect(e.unitsTotal).toBe(3);
    expect(e.units30).toBe(3);
    const old = ownSalesEvidenceFor({ itemIds: ["2002"], skus: [] }, sales, NOW)!;
    expect(old.units30).toBeNull(); // last sale 2026-08-15 is > 45 days before NOW
    expect(ownSalesEvidenceFor({ itemIds: ["nope"], skus: [] }, sales, NOW)).toBeNull();
  });
});
