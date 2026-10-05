import { describe, expect, it } from "vitest";
import type { ProductObservation, Signal } from "@/lib/intelligence/observations";
import { buildMarketPulse, filterPulseItems, parsePulseFilters, PULSE_SECTIONS, type PulseItem } from "@/lib/intelligence/market-pulse";
import { detectSignals, detectSignalsAcrossHistory, THRESHOLDS } from "@/lib/intelligence/signals";

const NOW = new Date("2026-10-05T10:00:00Z");

function obs(over: Partial<ProductObservation> = {}): ProductObservation {
  return {
    productId: "p1",
    observedAt: "2026-10-05T09:00:00.000Z",
    isDemo: false,
    dataSource: "ebay_api",
    supplierPrice: 10,
    supplierPriceSource: "user",
    marketMedianPrice: 25,
    marketLowestPrice: 22,
    marketHighestPrice: 29,
    competitorCount: 10,
    uniqueSellers: 10,
    similarCount: 5,
    competitorListingIds: [],
    competitorSellerKeys: [],
    marginPct: 30,
    netProfit: 7,
    matchConfidence: 92,
    dataConfidence: 70,
    opportunityScore: 60,
    demandScore: null,
    competitionScore: 50,
    profitabilityScore: 70,
    riskScore: 20,
    momentumScore: null,
    classification: "INVESTIGATE",
    salesEvidence: "none",
    ...over,
  };
}
const prev = (over: Partial<ProductObservation> = {}) => obs({ observedAt: "2026-09-28T09:00:00.000Z", ...over });
const types = (s: Signal[]) => s.map((x) => x.type).sort();

describe("signal engine (stored observations only)", () => {
  it("emits nothing when nothing changed", () => {
    expect(detectSignals(prev(), obs(), { now: NOW })).toEqual([]);
  });

  it("competition drop / spike trigger at their thresholds and not just below", () => {
    expect(types(detectSignals(prev({ uniqueSellers: 10 }), obs({ uniqueSellers: 8 }), { now: NOW }))).toContain("COMPETITION_DROP"); // −20%
    expect(types(detectSignals(prev({ uniqueSellers: 10 }), obs({ uniqueSellers: 9 }), { now: NOW }))).not.toContain("COMPETITION_DROP"); // −10%
    expect(types(detectSignals(prev({ uniqueSellers: 8 }), obs({ uniqueSellers: 10 }), { now: NOW }))).toContain("COMPETITION_SPIKE"); // +25%, +2
    expect(types(detectSignals(prev({ uniqueSellers: 10 }), obs({ uniqueSellers: 11 }), { now: NOW }))).not.toContain("COMPETITION_SPIKE");
  });

  it("supplier price moves of ±5% trigger, smaller moves don't", () => {
    const up = detectSignals(prev({ supplierPrice: 10 }), obs({ supplierPrice: 10.5 }), { now: NOW });
    expect(types(up)).toContain("SUPPLIER_PRICE_INCREASE");
    expect(types(detectSignals(prev({ supplierPrice: 10 }), obs({ supplierPrice: 9.5 }), { now: NOW }))).toContain("SUPPLIER_PRICE_DROP");
    expect(types(detectSignals(prev({ supplierPrice: 10 }), obs({ supplierPrice: 10.4 }), { now: NOW }))).toEqual([]);
    const s = up.find((x) => x.type === "SUPPLIER_PRICE_INCREASE")!;
    expect(s.before).toBe(10);
    expect(s.after).toBe(10.5);
    expect(s.detail.length).toBeGreaterThan(10);
  });

  it("margin expansion / compression use percentage points", () => {
    expect(types(detectSignals(prev({ marginPct: 30 }), obs({ marginPct: 33 }), { now: NOW }))).toContain("MARGIN_EXPANSION");
    expect(types(detectSignals(prev({ marginPct: 30 }), obs({ marginPct: 27 }), { now: NOW }))).toContain("MARGIN_COMPRESSION");
    expect(types(detectSignals(prev({ marginPct: 30 }), obs({ marginPct: 32 }), { now: NOW }))).toEqual([]);
  });

  it("price anomaly when the lowest price is far below the median", () => {
    expect(types(detectSignals(prev(), obs({ marketLowestPrice: 15, marketMedianPrice: 25 }), { now: NOW }))).toContain("PRICE_ANOMALY");
  });

  it("match confidence drop", () => {
    expect(types(detectSignals(prev({ matchConfidence: 92 }), obs({ matchConfidence: 80 }), { now: NOW }))).toContain("MATCH_CONFIDENCE_DROP");
    expect(types(detectSignals(prev({ matchConfidence: 80 }), obs({ matchConfidence: 72 }), { now: NOW }))).toContain("MATCH_CONFIDENCE_DROP"); // crossed below 75
  });

  it("never treats a null as zero", () => {
    expect(detectSignals(prev({ uniqueSellers: null, competitorCount: null, supplierPrice: null, marginPct: null, matchConfidence: null }), obs(), { now: NOW }).filter((s) => !s.type.startsWith("SEASONAL"))).toEqual([]);
    expect(detectSignals(prev(), obs({ uniqueSellers: null, competitorCount: null, supplierPrice: null, marginPct: null, matchConfidence: null }), { now: NOW }).filter((s) => !s.type.startsWith("SEASONAL") && s.type !== "PRICE_ANOMALY")).toEqual([]);
  });

  it("never compares demo with real observations", () => {
    expect(detectSignals(prev({ isDemo: true, uniqueSellers: 30, supplierPrice: 5 }), obs(), { now: NOW }).filter((s) => !s.type.startsWith("SEASONAL"))).toEqual([]);
  });

  it("seasonal opening and closing come from the calendar plus the observation timestamps", () => {
    const halloween = { eventId: "halloween", name: "Halloween", researchStart: "2026-09-15", sellingEnd: "2026-10-12", relevance: 80 };
    const opening = detectSignals(prev({ observedAt: "2026-09-10T09:00:00.000Z" }), obs({ observedAt: "2026-09-20T09:00:00.000Z" }), { now: new Date("2026-09-20T10:00:00Z"), seasonal: [halloween] });
    expect(types(opening)).toContain("SEASONAL_WINDOW_OPENING");
    const closing = detectSignals(prev(), obs(), { now: NOW, seasonal: [halloween] });
    expect(types(closing)).toContain("SEASONAL_WINDOW_CLOSING");
    const irrelevant = detectSignals(prev(), obs(), { now: NOW, seasonal: [{ ...halloween, relevance: 10 }] });
    expect(types(irrelevant)).not.toContain("SEASONAL_WINDOW_CLOSING");
  });

  it("produces stable, idempotent keys", () => {
    const a = detectSignals(prev({ uniqueSellers: 20 }), obs(), { now: NOW });
    const b = detectSignals(prev({ uniqueSellers: 20 }), obs(), { now: NOW });
    expect(a.map((s) => s.key)).toEqual(b.map((s) => s.key));
    expect(a[0].key).toBe(`p1:COMPETITION_DROP:${obs().observedAt}`);
  });

  it("walks consecutive pairs across history", () => {
    const history = [prev({ observedAt: "2026-09-01T09:00:00.000Z", supplierPrice: 10 }), prev({ observedAt: "2026-09-15T09:00:00.000Z", supplierPrice: 11 }), obs({ supplierPrice: 9.9 })];
    const all = detectSignalsAcrossHistory(history, { now: NOW });
    expect(types(all)).toEqual(expect.arrayContaining(["SUPPLIER_PRICE_INCREASE", "SUPPLIER_PRICE_DROP"]));
  });

  it("exposes its thresholds", () => {
    expect(THRESHOLDS).toBeTruthy();
  });
});

function item(over: Partial<PulseItem> = {}): PulseItem {
  return {
    productId: "p1",
    title: "Item",
    imageUrl: null,
    category: "Home",
    marketplace: "EBAY_GB",
    isDemo: false,
    observedAt: "2026-10-04T10:00:00.000Z",
    firstObservedAt: "2026-09-01T10:00:00.000Z",
    observations: 3,
    supplierPrice: 10,
    marginPct: 25,
    uniqueSellers: 5,
    opportunity: 60,
    confidenceLevel: "MEDIUM",
    classification: "INVESTIGATE",
    momentum: null,
    signals: [],
    seasonalEventIds: [],
    watched: false,
    historicalSalesUnavailable: true,
    ...over,
  };
}

const sig = (type: Signal["type"], productId = "p1"): Signal => ({
  type,
  severity: "info",
  productId,
  key: `${productId}:${type}`,
  detectedAt: "2026-10-04T10:00:00.000Z",
  fromObservedAt: null,
  toObservedAt: "2026-10-04T10:00:00.000Z",
  title: type,
  detail: type,
  before: null,
  after: null,
  change: null,
  changePct: null,
  evidence: [],
  confidence: { level: "MEDIUM", score: 55, reasons: [] },
  isDemo: false,
});

describe("market pulse", () => {
  it("empty input → every section empty", () => {
    const p = buildMarketPulse([], {}, NOW);
    for (const s of PULSE_SECTIONS) expect(p.sections[s]).toEqual([]);
    expect(p.total).toBe(0);
  });

  it("places items by explicit rules and explains why", () => {
    const items = [
      item({ productId: "hi", opportunity: 78, classification: "INVESTIGATE" }),
      item({ productId: "cool", signals: [sig("COMPETITION_DROP", "cool")] }),
      item({ productId: "margin", signals: [sig("MARGIN_EXPANSION", "margin")] }),
      item({ productId: "threat", classification: "AVOID" }),
      item({ productId: "watch", watched: true }),
      item({ productId: "mom", momentum: 72, observations: 2 }),
      item({ productId: "new", firstObservedAt: "2026-10-01T10:00:00.000Z", opportunity: 58 }),
    ];
    const p = buildMarketPulse(items, {}, NOW);
    const ids = (s: (typeof PULSE_SECTIONS)[number]) => p.sections[s].map((e) => e.item.productId);
    expect(ids("HIGH_OPPORTUNITY")).toContain("hi");
    expect(ids("COMPETITION_COOLING")).toEqual(["cool"]);
    expect(ids("MARGIN_EXPANSION")).toEqual(["margin"]);
    expect(ids("THREAT")).toContain("threat");
    expect(ids("WATCH")).toContain("watch");
    expect(ids("MOMENTUM")).toEqual(["mom"]);
    expect(ids("EMERGING")).toContain("new");
    expect(ids("HIGH_OPPORTUNITY")).not.toContain("threat");
    for (const s of PULSE_SECTIONS) for (const e of p.sections[s]) expect(e.reason.length).toBeGreaterThan(5);
  });

  it("AVOID / LOW confidence items never count as high opportunity", () => {
    const p = buildMarketPulse([item({ opportunity: 90, classification: "AVOID" }), item({ productId: "p2", opportunity: 90, confidenceLevel: "LOW" })], {}, NOW);
    expect(p.sections.HIGH_OPPORTUNITY).toEqual([]);
  });

  it("filters: each one, combined, and items without data for a set filter are hidden", () => {
    const items = [item({ productId: "a", supplierPrice: 8, marginPct: 30, category: "Home" }), item({ productId: "b", supplierPrice: 20, marginPct: 10, category: "Toys" }), item({ productId: "c", supplierPrice: null, marginPct: null })];
    expect(filterPulseItems(items, { maxSupplierCost: 15 }, NOW).map((i) => i.productId)).toEqual(["a"]);
    expect(filterPulseItems(items, { minMargin: 20 }, NOW).map((i) => i.productId)).toEqual(["a"]);
    expect(filterPulseItems(items, { category: "Toys" }, NOW).map((i) => i.productId)).toEqual(["b"]);
    expect(filterPulseItems(items, {}, NOW)).toHaveLength(3);
    expect(filterPulseItems([item({ observedAt: "2026-08-01T00:00:00.000Z" })], { maxAgeDays: 30 }, NOW)).toEqual([]);
    expect(filterPulseItems([item({ confidenceLevel: "LOW" })], { minConfidence: "MEDIUM" }, NOW)).toEqual([]);
  });

  it("parses URL params tolerantly", () => {
    const f = parsePulseFilters({ maxSupplierCost: "15", minMargin: "abc", minConfidence: "HIGH", season: "christmas", maxAgeDays: ["7", "9"] });
    expect(f.maxSupplierCost).toBe(15);
    expect(f.minMargin).toBeUndefined();
    expect(f.minConfidence).toBe("HIGH");
    expect(f.season).toBe("christmas");
  });
});
