import { describe, expect, it } from "vitest";
import { salesFromLifetimeAverage, salesFromSnapshots, salesTrend, summarizeSales } from "@/lib/domain/sales";
import { computeCompetition, decideVerdict, opportunityScore, scoreDemand } from "@/lib/domain/scoring";
import { priceHistoryStats } from "@/lib/domain/price-history";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import type { ListingSales } from "@/lib/domain/types";

const ls = (id: string, w: Partial<Record<1 | 3 | 7 | 14 | 30 | 60 | 90, number>>, extra: Partial<ListingSales> = {}): ListingSales => ({
  listingId: id,
  windows: w,
  lastSoldAt: new Date(Date.now() - 86_400_000).toISOString(),
  source: "ebay_insights",
  confidence: 0.95,
  method: "insights_api",
  ...extra,
});

const competitors = (n: number) => Array.from({ length: n }, (_, i) => ({ listingId: `l${i}`, seller: `seller${i}`, price: 20 + i, shipping: 0, matchScore: 92, sellerFeedbackScore: 100, topRated: false }));

describe("sales summary", () => {
  it("never invents data when nothing is available", () => {
    const s = summarizeSales([]);
    expect(s.windows[30].value).toBeNull();
    expect(s.windows[30].source).toBe("unavailable");
    expect(s.notes[0]).toMatch(/Historical sold data is unavailable/);
    expect(scoreDemand(s, DEFAULT_SETTINGS).score).toBeNull();
  });

  it("sums matched listings and keeps the source", () => {
    const s = summarizeSales([ls("a", { 7: 2, 30: 10 }), ls("b", { 7: 3, 30: 7 })]);
    expect(s.windows[7].value).toBe(5);
    expect(s.windows[30].value).toBe(17);
    expect(s.source).toBe("ebay_insights");
    expect(s.isEstimated).toBe(false);
  });

  it("labels lifetime averages as estimates with no trend", () => {
    const est = salesFromLifetimeAverage("x", 120, new Date(Date.now() - 120 * 86_400_000).toISOString())!;
    expect(est.source).toBe("estimated");
    expect(est.windows[30]).toBeCloseTo(30, 0);
    const s = summarizeSales([est]);
    expect(s.isEstimated).toBe(true);
    expect(salesTrend(s).code).toBeNull();
  });

  it("derives per-period sales from our own snapshots", () => {
    const day = 86_400_000;
    const now = Date.now();
    const r = salesFromSnapshots("x", [
      { capturedAt: new Date(now - 10 * day).toISOString(), soldQuantity: 100 },
      { capturedAt: new Date(now - 6 * day).toISOString(), soldQuantity: 104 },
      { capturedAt: new Date(now).toISOString(), soldQuantity: 110 },
    ])!;
    expect(r.source).toBe("observed");
    expect(r.windows[7]).toBe(10);
    expect(r.windows[3]).toBe(6);
    expect(r.windows[30]).toBeUndefined(); // not covered by our history → not claimed
  });

  it("labels trends", () => {
    expect(salesTrend(summarizeSales([ls("a", { 7: 6, 30: 10 })])).code).toBe("RAPIDLY_INCREASING");
    expect(salesTrend(summarizeSales([ls("a", { 7: 3, 30: 12 })])).code).toBe("STABLE");
    expect(salesTrend(summarizeSales([ls("a", { 7: 0, 30: 1 })])).code).toBe("LOW_ACTIVITY");
  });
});

describe("competition & verdict", () => {
  it("computes the sales-to-competition ratio from the spec examples", () => {
    expect(computeCompetition(competitors(5), 0, 25, null, DEFAULT_SETTINGS).salesToCompetitionRatio).toBe(5);
    expect(computeCompetition(competitors(20), 0, 5, null, DEFAULT_SETTINGS).salesToCompetitionRatio).toBe(0.25);
  });

  const base = { dataConfidence: 80, salesIsEstimated: false, profitAvailable: true, settings: DEFAULT_SETTINGS };

  it("does not call 3 sales with 1 competitor saturated", () => {
    const v = decideVerdict({ ...base, opportunity: 62, directCompetitors: 1, sales30: 3, ratio: 3 });
    expect(v.code).not.toBe("OVERSATURATED");
    expect(v.code).toBe("PROMISING");
  });

  it("calls 3 sales across 50 competitors oversaturated", () => {
    const v = decideVerdict({ ...base, opportunity: 50, directCompetitors: 50, sales30: 3, ratio: 0.06 });
    expect(v.code).toBe("OVERSATURATED");
  });

  it("refuses to guess without sold data or with low confidence", () => {
    expect(decideVerdict({ ...base, opportunity: null, directCompetitors: 4, sales30: null, ratio: null }).code).toBe("INSUFFICIENT_DATA");
    expect(decideVerdict({ ...base, dataConfidence: 20, opportunity: 80, directCompetitors: 4, sales30: 20, ratio: 5 }).code).toBe("INSUFFICIENT_DATA");
  });

  it("flags low demand and profit below minimums", () => {
    expect(decideVerdict({ ...base, opportunity: 60, directCompetitors: 2, sales30: 1, ratio: 0.5 }).code).toBe("LOW_DEMAND");
    expect(decideVerdict({ ...base, opportunity: 75, directCompetitors: 2, sales30: 10, ratio: 5, belowProfitMinimums: true }).code).toBe("COMPETITIVE");
  });

  it("applies configurable weights", () => {
    const scores = { demand: 84, competition: 28, profit: 79, risk: 20 };
    expect(opportunityScore(scores, DEFAULT_SETTINGS.weights)).toBe(Math.round(84 * 0.35 + 72 * 0.25 + 79 * 0.25 + 80 * 0.15));
    expect(opportunityScore({ ...scores, demand: null }, DEFAULT_SETTINGS.weights)).toBeNull();
  });
});

describe("price history", () => {
  it("only reports what we observed", () => {
    const d = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    const st = priceHistoryStats([
      { capturedAt: d(9), price: 19.99 },
      { capturedAt: d(8), price: 18.99 },
      { capturedAt: d(5), price: 21.49 },
      { capturedAt: d(0), price: 17.99 },
    ]);
    expect(st.observations).toBe(4);
    expect(st.avg7d).toBeCloseTo((21.49 + 17.99) / 2, 2);
    expect(st.change7dPct).toBeCloseTo(((17.99 - 18.99) / 18.99) * 100, 1);
    expect(st.volatilityPct).toBeGreaterThan(0);
    expect(priceHistoryStats([{ capturedAt: d(0), price: 10 }]).volatilityPct).toBeNull();
  });
});
