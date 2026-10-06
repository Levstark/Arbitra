import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseHTML } from "linkedom";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { schema, type Db } from "@/lib/db/client";
import type { AnalysisResult } from "@/lib/domain/analysis";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { extractCapture, type CaptureDraft } from "@/lib/companion/adapters";
import { buildCaptureRequest } from "@/lib/ingestion/companion";
import { processTable } from "@/lib/ingestion/pipeline";
import { parseDelimited } from "@/lib/ingestion/text";
import type { AnalystAnswer, EvidenceRef, Statement } from "@/lib/analyst/types";
import { createTestDb } from "../helpers/test-db";
import { demoAnalysis } from "../helpers/analysis-fixture";

/**
 * AI Analyst end to end on an in-memory Postgres: planning → only the selected tools →
 * grounded answers with provenance → stored conversations. Covers product, comparison,
 * portfolio, seasonal, profit, risk, review, psychology, own-store, seller and history
 * questions; contradictory evidence; adversarial "invent a fact" questions; conversation
 * references; and cross-user isolation (engine, services and route).
 */

const h = vi.hoisted(() => ({ db: null as unknown as Db, user: null as null | { id: string; email: string; displayName: null; authProvider: "local" } }));
vi.mock("@/lib/db/client", async (importOriginal) => ({ ...(await importOriginal<object>()), getDb: async () => h.db }));
vi.mock("@/lib/auth/session", async (importOriginal) => ({ ...(await importOriginal<object>()), getCurrentUser: async () => h.user }));

const { askAnalyst } = await import("@/lib/services/analyst/engine");
const { getConversation, listConversations, deleteConversation } = await import("@/lib/services/analyst/conversation-service");
const { captureRecord, appendImportRecords, beginImport, finishImport } = await import("@/lib/services/ingestion/import-service");
const { processBrowserCapture } = await import("@/lib/services/companion/capture-service");
const { recordProductObservation } = await import("@/lib/services/intelligence/observation-service");
const { upsertListings } = await import("@/lib/services/listing-repository");
const { listKnownSellers } = await import("@/lib/services/intelligence/intelligence-service");
const { rerun } = await import("@/lib/services/analysis-service");
const { POST: askPOST } = await import("@/app/api/analyst/ask/route");

let close: () => Promise<void>;
let A: string;
let B: string;
let fan: string; // demo B0DEMO0002, two observations
let clock: string; // demo B0DEMO0001
let fountain: string; // real (non-demo) supplier-capture product with research, trends, traffic
let petlibro: string; // Browser Companion Amazon capture with reviews + indicator
let bProduct: string;
const T1 = new Date("2026-09-20T10:00:00Z");
const T2 = new Date("2026-10-04T10:00:00Z");
const NOW = new Date("2026-10-06T12:00:00Z");

async function storeAnalysis(uid: string, pid: string, result: AnalysisResult) {
  const ids = await upsertListings(h.db, result.listings.map((l) => l.listing));
  for (const l of result.listings) {
    const uuid = ids.get(l.listing.listingId);
    if (uuid) await h.db.insert(schema.productListingMatches).values({ productId: pid, listingUuid: uuid, matchConfidence: l.match.score, band: l.match.band, role: l.role }).onConflictDoNothing();
  }
  const [a] = await h.db
    .insert(schema.productAnalysis)
    .values({ productId: pid, userId: uid, verdict: result.verdict.code, dataConfidence: result.dataConfidence.score, opportunityScore: result.opportunity, medianPrice: result.competition.medianPrice, isDemo: result.isDemo, result, calculatedAt: new Date(result.calculatedAt) })
    .returning({ id: schema.productAnalysis.id });
  await recordProductObservation(h.db, { userId: uid, productId: pid, analysisId: a.id, result, settings: DEFAULT_SETTINGS, now: new Date(result.calculatedAt) });
}

async function demoProduct(uid: string, asin: string, title: string) {
  const [p] = await h.db.insert(schema.products).values({ userId: uid, sourceMarketplace: "AMAZON_UK", sourceUrl: `https://www.amazon.co.uk/dp/${asin}`, sourceProductId: asin, asin, title, dataSource: "demo", isDemo: true }).returning();
  return p.id;
}

async function importCsv(uid: string, csv: string, productId: string | null) {
  const r = processTable(parseDelimited(csv), { fileName: "x.csv", sourceType: "csv", now: NOW, defaultCurrency: "GBP", marketplace: "EBAY_GB" });
  if (!r.ok) throw new Error(r.error);
  const { importId } = await beginImport(uid, { kind: r.result.kind, sourceType: "csv", fileName: "x.csv", fileHash: randomUUID(), summary: { ...r.result.summary } }, h.db);
  await appendImportRecords(uid, importId, { records: JSON.parse(JSON.stringify(r.result.records)), productId }, h.db);
  await finishImport(uid, importId, h.db);
  return r.result.kind;
}

const ask = (uid: string, question: string, extra: Record<string, unknown> = {}, now = NOW) => askAnalyst(uid, { question, ...extra }, { db: h.db, now });

/** Every cited evidence id exists, and statements never cite nothing when they quote money. */
function assertGrounded(a: AnalystAnswer) {
  const ids = new Set(a.evidence.map((e) => e.id));
  const all: Statement[] = [...(a.verdict?.reasons ?? []), ...(a.verdict?.blockers ?? []), ...a.why, ...a.risks, ...a.opportunity, ...a.missing, ...a.next, ...a.unavailable, ...a.items.map((i) => i.reason)];
  for (const s of all) for (const id of s.evidenceIds) expect(ids.has(id), `missing evidence ${id} for “${s.text}”`).toBe(true);
  const displays = a.evidence.map((e) => `${e.display} ${e.note ?? ""} ${e.field}`).join(" | ");
  for (const s of all) {
    for (const m of s.text.match(/£\d[\d,]*\.\d{2}/g) ?? []) expect(displays.includes(m) || s.evidenceIds.length > 0, `ungrounded money ${m} in “${s.text}”`).toBe(true);
  }
  for (const e of a.evidence) {
    expect(["OWN_STORE_VERIFIED", "MARKETPLACE_API", "IMPORTED", "DIRECTLY_OBSERVED", "USER_SUPPLIED", "INFERRED", "DEMO", "UNAVAILABLE"]).toContain(e.provenance);
    if (e.value === null) expect(e.provenance).toBe("UNAVAILABLE");
    if (e.provenance === "UNAVAILABLE") expect(e.value, `${e.id} has a value but is UNAVAILABLE`).toBeNull();
  }
  expect(JSON.stringify(a)).not.toMatch(/\bNaN\b|undefined|\[object Object\]|Infinity/);
}
const ev = (a: AnalystAnswer, pred: (e: EvidenceRef) => boolean) => a.evidence.filter(pred);
const text = (a: AnalystAnswer) => JSON.stringify([a.headline, a.why, a.risks, a.opportunity, a.missing, a.next, a.unavailable, a.items, a.tables]);

const fx = (name: string) => readFileSync(join(process.cwd(), "tests/fixtures", name), "utf8");
function amazonDraft(): CaptureDraft {
  const r = extractCapture(parseHTML(fx("companion/amazon-product.html")).document as unknown as Document, "https://www.amazon.co.uk/PETLIBRO-Fountain/dp/B0PETLIB01", { now: NOW, includeReviewExcerpts: true });
  if (!r.ok) throw new Error(r.reason);
  return r.draft;
}

beforeAll(async () => {
  const t = await createTestDb();
  h.db = t.db;
  close = t.close;
  const [ua] = await h.db.insert(schema.users).values({ email: "analyst-a@example.com", authProvider: "local" }).returning();
  const [ub] = await h.db.insert(schema.users).values({ email: "analyst-b@example.com", authProvider: "local" }).returning();
  A = ua.id;
  B = ub.id;

  // demo desk fan: two analyses → history, signals (supplier price rose)
  fan = await demoProduct(A, "B0DEMO0002", "Breezo Portable Desk Fan");
  const r1 = await demoAnalysis("B0DEMO0002", DEFAULT_SETTINGS, T1);
  await storeAnalysis(A, fan, r1);
  const r2 = { ...rerun(r1, DEFAULT_SETTINGS, { supplierPrice: (r1.profit.supplierPrice.value ?? 8) + 3 }, []), calculatedAt: T2.toISOString() };
  await storeAnalysis(A, fan, r2);
  await h.db.insert(schema.watchlists).values({ userId: A, productId: fan });

  // demo wall clock
  clock = await demoProduct(A, "B0DEMO0001", "Clockora Atomic Wall Clock 12.5 Inch Black");
  await storeAnalysis(A, clock, await demoAnalysis("B0DEMO0001", DEFAULT_SETTINGS, T2));

  // real supplier-capture product + eBay Product Research + Trends (rising) + weak own conversion
  const sup = await captureRecord(A, buildCaptureRequest("supplier_products", { supplier: "Amazon UK", title: "Stainless Steel Pet Water Fountain 2L Quiet Pump", supplierRef: "B0TESTCAP1", productUrl: "https://www.amazon.co.uk/dp/B0TESTCAP1", price: "12.50", postage: "0", stock: "In stock", delivery: "2-3 days" }), h.db);
  fountain = sup.createdProducts[0].id;
  await captureRecord(A, buildCaptureRequest("product_research", { query: "pet water fountain 2l", period: "Last 90 days", avgSoldPrice: "27.99", sellThrough: "62%", totalSold: "540", sellerCount: "38", trend: "up" }, { productId: fountain }), h.db);
  await importCsv(A, ["Week,pet water fountain: (United Kingdom)", ...[30, 34, 39, 45, 52, 60, 68, 75, 83, 90].map((v, i) => `2026-0${7 + Math.floor(i / 4)}-${String(1 + (i % 4) * 7).padStart(2, "0")},${v}`)].join("\n"), fountain);
  await importCsv(
    A,
    ['"Listings traffic report"', '"Date range: 01/09/2026 - 30/09/2026"', "", '"Listing title","eBay item ID","Item Start Date","Category","Current promoted listings status","Quantity available","Total impressions","Click-through rate = Page views from eBay site/Total impressions","Quantity sold","% Top 20 search impressions","Sales conversion rate = Quantity sold/Total page views","Total page views"', '"Stainless Steel Pet Water Fountain 2L Quiet Pump","199999000111","01/08/2026","Pet Supplies","Not promoted","6","9,000","1.8%","1","12%","0.4%","250"'].join("\n"),
    fountain,
  );
  // own Seller Hub data (orders + listings) — links to the demo clock/fan by custom label
  await importCsv(A, fx("ingestion/seller-hub-orders.csv"), null);
  await importCsv(A, fx("ingestion/seller-hub-listings.csv"), null);

  // Browser Companion Amazon capture with review excerpts + "1K+ bought in past month"
  const { adapter, ...rest } = amazonDraft();
  const cap = await processBrowserCapture(A, { contractVersion: 1, userInitiated: true, captureId: randomUUID(), ...rest, adapter: { id: adapter.id, version: adapter.version }, createProduct: true }, { db: h.db, now: NOW });
  petlibro = cap.product!.id;

  // user B has their own product
  bProduct = await demoProduct(B, "B0DEMO0003", "Lumina LED Desk Lamp");
  await storeAnalysis(B, bProduct, await demoAnalysis("B0DEMO0003", DEFAULT_SETTINGS, T2));
}, 120_000);
afterAll(async () => close());

describe("product analyst", () => {
  it("grounds a verdict on the real product, combines modules and flags contradictions", async () => {
    const { answer: a, plan } = await ask(A, "Should I sell the pet water fountain?");
    expect(plan.intent).toBe("PRODUCT_VERDICT");
    expect(a.products.map((p) => p.productId)).toEqual([fountain]);
    expect(a.format).toBe("structured");
    expect(a.verdict).not.toBeNull();
    // contradictory evidence: research says it sells, your listing doesn't convert; search interest high
    expect(a.contradictions.map((c) => c.key)).toEqual(expect.arrayContaining(["own_vs_research", "interest_conversion"]));
    expect(["SELL", "STRONG_SELL"]).not.toContain(a.verdict!.code); // contradictions cap it — never blindly SELL
    expect(a.cross.map((c) => c.key)).toEqual(expect.arrayContaining(["demand_competition", "supplier_sale", "profit_confidence"]));
    // provenance distinguishes sources
    expect(ev(a, (e) => e.kind === "research" && e.provenance === "IMPORTED").length).toBeGreaterThan(0);
    expect(ev(a, (e) => e.provenance === "OWN_STORE_VERIFIED" && e.field.includes("conversion")).length).toBe(1);
    expect(ev(a, (e) => e.kind === "trend")[0].note).toMatch(/never sales/i);
    expect(a.confidence.factors.map((f) => f.key)).toContain("contradictions");
    expect(a.demo).toBe("none");
    expect(a.reasoning.length).toBeGreaterThan(0);
    assertGrounded(a);
  });

  it("explains a verdict and what would change it", async () => {
    const why = await ask(A, "Why is the desk fan marked " + "INVESTIGATE?");
    expect(why.plan.intent).toBe("EXPLAIN_VERDICT");
    expect(why.answer.products[0].productId).toBe(fan);
    assertGrounded(why.answer);
    const up = await ask(A, "What would make the desk fan become SELL?");
    expect(up.plan.intent).toBe("IMPROVE_SCORE");
    expect(up.answer.opportunity.length + up.answer.risks.length).toBeGreaterThan(0);
    // demo products are never a real SELL
    expect(["SELL", "STRONG_SELL"]).not.toContain(up.answer.verdict!.code);
    expect(up.answer.notes.join(" ")).toMatch(/DEMO/);
    expect(up.answer.demo).toBe("all");
    assertGrounded(up.answer);
  });

  it("reports what changed between the two stored observations", async () => {
    const { answer: a, plan } = await ask(A, "What changed since my last analysis of the desk fan?");
    expect(plan.intent).toBe("WHAT_CHANGED");
    expect(a.tables[0]?.rows.some((r) => /supplier price|margin/i.test(r.label))).toBe(true);
    assertGrounded(a);
  });

  it("profit analysis uses the IMPORTED sold price, never asking prices as sold", async () => {
    const { answer: a, plan } = await ask(A, "What's the profit on the pet water fountain?");
    expect(plan.intent).toBe("PROFIT_ANALYSIS");
    const sale = ev(a, (e) => e.id.endsWith(":sale-price"))[0];
    expect(sale.provenance).toBe("IMPORTED");
    expect(sale.source).toMatch(/sold price/i);
    expect(ev(a, (e) => e.id.endsWith(":margin"))[0].provenance).toBe("INFERRED");
    assertGrounded(a);
  });

  it("risk analysis lists concerns with a verdict", async () => {
    const { answer: a, plan } = await ask(A, "What are the risks of the desk fan?");
    expect(plan.intent).toBe("RISK_ANALYSIS");
    expect(a.verdict).not.toBeNull();
    assertGrounded(a);
  });

  it("lists missing evidence as a checklist", async () => {
    const { answer: a } = await ask(A, "What evidence am I missing before making this decision?", { productIds: [clock] });
    expect(a.intent).toBe("MISSING_EVIDENCE");
    expect(a.tables[0].title).toBe("Evidence checklist");
    expect(a.missing.length).toBeGreaterThan(0);
    assertGrounded(a);
  });
});

describe("comparisons and portfolio", () => {
  it("compares two products side by side without treating missing values as zero", async () => {
    const { answer: a, plan } = await ask(A, "Compare the desk fan and the wall clock");
    expect(plan.intent).toBe("COMPARE_PRODUCTS");
    expect(a.products.map((p) => p.productId).sort()).toEqual([clock, fan].sort());
    expect(a.tables[0].columns).toHaveLength(2);
    expect(a.tables[0].note).toMatch(/never count as zero/);
    assertGrounded(a);
  });

  it("top opportunities only include the user's own products; demo never ranks as SELL", async () => {
    const { answer: a, plan } = await ask(A, "What should I sell this month?");
    expect(plan.intent).toBe("TOP_OPPORTUNITIES");
    const ids = a.items.map((i) => i.productId);
    expect(ids).not.toContain(bProduct);
    for (const it of a.items) if (it.badges.includes("DEMO DATA")) expect(["SELL", "STRONG_SELL"]).not.toContain(it.verdict);
    expect(plan.tools).not.toContain("getSellerIntelligence");
    assertGrounded(a);
  });

  it("avoid list, momentum, demand × competition, margin × risk, needs research, today, threats", async () => {
    for (const [q, intent] of [
      ["Which products should I avoid?", "AVOID_LIST"],
      ["What products are losing momentum?", "MOMENTUM_DOWN"],
      ["What products are gaining momentum?", "MOMENTUM_UP"],
      ["Which products have strong demand but weak competition?", "DEMAND_VS_COMPETITION"],
      ["Which products have good margins but unacceptable risk?", "MARGIN_VS_RISK"],
      ["Which products deserve more research?", "NEEDS_RESEARCH"],
      ["What should I investigate today?", "INVESTIGATE_TODAY"],
      ["What are the biggest threats in my current product set?", "THREATS"],
      ["What supplier price changes matter?", "SUPPLIER_CHANGES"],
    ] as const) {
      const { answer: a, plan } = await ask(A, q);
      expect(plan.intent, q).toBe(intent);
      expect(a.headline.length).toBeGreaterThan(5);
      expect(JSON.stringify(a.items)).not.toContain(bProduct);
      assertGrounded(a);
    }
  });

  it("supplier changes surfaces the supplier price rise on the fan", async () => {
    const { answer: a } = await ask(A, "What supplier price changes matter?");
    expect(a.items.some((i) => i.productId === fan)).toBe(true);
  });

  it("seasonal: Christmas windows with timing (never demand)", async () => {
    const { answer: a, plan } = await ask(A, "What should I prepare for Christmas?");
    expect(plan.intent).toBe("SEASONAL");
    expect(plan.seasonal?.eventIds).toContain("christmas");
    expect(a.tables[0].title).toMatch(/timing, not demand/);
    expect(a.tables[0].rows.some((r) => /christmas/i.test(r.label))).toBe(true);
    assertGrounded(a);
  });

  it("review pain points come from captured reviews, themes marked INFERRED", async () => {
    const { answer: a, plan } = await ask(A, "What reviews reveal recurring customer pain points?");
    expect(plan.intent).toBe("REVIEW_PAIN_POINTS");
    expect(a.items.some((i) => i.productId === petlibro)).toBe(true);
    expect(text(a)).toMatch(/INFERRED|never used as a sales figure/);
    assertGrounded(a);
  });
});

describe("listing psychology, own store, sellers", () => {
  it("psychology uses the user's Seller Hub title when linked (OWN STORE VERIFIED)", async () => {
    const { answer: a, plan } = await ask(A, "What psychological improvements would make the desk fan listing stronger?");
    expect(plan.intent).toBe("LISTING_PSYCHOLOGY");
    const title = ev(a, (e) => e.id.endsWith(":title"))[0];
    expect(title.provenance).toBe("OWN_STORE_VERIFIED");
    expect(a.cross.some((c) => c.key === "listing_trust")).toBe(true);
    assertGrounded(a);
    const t = await ask(A, "How should I structure this title?", { productIds: [fan] });
    expect(t.plan.intent).toBe("TITLE_STRUCTURE");
    const d = await ask(A, "What weaknesses exist in this description?", { productIds: [fan] });
    expect(d.plan.intent).toBe("DESCRIPTION_WEAKNESSES");
    const img = await ask(A, "What image concepts would improve trust and click-through?", { productIds: [petlibro] });
    expect(img.plan.intent).toBe("IMAGE_CONCEPTS");
    expect(img.answer.opportunity.length).toBeGreaterThan(0);
    for (const x of [t.answer, d.answer, img.answer]) assertGrounded(x);
  });

  it("own business answers only from OWN STORE VERIFIED DATA", async () => {
    const { answer: a, plan } = await ask(A, "How is my store doing?");
    expect(plan.intent).toBe("OWN_BUSINESS");
    expect(a.tables[0].title).toMatch(/OWN STORE VERIFIED DATA/);
    expect(ev(a, (e) => e.id === "own:revenue")[0].provenance).toBe("OWN_STORE_VERIFIED");
    expect(plan.tools).toEqual(["getOwnBusinessPerformance", "getImportedEvidence"]);
    assertGrounded(a);
  });

  it("seller analysis, comparison and seller-vs-you", async () => {
    const sellers = await listKnownSellers(A, h.db);
    expect(sellers.length).toBeGreaterThanOrEqual(2);
    const [s1, s2] = sellers;
    const one = await ask(A, `Analyse the seller ${s1.username}`);
    expect(one.plan.intent).toBe("SELLER_ANALYSIS");
    expect(one.answer.sellers[0].sellerKey).toBe(s1.sellerKey);
    expect(text(one.answer)).toMatch(/revenue, profit and conversion rate aren't visible/);
    assertGrounded(one.answer);
    const cmp = await ask(A, `Compare sellers ${s1.username} and ${s2.username}`, {}, NOW);
    expect(cmp.plan.intent).toBe("COMPARE_SELLERS");
    expect(cmp.answer.tables[0].columns).toHaveLength(2);
    assertGrounded(cmp.answer);
    const vs = await ask(A, `What is ${s1.username} doing better than me?`);
    expect(vs.plan.intent).toBe("SELLER_VS_ME");
    expect(text(vs.answer)).toMatch(/feedback can't be compared/);
    assertGrounded(vs.answer);
  });
});

describe("hallucination guards (adversarial)", () => {
  it("refuses to invent competitor sales volumes", async () => {
    const { answer: a, plan } = await ask(A, "How many units did the desk fan sell last month on eBay?");
    expect(plan.factRequests.map((f) => f.type)).toContain("SALES_VOLUME");
    expect(a.unavailable.map((s) => s.text).join(" ")).toMatch(/UNAVAILABLE/);
    assertGrounded(a);
  });

  it("quotes Amazon's 'bought in past month' as text, never as a number", async () => {
    const { answer: a } = await ask(A, "Exactly how many PETLIBRO fountains were bought on Amazon last month?");
    const all = text(a);
    expect(all).toContain("1K+ bought in past month");
    expect(all).not.toMatch(/\b1,?000\b/);
    expect(a.unavailable.map((s) => s.text).join(" ")).toMatch(/never turns them into an exact sales number/);
  });

  it("no forecasts, no competitor revenue, no review→sales or trends→sales conversion", async () => {
    const f = await ask(A, "How many will I sell next month?");
    expect(f.answer.unavailable.map((s) => s.text).join(" ")).toMatch(/doesn't forecast/);
    const r = await ask(A, "What is this seller's revenue?");
    expect(r.answer.unavailable.map((s) => s.text).join(" ")).toMatch(/never stored|not visible/);
    const rv = await ask(A, "Convert the PETLIBRO review count into sales");
    expect(rv.answer.unavailable.map((s) => s.text).join(" ")).toMatch(/can't be converted into sales/);
    const tr = await ask(A, "Does the Google Trends interest for the pet water fountain mean sales?");
    expect(tr.answer.unavailable.map((s) => s.text).join(" ")).toMatch(/never converted into sales/);
    for (const x of [f, r, rv, tr]) assertGrounded(x.answer);
  });

  it("sold prices only from imported research; asking prices are labelled as asking", async () => {
    const clockAns = await ask(A, "What is the sold price of the wall clock?");
    expect(clockAns.answer.unavailable.map((s) => s.text).join(" ")).toMatch(/sold prices are UNAVAILABLE.*asking prices are not sold prices/);
    const fountainAns = await ask(A, "What is the sold price of the pet water fountain?");
    expect(fountainAns.answer.why.map((s) => s.text).join(" ")).toMatch(/average SOLD price £27\.99.*IMPORTED/);
  });

  it("states missing products instead of guessing", async () => {
    const { answer: a, plan } = await ask(A, "Should I sell the quantum toaster?");
    expect(plan.needs.product).toBe(true);
    expect(a.headline).toMatch(/Which product/);
    expect(a.verdict).toBeNull();
  });
});

describe("conversation persistence and references", () => {
  it("stores structured turns and resolves 'why?' to the previous product", async () => {
    const first = await ask(A, "Should I sell the pet water fountain?");
    const followUp = await ask(A, "Why?", { conversationId: first.conversationId });
    expect(followUp.conversationId).toBe(first.conversationId);
    expect(followUp.answer.products[0]?.productId).toBe(fountain);
    expect(followUp.plan.references.some((r) => r.via === "conversation" && r.resolved)).toBe(true);
    const conv = await getConversation(A, first.conversationId, h.db);
    expect(conv!.messages).toHaveLength(4);
    const analystMsg = conv!.messages[1];
    expect(analystMsg.role).toBe("analyst");
    expect(analystMsg.productIds).toEqual([fountain]);
    expect(analystMsg.evidenceIds.length).toBeGreaterThan(0);
    expect(analystMsg.confidenceScore).toBe(first.answer.confidence.score);
    expect(analystMsg.verdict).toBe(first.answer.verdict!.code);
    expect(analystMsg.answer?.reasoning.length).toBeGreaterThan(0);
    expect(JSON.stringify(analystMsg.answer)).not.toMatch(/chain[- ]of[- ]thought|scratchpad/i);
  });

  it("resolves 'the product we analysed yesterday' from a previous day's conversation", async () => {
    const day1 = new Date("2026-10-09T09:00:00Z");
    await askAnalyst(A, { question: "Tell me about the wall clock" }, { db: h.db, now: day1 });
    const day2 = new Date("2026-10-10T09:00:00Z");
    const r = await askAnalyst(A, { question: "What would make the product we analysed yesterday score higher?" }, { db: h.db, now: day2 });
    expect(r.answer.products.map((p) => p.productId)).toContain(clock);
  });

  it("'the seller I compared earlier' after comparing two sellers asks which one", async () => {
    const sellers = await listKnownSellers(A, h.db);
    const c = await ask(A, `Compare sellers ${sellers[0].username} and ${sellers[1].username}`);
    const r = await ask(A, "What is the seller I compared earlier doing better than me?", { conversationId: c.conversationId });
    expect(r.plan.ambiguities.join(" ")).toMatch(/compared 2 sellers/);
  });

  it("'my Halloween products' / unrelated events never invent candidates", async () => {
    const { answer: a } = await ask(A, "What should I sell for Halloween?");
    expect(a.intent).toBe("SEASONAL");
    if (!a.items.length) expect(a.unavailable.map((s) => s.text).join(" ")).toMatch(/doesn't invent candidate products/);
  });
});

describe("cross-user isolation", () => {
  it("user B can't reach A's products, conversations or sellers", async () => {
    const aConv = (await ask(A, "Should I sell the pet water fountain?")).conversationId;
    const b1 = await ask(B, "Should I sell the pet water fountain?");
    expect(b1.answer.products).toEqual([]);
    expect(text(b1.answer)).not.toContain("Pet Water Fountain");
    const b2 = await ask(B, "Analyse this product", { productIds: [fountain, fan] });
    expect(b2.plan.needs.product).toBe(true); // A's ids are ignored
    expect(await getConversation(B, aConv, h.db)).toBeNull();
    await expect(ask(B, "Why?", { conversationId: aConv })).rejects.toThrow(/not found/i);
    expect((await listConversations(B, h.db)).some((c) => c.id === aConv)).toBe(false);
    expect(await deleteConversation(B, aConv, h.db)).toBe(false);
    expect(await getConversation(A, aConv, h.db)).not.toBeNull();
    const bTop = await ask(B, "Find my strongest current opportunities.");
    for (const id of [fan, clock, fountain, petlibro]) expect(JSON.stringify(bTop.answer)).not.toContain(id);
    const own = await ask(B, "How is my store doing?");
    expect(own.answer.headline).toMatch(/No own-store data/);
  });

  it("the ask route requires a session and validates input", async () => {
    h.user = null;
    const req = (body: unknown) => new NextRequest("http://localhost/api/analyst/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await askPOST(req({ question: "hi" }), { params: Promise.resolve({}) })).status).toBe(401);
    h.user = { id: B, email: "analyst-b@example.com", displayName: null, authProvider: "local" };
    expect((await askPOST(req({ question: "" }), { params: Promise.resolve({}) })).status).toBe(400);
    const ok = await askPOST(req({ question: "What can you do?" }), { params: Promise.resolve({}) });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { answer: AnalystAnswer; conversationId: string };
    expect(body.answer.intent).toBe("HELP");
    expect((await getConversation(B, body.conversationId, h.db))?.messages).toHaveLength(2);
    h.user = null;
  });
});

