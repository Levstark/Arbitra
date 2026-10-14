import { describe, expect, it, vi } from "vitest";
import { analystConfidence, DEMO_CONFIDENCE_CAP } from "@/lib/analyst/confidence";
import { buildCase } from "@/lib/analyst/case";
import { composeAnswer } from "@/lib/analyst/compose";
import { crossAnalyseProduct } from "@/lib/analyst/cross";
import { emptyAnalystData, type AnalystData } from "@/lib/analyst/data";
import { dossierEvidence, type ProductDossier } from "@/lib/analyst/dossier";
import { answerFactRequests, ungroundedNumbers } from "@/lib/analyst/guards";
import { planQuery } from "@/lib/analyst/planner";
import { acceptNarrative, withNarrative, DETERMINISTIC_PROVIDER, type AnalystLanguageProvider } from "@/lib/analyst/provider";
import { EvidencePool, provenanceForSource } from "@/lib/analyst/provenance";
import type { EvidenceRef } from "@/lib/analyst/types";
import { productVerdict } from "@/lib/analyst/verdict";

vi.mock("server-only", () => ({}));
const { ollamaProvider } = await import("@/lib/services/analyst/providers");

/**
 * Analyst core (pure): confidence engine, cross-analysis, contradictory evidence, verdict
 * rules (never one metric), hallucination guards, grounded composition and the language-
 * provider gate.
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

describe("provenance mapping", () => {
  it("never upgrades provenance", () => {
    expect(provenanceForSource("seller_hub")).toBe("OWN_STORE_VERIFIED");
    expect(provenanceForSource("ebay_product_research")).toBe("IMPORTED");
    expect(provenanceForSource("browser_observed")).toBe("DIRECTLY_OBSERVED");
    expect(provenanceForSource("supplier_observation", { viaCompanion: true })).toBe("DIRECTLY_OBSERVED");
    expect(provenanceForSource("user")).toBe("USER_SUPPLIED");
    expect(provenanceForSource("estimated")).toBe("INFERRED");
    expect(provenanceForSource("demo")).toBe("DEMO");
    expect(provenanceForSource(null)).toBe("UNAVAILABLE");
  });
  it("a missing value is always UNAVAILABLE, never 0", () => {
    const pool = new EvidencePool(NOW);
    pool.add({ id: "x", kind: "analysis", provenance: "IMPORTED", source: "t", field: "f", value: null });
    expect(pool.get("x")).toMatchObject({ provenance: "UNAVAILABLE", value: null, display: "unavailable" });
    expect(pool.addKnown({ id: "y", kind: "analysis", provenance: "IMPORTED", source: "t", field: "f", value: Number.NaN })).toBeNull();
  });
});

describe("confidence engine", () => {
  const ev = (o: Partial<EvidenceRef>): EvidenceRef => ({ id: Math.random().toString(36), kind: "research", provenance: "IMPORTED", source: "eBay Product Research", subject: null, productId: null, sellerKey: null, field: "f", value: 1, display: "1", observedAt: iso(1), freshness: "FRESH", confidence: null, recordId: null, href: null, note: null, ...o });
  it("no evidence → INSUFFICIENT DATA", () => expect(analystConfidence({ evidence: [], contradictions: 0, missingCritical: [], now: NOW }).level).toBe("INSUFFICIENT_DATA"));
  it("does not mirror the opportunity score (same evidence, different opportunity → same confidence)", () => {
    const a = caseOf(dossier({ opportunity: { score: 90, summary: "" } }));
    const b = caseOf(dossier({ opportunity: { score: 40, summary: "" } }));
    expect(a.confidence.score).toBe(b.confidence.score);
  });
  it("rewards independent sources, own-store verification and imported research; penalises contradictions and gaps", () => {
    const one = analystConfidence({ evidence: [ev({})], contradictions: 0, missingCritical: [], now: NOW });
    const many = analystConfidence({ evidence: [ev({}), ev({ provenance: "OWN_STORE_VERIFIED", kind: "own_sales", source: "Seller Hub" }), ev({ provenance: "DIRECTLY_OBSERVED", kind: "supplier", source: "Supplier capture", observedAt: iso(3) })], contradictions: 0, missingCritical: [], now: NOW });
    expect(many.score).toBeGreaterThan(one.score);
    expect(many.factors.map((f) => f.key)).toEqual(expect.arrayContaining(["own-store", "research"]));
    const contra = analystConfidence({ evidence: [ev({}), ev({ provenance: "OWN_STORE_VERIFIED", source: "Seller Hub" })], contradictions: 2, missingCritical: ["Supplier price"], now: NOW });
    expect(contra.factors.find((f) => f.key === "contradictions")?.effect).toBe(-20);
    expect(contra.factors.find((f) => f.key === "missing")?.effect).toBe(-5);
  });
  it("penalises conclusions that rest mostly on inference, and stale data", () => {
    const inferred = analystConfidence({ evidence: [ev({ provenance: "INFERRED" }), ev({ provenance: "INFERRED" }), ev({ provenance: "INFERRED" }), ev({})], contradictions: 0, missingCritical: [], now: NOW });
    expect(inferred.factors.find((f) => f.key === "inference")!.effect).toBeLessThan(0);
    const stale = analystConfidence({ evidence: [ev({ observedAt: iso(60) })], contradictions: 0, missingCritical: [], now: NOW });
    const fresh = analystConfidence({ evidence: [ev({})], contradictions: 0, missingCritical: [], now: NOW });
    expect(stale.score).toBeLessThan(fresh.score);
  });
  it("demo data is capped at LOW", () => {
    const c = caseOf(dossier({ isDemo: true, marketSource: "demo", market: { ...dossier().market, source: "demo" } }));
    expect(c.confidence.score).toBeLessThanOrEqual(DEMO_CONFIDENCE_CAP);
    expect(c.confidence.level).toBe("LOW");
  });
});

describe("cross-analysis + contradictions", () => {
  it("demand × competition supports a strong-demand / weak-competition product", () => {
    const c = caseOf(dossier());
    expect(c.cross.find((f) => f.key === "demand_competition")?.stance).toBe("supports");
  });
  it("missing demand is UNKNOWN with the missing input named — never inferred", () => {
    const c = caseOf(dossier({ historicalSalesUnavailable: true, salesEvidence: "none", scores: { ...dossier().scores, demand: { score: null, summary: "" } } }));
    const f = c.cross.find((x) => x.key === "demand_competition")!;
    expect(f.stance).toBe("unknown");
    expect(f.missing[0]).toMatch(/Sold-data evidence/);
  });
  it("high search interest + weak store conversion is a contradiction, not strong demand", () => {
    const d = dossier({
      evidence: { ...dossier().evidence!, trend: { id: "t1", keyword: "pet fountain", geo: "GB", direction: "rising", changePct: 40, latestValue: 90, dateTo: iso(3), observedAt: iso(3) } },
      ownListing: { title: "My fountain", price: 27, impressions: 9000, pageViews: 250, clickThroughPct: 1.8, salesConversionPct: 0.4, watchers: 2, quantitySold: 1, observedAt: iso(5) },
    });
    const c = caseOf(d);
    const k = c.contradictions.map((x) => x.key);
    expect(k).toContain("interest_conversion");
    expect(k).toContain("own_vs_research");
    expect(c.contradictions.find((x) => x.key === "interest_conversion")!.resolution).toMatch(/does not call this strong demand/);
  });
  it("a good rating hiding a recurring complaint is flagged (themes marked inferred)", () => {
    const d = dossier({ evidence: { ...dossier().evidence!, reviews: { averageRating: 4.5, reviewCount: 900, distribution: null, complaints: ["Pump stopped working"], recurringProblems: ["Pump stopped working"], positiveThemes: [], themesOrigin: "inferred", sourceDomain: "amazon.co.uk", observedAt: iso(2) } } });
    const c = caseOf(d);
    expect(c.cross.find((f) => f.key === "ratings_complaints")?.text).toMatch(/INFERRED/);
    expect(c.contradictions.some((x) => x.key === "ratings_complaints")).toBe(true);
  });
  it("good margin with unacceptable risk is called out; asking-price margins are flagged as weak inputs", () => {
    const risky = caseOf(dossier({ scores: { ...dossier().scores, risk: { score: 80, summary: "" } } }));
    expect(risky.cross.find((f) => f.key === "risk_profit")?.title).toBe("Good margin, unacceptable risk");
    const asking = caseOf(dossier({ profit: { ...dossier().profit, salePriceBasis: "market_asking" } }));
    expect(asking.cross.find((f) => f.key === "profit_confidence")?.stance).toBe("warns");
  });
  it("every finding cites evidence that exists", () => {
    const pool = new EvidencePool(NOW);
    const d = dossier();
    const ids = dossierEvidence(d, pool);
    for (const f of crossAnalyseProduct(d, ids).findings) for (const id of f.evidenceIds) expect(pool.has(id)).toBe(true);
  });
});

describe("verdicts — never from one metric", () => {
  it("STRONG SELL needs product-level sold-data demand, high confidence, 2+ independent sources and no contradictions", () => {
    // query-level eBay Product Research is MODERATE evidence: SELL at most, with the reason shown
    const research = caseOf(dossier({ ownListing: null }));
    expect(research.strength.strength).toBe("MODERATE");
    expect(research.verdict.code).toBe("SELL");
    expect(research.verdict.blockers.some((b) => /Evidence strength is moderate/.test(b.text))).toBe(true);
    expect(research.confidence.score).toBeLessThanOrEqual(69);
    // your own verified sales of this item are product-level evidence
    const own = caseOf(dossier({ ownListing: null, salesEvidence: "own_sales", evidence: { ...dossier().evidence!, ownSales: { units30: 24, unitsTotal: 70, revenueTotal: 1900, avgPrice: 27.5, firstSaleAt: iso(80), lastSaleAt: iso(1), currency: "GBP" } } }));
    expect(own.strength.strength).toBe("STRONG");
    expect(own.verdict.code).toBe("STRONG_SELL");
    const noSold = caseOf(dossier({ salesEvidence: "estimated" }));
    expect(noSold.verdict.code).not.toBe("STRONG_SELL");
  });
  it("missing inputs mean RESEARCH MORE, an unset postage cost holds SELL at WATCH, stale evidence weakens it", () => {
    const noSupplier = caseOf(dossier({ profit: { ...dossier().profit, supplierPrice: null, netProfit: null, marginPct: null } }));
    expect(noSupplier.strength.strength).toBe("RESEARCH_REQUIRED");
    expect(noSupplier.verdict.code).toBe("RESEARCH_MORE");
    const postage = caseOf(dossier({ profit: { ...dossier().profit, ownPostage: null } }));
    expect(postage.strength.gaps.map((g) => g.key)).toContain("postage");
    expect(postage.verdict.code).toBe("WATCH");
    expect(postage.verdict.blockers.some((b) => /postage cost/.test(b.text))).toBe(true);
    const set = caseOf(dossier({ profit: { ...dossier().profit, ownPostage: 3.2 } }));
    expect(set.verdict.code).toBe("SELL");
    const stale = caseOf(dossier({ evidence: { ...dossier().evidence!, research: { ...dossier().evidence!.research!, observedAt: iso(45) } } }));
    expect(stale.strength.strength).toBe("WEAK");
    expect(stale.strength.gaps.map((g) => g.key)).toContain("stale_demand");
    expect(stale.verdict.code).toBe("RESEARCH_MORE"); // refresh the research before deciding
  });
  it("contradictions cap SELL at WATCH (no blind averaging)", () => {
    const d = dossier({ evidence: { ...dossier().evidence!, trend: { id: "t", keyword: "k", geo: null, direction: "rising", changePct: 30, latestValue: 80, dateTo: iso(2), observedAt: iso(2) } }, ownListing: { title: "t", price: 1, impressions: 1, pageViews: 300, clickThroughPct: 1, salesConversionPct: 0.3, watchers: 0, quantitySold: 1, observedAt: iso(2) } });
    const c = caseOf(d);
    expect(c.verdict.code).toBe("WATCH");
    expect(c.verdict.blockers.some((b) => /contradiction/.test(b.text))).toBe(true);
  });
  it("a sky-high opportunity score alone never makes a SELL", () => {
    const c = caseOf(dossier({ opportunity: { score: 95, summary: "" }, classification: { code: "INSUFFICIENT_DATA", label: "INSUFFICIENT DATA", summary: "Not enough evidence", concerns: [], supports: [], checks: [] } }));
    expect(c.verdict.code).toBe("RESEARCH_MORE");
  });
  it("AVOID with serious concerns across dimensions → STRONG AVOID; HIGH RISK compliance → STRONG AVOID", () => {
    const concerns = [
      { code: "LOW_MARGIN", dimension: "profit", severity: 3 as const, title: "Low margin", detail: "", evidenceId: "m" },
      { code: "OVERSATURATION", dimension: "competition", severity: 2 as const, title: "Oversaturated", detail: "", evidenceId: "c" },
      { code: "PRICE_WAR", dimension: "competition", severity: 2 as const, title: "Price war", detail: "", evidenceId: "p" },
    ];
    expect(caseOf(dossier({ classification: { code: "AVOID", label: "AVOID", summary: "x", concerns, supports: [], checks: [] } })).verdict.code).toBe("STRONG_AVOID");
    expect(caseOf(dossier({ classification: { code: "AVOID", label: "AVOID", summary: "x", concerns: concerns.slice(1), supports: [], checks: [] } })).verdict.code).toBe("AVOID");
    const hr = caseOf(dossier({ classification: { code: "HIGH_RISK", label: "HIGH RISK", summary: "x", concerns: [{ code: "IP_VERO", dimension: "compliance", severity: 3, title: "VeRO brand", detail: "", evidenceId: "v" }], supports: [], checks: [] } }));
    expect(hr.verdict.code).toBe("STRONG_AVOID");
  });
  it("demo data is never a SELL; a supplier stock-out holds a SELL at WATCH", () => {
    expect(["SELL", "STRONG_SELL"]).not.toContain(caseOf(dossier({ isDemo: true })).verdict.code);
    const oos = caseOf(dossier({ evidence: { ...dossier().evidence!, supplier: { ...dossier().evidence!.supplier!, stockStatus: "out_of_stock" } } }));
    expect(oos.verdict.code).toBe("WATCH");
  });
  it("explains what would raise or lower it", () => {
    const c = caseOf(dossier({ classification: { code: "INVESTIGATE", label: "INVESTIGATE", summary: "Check", concerns: [], supports: [], checks: ["Confirm brand rules"] }, salesEvidence: "none", historicalSalesUnavailable: true }));
    expect(c.verdict.upgradeIf.join(" ")).toMatch(/Sold-data evidence/);
    expect(c.verdict.downgradeIf.length).toBeGreaterThan(0);
    expect(productVerdict).toBeTypeOf("function");
  });
});

describe("hallucination guards", () => {
  it("answers sales questions only from evidence with provenance, otherwise UNAVAILABLE", () => {
    const pool = new EvidencePool(NOW);
    const withResearch = dossier();
    const without = dossier({ productId: "00000000-0000-4000-8000-0000000000b2", title: "Mystery Gadget", evidence: null, salesEvidence: "none", historicalSalesUnavailable: true });
    const cases = [withResearch, without].map((d) => ({ d, ids: dossierEvidence(d, pool) }));
    const out = answerFactRequests([{ type: "SALES_VOLUME", subject: "market", phrase: "how many sold" }], { cases, ownBusiness: null, ownBusinessIds: { units: null, revenue: null, period: null }, pool });
    expect(out.statements[0].text).toMatch(/eBay Product Research reports 520 sold in 90 days.*IMPORTED/);
    expect(out.unavailable[0].text).toMatch(/Mystery Gadget: exact sales volume is UNAVAILABLE/);
    const own = answerFactRequests([{ type: "SALES_VOLUME", subject: "own", phrase: "my sales" }], { cases: [], ownBusiness: null, ownBusinessIds: { units: null, revenue: null, period: null }, pool });
    expect(own.unavailable[0].text).toMatch(/no Seller Hub orders report/);
  });
  it("forecasts, private seller data, review→sales and trends→sales are always unavailable", () => {
    const pool = new EvidencePool(NOW);
    for (const type of ["FORECAST", "COMPETITOR_PRIVATE", "REVIEWS_TO_SALES", "TRENDS_TO_SALES", "SEARCH_VOLUME", "LIVE_DATA"] as const) {
      const out = answerFactRequests([{ type, subject: "market", phrase: "x" }], { cases: [], ownBusiness: null, ownBusinessIds: { units: null, revenue: null, period: null }, pool });
      expect(out.statements).toEqual([]);
      expect(out.unavailable.length).toBe(1);
    }
  });
  it("asking prices are never presented as sold prices", () => {
    const pool = new EvidencePool(NOW);
    const d = dossier({ evidence: null, profit: { ...dossier().profit, salePriceBasis: "market_asking" } });
    const out = answerFactRequests([{ type: "SOLD_PRICE", subject: "market", phrase: "sold price" }], { cases: [{ d, ids: dossierEvidence(d, pool) }], ownBusiness: null, ownBusinessIds: { units: null, revenue: null, period: null }, pool });
    expect(out.unavailable[0].text).toMatch(/sold prices are UNAVAILABLE.*asking prices are not sold prices/);
  });
  it("detects numbers that aren't in the grounded sources", () => {
    expect(ungroundedNumbers("Margin 34% on £27.99, about 520 sold.", ["average sold £27.99", "margin 34%", "520 sold in 90 days"])).toEqual([]);
    expect(ungroundedNumbers("You will sell 1,200 units at £30.00 (45% margin).", ["£27.99", "34%"])).toEqual(["1,200", "£30.00", "45%"]);
    expect(ungroundedNumbers("Check 3 things in 2026.", [])).toEqual([]); // small counts and years are fine
  });
});

describe("grounded composition", () => {
  function data(dossiers: ProductDossier[]): AnalystData {
    return { ...emptyAnalystData(NOW), dossiers, catalogProducts: dossiers.map((d) => ({ productId: d.productId, title: d.title, isDemo: d.isDemo, opportunity: d.opportunity.score, analysedAt: d.analysedAt! })), portfolioSize: dossiers.length };
  }
  const plan = (q: string, d: ProductDossier[]) => planQuery({ question: q, mode: "AUTO", now: NOW, catalog: { products: d.map((x) => ({ productId: x.productId, title: x.title })), sellers: [] } });
  it("every statement cites existing evidence; inferred-only statements are marked", () => {
    const d = [dossier()];
    const a = composeAnswer(plan("Should I sell the quiet pet fountain?", d), data(d));
    const ids = new Set(a.evidence.map((e) => e.id));
    for (const s of [...a.why, ...a.risks, ...a.opportunity, ...a.next, ...(a.verdict?.reasons ?? [])]) for (const id of s.evidenceIds) expect(ids.has(id)).toBe(true);
    const inferredOnly = a.why.find((s) => s.evidenceIds.length && s.evidenceIds.every((id) => a.evidence.find((e) => e.id === id)!.provenance === "INFERRED"));
    if (inferredOnly) expect(inferredOnly.inferred).toBe(true);
    expect(a.verdict?.code).toBe("SELL");
    expect(a.format).toBe("structured");
    const text = [a.headline, ...a.why.map((s) => s.text)].join(" ");
    expect(ungroundedNumbers(text, [...a.evidence.map((e) => `${e.display} ${e.note ?? ""} ${e.field}`), a.headline, ...a.why.map((s) => s.text)])).toEqual([]);
  });
  it("simple questions get a simple answer; empty data says so", () => {
    const a = composeAnswer(plan("What should I sell this month?", []), data([]));
    expect(a.format).toBe("simple");
    expect(a.headline).toMatch(/haven't analysed any products/);
    expect(a.verdict).toBeNull();
  });
  it("help lists modes and provenance categories", () => {
    const a = composeAnswer(plan("What can you do?", []), data([]));
    expect(a.why.map((s) => s.text).join(" ")).toMatch(/OWN STORE VERIFIED DATA/);
  });
  it("speaks one decision vocabulary: no second classification verdict, whole-% estimates, UK dates", () => {
    // postage unset → the decision is WATCH even though the scores alone support SELL
    const d = [dossier({ profit: { ...dossier().profit, ownPostage: null, marginPct: 34.27 } })];
    const why = composeAnswer(plan("Why is the quiet pet fountain marked this way?", d), data(d));
    expect(why.verdict?.code).toBe("WATCH");
    expect(why.headline).toMatch(/is WATCH/);
    expect(why.headline).not.toMatch(/strong candidate|INVESTIGATE|Classified/);
    const all = [why.headline, ...why.why, ...why.risks, ...why.opportunity, ...why.next].map((s) => (typeof s === "string" ? s : s.text)).join(" ");
    expect(all).not.toMatch(/Classified (SELL|INVESTIGATE|INSUFFICIENT)/);
    expect(all).not.toMatch(/34\.3%/);
    const research = composeAnswer(plan("Which products deserve more research?", d), data(d));
    expect(research.headline).toMatch(/1 product needs more research before you decide/);
    expect(research.items[0].verdict).toBe("WATCH");
    const xmas = composeAnswer(plan("What should I prepare for Christmas?", d), data(d));
    expect([...xmas.next, ...xmas.opportunity].map((s) => s.text).join(" ")).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});

describe("language provider gate (optional, never required)", () => {
  const d = [dossier()];
  const base = composeAnswer(planQuery({ question: "Should I sell the quiet pet fountain?", mode: "AUTO", now: NOW, catalog: { products: d.map((x) => ({ productId: x.productId, title: x.title })), sellers: [] } }), { ...emptyAnalystData(NOW), dossiers: d });
  const fake = (text: string): AnalystLanguageProvider => ({ id: "fake", label: "Fake model", local: true, isConfigured: () => true, narrate: async () => text });
  it("the default is deterministic — no narrative, no model", async () => {
    expect((await withNarrative(base, DETERMINISTIC_PROVIDER)).provider).toEqual({ id: "deterministic", narrative: null });
  });
  it("accepts a grounded narrative and rejects invented numbers or promises", async () => {
    expect(acceptNarrative("Margin is about 34% at an average sold price of £27.99.", base).ok).toBe(true);
    const bad = await withNarrative(base, fake("Guaranteed to sell 1,500 units a month at £39.99."));
    expect(bad.provider.narrative).toBeNull();
    expect(bad.notes.join(" ")).toMatch(/rejected/);
    const good = await withNarrative(base, fake("A strong candidate: 64% sell-through in research you imported."));
    expect(good.provider).toEqual({ id: "fake", narrative: "A strong candidate: 64% sell-through in research you imported." });
  });
  it("Ollama is local-only and optional", async () => {
    expect(ollamaProvider("https://api.example.com", "llama3.1").isConfigured()).toBe(false);
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ response: "Strong candidate with 64% sell-through." }), { status: 200 })) as unknown as typeof fetch;
    const p = ollamaProvider("http://127.0.0.1:11434", "llama3.1", fetchImpl);
    expect(p.isConfigured()).toBe(true);
    const out = await withNarrative(base, p);
    expect(out.provider.id).toBe("ollama");
    const body = JSON.parse(((fetchImpl as unknown as { mock: { calls: Array<[unknown, { body: string }]> } }).mock.calls[0][1]).body);
    expect(body.prompt).not.toMatch(/productId|userId|@/); // only the grounded statements are sent
  });
});
