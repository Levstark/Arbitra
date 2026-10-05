import { describe, expect, it } from "vitest";
import type { AnalysisResult } from "@/lib/domain/analysis";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { DEMO_CATALOG } from "@/lib/providers/demo/catalog";
import { classifyOpportunity, detectConcerns } from "@/lib/intelligence/classification";
import { HISTORICAL_SALES_UNAVAILABLE, type ExplainedScore } from "@/lib/intelligence/core";
import type { ProductObservation } from "@/lib/intelligence/observations";
import { analyseOpportunity, computeOpportunityIntelligence, OPPORTUNITY_CAPS, salesEvidenceOf } from "@/lib/intelligence/opportunity";
import type { ProductRiskFinding } from "@/lib/intelligence/product-risk";
import { demoAnalysis, liveLikeAnalysisWithoutSales } from "../helpers/analysis-fixture";

const NOW = new Date("2026-10-05T10:00:00Z");

function deepNumbersFinite(v: unknown, path = "$"): string[] {
  if (typeof v === "number") return Number.isFinite(v) ? [] : [path];
  if (Array.isArray(v)) return v.flatMap((x, i) => deepNumbersFinite(x, `${path}[${i}]`));
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => deepNumbersFinite(x, `${path}.${k}`));
  if (typeof v === "string" && /\bNaN\b|undefined|Infinity/.test(v)) return [`${path} (text)`];
  return [];
}

function obs(over: Partial<ProductObservation>): ProductObservation {
  return {
    productId: "p1",
    observedAt: "2026-09-25T10:00:00.000Z",
    isDemo: true,
    dataSource: "demo",
    supplierPrice: null,
    supplierPriceSource: null,
    marketMedianPrice: null,
    marketLowestPrice: null,
    marketHighestPrice: null,
    competitorCount: null,
    uniqueSellers: null,
    similarCount: null,
    competitorListingIds: [],
    competitorSellerKeys: [],
    marginPct: null,
    netProfit: null,
    matchConfidence: null,
    dataConfidence: null,
    opportunityScore: null,
    demandScore: null,
    competitionScore: null,
    profitabilityScore: null,
    riskScore: null,
    momentumScore: null,
    classification: null,
    salesEvidence: "real",
    ...over,
  };
}

describe("opportunity engine on the demo catalogue", () => {
  it("produces a spread of classifications and fully explained scores", async () => {
    const codes = new Set<string>();
    for (const a of DEMO_CATALOG) {
      const r = await demoAnalysis(a.asin, DEFAULT_SETTINGS, NOW);
      const i = analyseOpportunity(r, [], DEFAULT_SETTINGS, NOW);
      codes.add(i.classification.code);
      expect(i.isDemo).toBe(true);
      for (const s of Object.values(i.scores) as ExplainedScore[]) {
        expect(s.summary.length).toBeGreaterThan(0);
        expect(s.reasons.length).toBeGreaterThan(0);
        if (s.score !== null) expect(s.score).toBeGreaterThanOrEqual(0);
        if (s.score !== null) expect(s.score).toBeLessThanOrEqual(100);
      }
      expect(deepNumbersFinite(i)).toEqual([]);
      // demo data never reaches HIGH confidence
      expect(["HIGH", "VERY_HIGH"]).not.toContain(i.confidence.level);
    }
    for (const c of ["SELL", "INVESTIGATE", "AVOID", "INSUFFICIENT_DATA"]) expect(codes).toContain(c);
  });

  it("explains every opportunity point as weight × score", async () => {
    const i = analyseOpportunity(await demoAnalysis("B0DEMO0001", DEFAULT_SETTINGS, NOW), [], DEFAULT_SETTINGS, NOW);
    const contributions = i.opportunity.reasons.filter((r) => /× \d+% weight = [\d.]+ pts/.test(r.detail));
    expect(contributions.length).toBeGreaterThanOrEqual(4);
    const sum = contributions.reduce((t, r) => t + Number(/= ([\d.]+) pts/.exec(r.detail)![1]), 0);
    expect(Math.abs(sum - (i.opportunity.score ?? 0))).toBeLessThanOrEqual(1);
  });

  it("is deterministic for a fixed `now`", async () => {
    const r = await demoAnalysis("B0DEMO0006", DEFAULT_SETTINGS, NOW);
    expect(JSON.stringify(analyseOpportunity(r, [], DEFAULT_SETTINGS, NOW))).toBe(JSON.stringify(analyseOpportunity(r, [], DEFAULT_SETTINGS, NOW)));
  });
});

describe("no sold data (the pre-approval reality)", () => {
  it("never invents demand: null demand, the banner text, capped opportunity, never SELL, at most MEDIUM confidence", async () => {
    const r = await liveLikeAnalysisWithoutSales("B0DEMO0002", NOW);
    expect(salesEvidenceOf(r)).toBe("none");
    const i = analyseOpportunity(r, [], DEFAULT_SETTINGS, NOW);
    expect(i.isDemo).toBe(false);
    expect(i.scores.demand.score).toBeNull();
    expect(i.scores.demand.summary).toBe(HISTORICAL_SALES_UNAVAILABLE);
    expect(i.historicalSalesUnavailable).toBe(true);
    expect(i.opportunity.score).not.toBeNull();
    expect(i.opportunity.score!).toBeLessThanOrEqual(OPPORTUNITY_CAPS.noDemand);
    expect(i.classification.code).not.toBe("SELL");
    expect(["HIGH", "VERY_HIGH"]).not.toContain(i.confidence.level);
    expect(i.headline).toMatch(/historical sales data unavailable/i);
    expect(i.opportunity.reasons.some((x) => x.label === "Demand" && x.detail.includes(HISTORICAL_SALES_UNAVAILABLE))).toBe(true);
    // supply is described as supply, not turned into a demand number
    expect(i.scores.demand.reasons.some((x) => /supply, not demand/.test(x.label))).toBe(true);
  });

  it("returns null opportunity (not 0) when profit and competition can't be measured", async () => {
    const r = await liveLikeAnalysisWithoutSales("B0DEMO0002", NOW);
    const bare: AnalysisResult = {
      ...r,
      listings: [],
      profit: { ...r.profit, supplierPrice: { value: null, source: "unavailable" }, result: null, targets: null },
      scores: { ...r.scores, profit: { score: null, factors: [] }, competition: { score: null, factors: [] } },
    };
    const i = computeOpportunityIntelligence({ result: bare, history: [], now: NOW, settings: DEFAULT_SETTINGS });
    expect(i.opportunity.score).toBeNull();
    expect(i.classification.code).toBe("INSUFFICIENT_DATA");
  });
});

describe("momentum and history", () => {
  it("is null with no history and says history starts from Arbitra's first observation", async () => {
    const i = analyseOpportunity(await demoAnalysis("B0DEMO0001", DEFAULT_SETTINGS, NOW), [], DEFAULT_SETTINGS, NOW);
    expect(i.scores.momentum.score).toBeNull();
    expect(i.scores.momentum.summary).toMatch(/first recorded observation/);
  });

  it("rises when competition falls and margin expands between observations", async () => {
    const r = await demoAnalysis("B0DEMO0001", DEFAULT_SETTINGS, NOW);
    const better = obs({ uniqueSellers: r.competition.uniqueSellers + 3, marketMedianPrice: (r.competition.medianPrice ?? 20) * 0.9, marginPct: (r.profit.result?.marginPct ?? 20) - 6 });
    const worse = obs({ uniqueSellers: Math.max(0, r.competition.uniqueSellers - 3), marketMedianPrice: (r.competition.medianPrice ?? 20) * 1.1, marginPct: (r.profit.result?.marginPct ?? 20) + 6 });
    const up = analyseOpportunity(r, [better], DEFAULT_SETTINGS, NOW).scores.momentum;
    const down = analyseOpportunity(r, [worse], DEFAULT_SETTINGS, NOW).scores.momentum;
    expect(up.score!).toBeGreaterThan(60);
    expect(down.score!).toBeLessThan(40);
    expect(up.reasons.some((x) => x.label === "Competing sellers" && x.impact === "positive")).toBe(true);
  });

  it("never compares demo observations with real analyses", async () => {
    const r = await liveLikeAnalysisWithoutSales("B0DEMO0002", NOW);
    const i = analyseOpportunity(r, [obs({ isDemo: true, uniqueSellers: 50, marginPct: 1 })], DEFAULT_SETTINGS, NOW);
    expect(i.scores.momentum.score).toBeNull();
  });
});

describe("classification rules", () => {
  async function inputFor(asin: string) {
    const r = await demoAnalysis(asin, DEFAULT_SETTINGS, NOW);
    const i = analyseOpportunity(r, [], DEFAULT_SETTINGS, NOW);
    return { r, i };
  }

  it("a single weak metric never produces AVOID on its own", async () => {
    const { r, i } = await inputFor("B0DEMO0008"); // low demand, otherwise fine
    const c = classifyOpportunity({ opportunity: i.opportunity.score, scores: i.scores, result: r, productRisks: [], seasonal: null, settings: DEFAULT_SETTINGS, confidence: i.confidence });
    expect(c.code).not.toBe("AVOID");
    expect(c.code).not.toBe("HIGH_RISK");
  });

  it("negative profit plus oversaturation → AVOID with concerns from two dimensions", async () => {
    const { r, i } = await inputFor("B0DEMO0005");
    expect(i.classification.code).toBe("AVOID");
    expect(i.classification.group).toBe("AVOID_HIGH_RISK");
    const dims = new Set(i.classification.concerns.map((c) => c.dimension));
    expect(dims.size).toBeGreaterThanOrEqual(2);
    expect(detectConcerns({ scores: i.scores, result: r, productRisks: [], seasonal: null, settings: DEFAULT_SETTINGS }).map((c) => c.code)).toContain("OVERSATURATION");
  });

  it("a serious IP finding alone is not enough for HIGH RISK; with a second concern it is", async () => {
    const { r, i } = await inputFor("B0DEMO0008"); // a product with no other concerns
    expect(detectConcerns({ scores: i.scores, result: r, productRisks: [], seasonal: null, settings: DEFAULT_SETTINGS })).toEqual([]);
    const ip: ProductRiskFinding = { code: "IP_VERO", severity: 3, title: "Strict-IP brand", detail: "Brand known for strict IP enforcement", evidence: ["brand"], trigger: "ip-brand" };
    const shipping: ProductRiskFinding = { code: "DIFFICULT_SHIPPING", severity: 2, title: "Fragile", detail: "Glass", evidence: ["glass"], trigger: "fragile" };
    const base = { opportunity: i.opportunity.score, scores: { ...i.scores, risk: { ...i.scores.risk, score: 20 } }, result: r, seasonal: null, settings: DEFAULT_SETTINGS, confidence: i.confidence };
    const alone = classifyOpportunity({ ...base, productRisks: [ip] });
    expect(alone.code).not.toBe("HIGH_RISK");
    expect(alone.code).not.toBe("AVOID");
    expect(alone.checks.some((x) => x.includes("Strict-IP brand"))).toBe(true);
    const both = classifyOpportunity({ ...base, productRisks: [ip, shipping] });
    expect(both.code).toBe("HIGH_RISK");
    expect(both.summary).toMatch(/Check the rules/);
  });

  it("SELL needs real demand evidence, MEDIUM+ confidence and several supports", async () => {
    const { i } = await inputFor("B0DEMO0009");
    if (i.classification.code === "SELL") {
      expect(i.scores.demand.score).not.toBeNull();
      expect(i.classification.supports.length).toBeGreaterThanOrEqual(3);
      expect(i.classification.concerns.every((c) => c.severity < 3)).toBe(true);
    }
    const low = classifyOpportunity({ opportunity: 90, scores: i.scores, result: (await inputFor("B0DEMO0009")).r, productRisks: [], seasonal: null, settings: DEFAULT_SETTINGS, confidence: { level: "LOW", score: 35, reasons: ["test"] } });
    expect(low.code).not.toBe("SELL");
  });

  it("duplicate evidence (same trigger) never counts as two independent concerns", async () => {
    const { r, i } = await inputFor("B0DEMO0006");
    const a: ProductRiskFinding = { code: "SAFETY_COMPLIANCE", severity: 2, title: "Batteries", detail: "Lithium", evidence: ["lithium"], trigger: "lithium-battery" };
    const b: ProductRiskFinding = { ...a, code: "DIFFICULT_SHIPPING", title: "Battery shipping", trigger: "lithium-battery" };
    const c = classifyOpportunity({ opportunity: i.opportunity.score, scores: i.scores, result: r, productRisks: [a, b], seasonal: null, settings: DEFAULT_SETTINGS, confidence: i.confidence });
    expect(c.code).not.toBe("AVOID");
  });

  it("INVESTIGATE always says what to check", async () => {
    const r = await liveLikeAnalysisWithoutSales("B0DEMO0002", NOW);
    const i = analyseOpportunity(r, [], DEFAULT_SETTINGS, NOW);
    expect(i.classification.code).toBe("INVESTIGATE");
    expect(i.classification.checks.some((x) => /historical sales data is unavailable/i.test(x))).toBe(true);
  });
});
