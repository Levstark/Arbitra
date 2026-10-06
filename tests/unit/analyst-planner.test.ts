import { describe, expect, it } from "vitest";
import { ANALYST_TOOL_IDS, INTENT_TOOLS, classifyQuestion, detectFactRequests, planQuery, type CatalogProduct, type CatalogSeller, type ConversationTurn } from "@/lib/analyst/planner";
import { ANALYST_INTENTS, ANALYST_MODES } from "@/lib/analyst/types";

/**
 * Query planner: question classification, analyst modes, tool routing (only relevant tools),
 * entity and conversation-reference resolution, and fact-request detection (the input to the
 * hallucination guards).
 */

const NOW = new Date("2026-10-06T12:00:00Z");
const P = (id: string, title: string, extra: Partial<CatalogProduct> = {}): CatalogProduct => ({ productId: `00000000-0000-4000-8000-00000000000${id}`, title, ...extra });
const products = [
  P("1", "Stainless Steel Pet Water Fountain 2L Quiet Pump", { sourceProductId: "B0TESTCAP1" }),
  P("2", "Breezo Portable Desk Fan", { sourceProductId: "B0DEMO0002", seasonalEventIds: ["summer"] }),
  P("3", "Clockora Atomic Wall Clock 12.5 Inch Black", { sourceProductId: "B0DEMO0001" }),
  P("4", "Spooky Halloween LED Pumpkin Lantern", { seasonalEventIds: ["halloween"] }),
];
const sellers: CatalogSeller[] = [
  { sellerKey: "10000000-0000-4000-8000-000000000001", username: "thistle_trading" },
  { sellerKey: "10000000-0000-4000-8000-000000000002", username: "homeharbour_uk" },
];
const plan = (question: string, extra: Partial<Parameters<typeof planQuery>[0]> = {}) => planQuery({ question, mode: "AUTO", now: NOW, catalog: { products, sellers }, ...extra });

describe("classification of the analyst's target questions", () => {
  const cases: Array<[string, string]> = [
    ["What should I sell this month?", "TOP_OPPORTUNITIES"],
    ["Find my strongest current opportunities.", "TOP_OPPORTUNITIES"],
    ["Which products should I avoid?", "AVOID_LIST"],
    ["Compare these products.", "COMPARE_PRODUCTS"],
    ["Why is this product marked SELL?", "EXPLAIN_VERDICT"],
    ["Why is this product marked AVOID?", "EXPLAIN_VERDICT"],
    ["Analyse this seller.", "SELLER_ANALYSIS"],
    ["Compare these sellers.", "COMPARE_SELLERS"],
    ["What is this seller doing better than me?", "SELLER_VS_ME"],
    ["What products are gaining momentum?", "MOMENTUM_UP"],
    ["What products are losing momentum?", "MOMENTUM_DOWN"],
    ["What should I sell for Halloween?", "SEASONAL"],
    ["What should I prepare for Christmas?", "SEASONAL"],
    ["What opportunities exist next month?", "SEASONAL"],
    ["Which products have strong demand but weak competition?", "DEMAND_VS_COMPETITION"],
    ["Which products have good margins but unacceptable risk?", "MARGIN_VS_RISK"],
    ["What supplier price changes matter?", "SUPPLIER_CHANGES"],
    ["What reviews reveal recurring customer pain points?", "REVIEW_PAIN_POINTS"],
    ["What psychological improvements would make this listing stronger?", "LISTING_PSYCHOLOGY"],
    ["How should I structure this title?", "TITLE_STRUCTURE"],
    ["What weaknesses exist in this description?", "DESCRIPTION_WEAKNESSES"],
    ["What image concepts would improve trust and click-through?", "IMAGE_CONCEPTS"],
    ["Which products deserve more research?", "NEEDS_RESEARCH"],
    ["What evidence am I missing before making this decision?", "MISSING_EVIDENCE"],
    ["What changed since my last analysis?", "WHAT_CHANGED"],
    ["What should I investigate today?", "INVESTIGATE_TODAY"],
    ["What are the biggest threats in my current product set?", "THREATS"],
    ["Why?", "EXPLAIN_VERDICT"],
    ["Show evidence", "EXPLAIN_VERDICT"],
    ["What changed?", "WHAT_CHANGED"],
    ["What would make this score higher?", "IMPROVE_SCORE"],
    ["What would make this product become SELL?", "IMPROVE_SCORE"],
    ["What evidence would change your mind?", "IMPROVE_SCORE"],
    ["Compare against previous analysis.", "WHAT_CHANGED"],
    ["How is my store doing?", "OWN_BUSINESS"],
    ["What's the profit margin on this?", "PROFIT_ANALYSIS"],
    ["Is this risky? Any VeRO issues?", "RISK_ANALYSIS"],
    ["What can you do?", "HELP"],
  ];
  for (const [q, intent] of cases) it(`“${q}” → ${intent}`, () => expect(classifyQuestion(q).intent).toBe(intent));
});

describe("modes", () => {
  it("covers AUTO + 10 analyst modes; AUTO picks the mode from the question", () => {
    expect(ANALYST_MODES).toHaveLength(11);
    expect(plan("Which products should I avoid?").mode).toBe("RISK");
    expect(plan("What should I prepare for Christmas?").mode).toBe("SEASONAL");
    expect(plan("How is my store doing?").mode).toBe("OWN_BUSINESS");
  });
  it("a chosen mode steers open-ended questions", () => {
    expect(classifyQuestion("Tell me about it", "SELLER").intent).toBe("SELLER_ANALYSIS");
    expect(classifyQuestion("What's coming up?", "SEASONAL").intent).toBe("SEASONAL");
    expect(classifyQuestion("Thoughts?", "PROFIT").intent).toBe("PROFIT_ANALYSIS");
    expect(classifyQuestion("Thoughts?", "REVIEW").intent).toBe("REVIEW_PAIN_POINTS");
    expect(plan("Anything?", { mode: "OWN_BUSINESS" }).intent).toBe("OWN_BUSINESS");
  });
});

describe("tool routing", () => {
  it("every intent routes only to known tools; product questions never touch seller tools", () => {
    for (const intent of ANALYST_INTENTS) for (const t of INTENT_TOOLS[intent]) expect(ANALYST_TOOL_IDS).toContain(t);
    const p = plan("Should I sell the desk fan?");
    expect(p.tools).toContain("getProductIntelligence");
    expect(p.tools).not.toContain("getSellerIntelligence");
    expect(p.tools).not.toContain("compareSellers");
  });
  it("own-store questions run only own-store tools; seasonal questions don't load seller dossiers", () => {
    expect(plan("How is my store doing?").tools).toEqual(["getOwnBusinessPerformance", "getImportedEvidence"]);
    const s = plan("What should I prepare for Christmas?");
    expect(s.tools).toContain("getSeasonalOpportunities");
    expect(s.tools.some((t) => t.includes("Seller"))).toBe(false);
  });
  it("help needs no tools", () => expect(plan("What can you do?").tools).toEqual([]));
});

describe("entity resolution", () => {
  it("resolves products by distinctive title words, ASIN or id", () => {
    expect(plan("Should I sell the pet water fountain?").productIds).toEqual([products[0].productId]);
    expect(plan("Tell me about B0DEMO0001").productIds).toEqual([products[2].productId]);
    expect(plan(`Analyse ${products[1].productId}`).productIds).toEqual([products[1].productId]);
  });
  it("comparison picks up several products; ambiguous single mentions are flagged, not guessed", () => {
    expect(plan("Compare the desk fan and the wall clock").productIds.sort()).toEqual([products[1].productId, products[2].productId].sort());
    const amb = planQuery({ question: "Should I sell the lamp?", mode: "AUTO", now: NOW, catalog: { products: [P("5", "Lumina LED Desk Lamp"), P("6", "Lumina LED Floor Lamp")], sellers } });
    expect(amb.ambiguities.join(" ")).toMatch(/Several of your products match/);
  });
  it("unknown products → needs a product (no guessing)", () => {
    const p = plan("Should I sell the quantum toaster?");
    expect(p.productIds).toEqual([]);
    expect(p.needs.product).toBe(true);
  });
  it("only products in the user's catalogue are accepted from the UI context", () => {
    const foreign = "99999999-0000-4000-8000-000000000009";
    const p = plan("Should I sell this?", { contextProductIds: [foreign] });
    expect(p.productIds).toEqual([]);
    expect(p.needs.product).toBe(true);
  });
  it("resolves sellers by username and turns 'compare a and b' into a seller comparison", () => {
    const p = plan("Compare thistle_trading and homeharbour_uk");
    expect(p.intent).toBe("COMPARE_SELLERS");
    expect(p.sellerKeys).toHaveLength(2);
    expect(plan("Tell me about thistle_trading").intent).toBe("SELLER_ANALYSIS");
  });
  it("seasonal events and horizons", () => {
    expect(plan("What should I sell for Halloween?").seasonal).toEqual({ eventIds: ["halloween"], view: "NEXT_90" });
    expect(plan("What opportunities exist next month?").seasonal?.view).toBe("NEXT_60");
    const mine = plan("What about my Halloween products?");
    expect(mine.references.find((r) => r.via === "seasonal")?.resolved).toBe(true);
  });
});

describe("conversation references", () => {
  const turn = (at: string, intent: string, productIds: string[] = [], sellerKeys: string[] = []): ConversationTurn => ({ at, intent, productIds, sellerKeys });
  it("'why?' / 'this product' use the previous answer", () => {
    const history = [turn("2026-10-06T10:00:00Z", "PRODUCT_VERDICT", [products[0].productId])];
    const p = plan("Why?", { history });
    expect(p.productIds).toEqual([products[0].productId]);
    expect(p.references.some((r) => r.via === "conversation" && r.resolved)).toBe(true);
    expect(plan("What would make this product become SELL?", { history }).productIds).toEqual([products[0].productId]);
  });
  it("'the product we analysed yesterday' looks across conversations; ambiguous days are flagged", () => {
    const recentHistory = [turn("2026-10-05T09:00:00Z", "PRODUCT_VERDICT", [products[2].productId])];
    expect(plan("What would make the product we analysed yesterday score higher?", { recentHistory }).productIds).toEqual([products[2].productId]);
    const two = [...recentHistory, turn("2026-10-05T15:00:00Z", "PRODUCT_VERDICT", [products[1].productId])];
    const amb = plan("What would make the product we analysed yesterday score higher?", { recentHistory: two });
    expect(amb.productIds).toEqual([]);
    expect(amb.ambiguities.join(" ")).toMatch(/More than one product came up yesterday/);
    const none = plan("Tell me about the product we analysed yesterday");
    expect(none.references.some((r) => !r.resolved)).toBe(true);
  });
  it("'the seller I compared earlier' after a comparison of two asks which one", () => {
    const history = [turn("2026-10-06T10:00:00Z", "COMPARE_SELLERS", [], sellers.map((s) => s.sellerKey))];
    const p = plan("What is the seller I compared earlier doing better than me?", { history });
    expect(p.intent).toBe("SELLER_VS_ME");
    expect(p.ambiguities.join(" ")).toMatch(/compared 2 sellers/);
    const single = plan("Analyse that seller again", { history: [turn("2026-10-06T10:00:00Z", "SELLER_ANALYSIS", [], [sellers[0].sellerKey])] });
    expect(single.sellerKeys).toEqual([sellers[0].sellerKey]);
  });
});

describe("fact requests (hallucination guard inputs)", () => {
  const types = (q: string) => detectFactRequests(q).map((f) => `${f.type}:${f.subject}`);
  it("detects requests for facts Arbitra may not have", () => {
    expect(types("How many units did thistle_trading sell last month?")).toEqual(["SALES_VOLUME:market"]);
    expect(types("How many have I sold?")).toEqual(["SALES_VOLUME:own"]);
    expect(types("How many will I sell next month?")[0]).toBe("FORECAST:own");
    expect(types("Exactly how many were bought on Amazon?")).toContain("AMAZON_VOLUME:market");
    expect(types("What is this seller's revenue?")).toContain("COMPETITOR_PRIVATE:market");
    expect(types("Convert the review count into sales")).toContain("REVIEWS_TO_SALES:market");
    expect(types("Does Google Trends interest mean sales?")).toContain("TRENDS_TO_SALES:market");
    expect(types("What's the monthly search volume?")).toContain("SEARCH_VOLUME:market");
    expect(types("What is the live eBay price right now?")).toContain("LIVE_DATA:market");
    expect(types("What is the sold price of the clock?")).toContain("SOLD_PRICE:market");
  });
  it("routes bare fact questions to the guard, own-store sales to OWN_BUSINESS", () => {
    expect(classifyQuestion("How many units did the desk fan sell last month?").intent).toBe("UNAVAILABLE_FACT");
    expect(classifyQuestion("How many have I sold?").intent).toBe("OWN_BUSINESS");
    expect(plan("How many will I sell next month?").intent).toBe("UNAVAILABLE_FACT");
  });
});

describe("follow-ups continue the current subject (but never hijack a newly named product)", () => {
  const history: ConversationTurn[] = [{ at: "2026-10-06T10:00:00Z", intent: "PRODUCT_VERDICT", productIds: [products[0].productId], sellerKeys: [] }];
  it("'what evidence would change your mind?' continues with the product being discussed", () => {
    const p = plan("What evidence would change your mind?", { history });
    expect(p.intent).toBe("IMPROVE_SCORE");
    expect(p.productIds).toEqual([products[0].productId]);
    expect(plan("What about the margin?", { history, mode: "PROFIT" }).productIds).toEqual([products[0].productId]);
  });
  it("a newly named, unknown product is not replaced by the previous one", () => {
    const p = plan("Should I sell the quantum toaster?", { history });
    expect(p.productIds).toEqual([]);
    expect(p.needs.product).toBe(true);
  });
});
