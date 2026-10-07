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
import type { AnalystLanguageProvider } from "@/lib/analyst/provider";
import type { MultiAgentRunResult } from "@/lib/agents/types";
import { defineRegistry } from "@/lib/agents/registry";
import { SPECIALIST_DEFINITIONS } from "@/lib/agents/specialists";
import { EVIDENCE_AUDITOR } from "@/lib/agents/auditor";
import { createTestDb } from "../helpers/test-db";
import { demoAnalysis } from "../helpers/analysis-fixture";

/**
 * Multi-agent intelligence end to end on an in-memory Postgres: objective → routing → one
 * read-only data load through the Phase 6 tools → agents → Evidence Auditor → ARBITRA CORE
 * verdict → stored run. Covers product, portfolio, seller, store, listing and adversarial
 * objectives, failure handling, the optional provider gate, conversation references and
 * cross-user isolation (engine, services and routes).
 */

const h = vi.hoisted(() => ({ db: null as unknown as Db, user: null as null | { id: string; email: string; displayName: null; authProvider: "local" } }));
vi.mock("@/lib/db/client", async (importOriginal) => ({ ...(await importOriginal<object>()), getDb: async () => h.db }));
vi.mock("@/lib/auth/session", async (importOriginal) => ({ ...(await importOriginal<object>()), getCurrentUser: async () => h.user }));

const { runMultiAgent } = await import("@/lib/services/agents/engine");
const { getRun, listRuns, deleteRun } = await import("@/lib/services/agents/run-service");
const { askAnalyst } = await import("@/lib/services/analyst/engine");
const { captureRecord, appendImportRecords, beginImport, finishImport } = await import("@/lib/services/ingestion/import-service");
const { processBrowserCapture } = await import("@/lib/services/companion/capture-service");
const { recordProductObservation } = await import("@/lib/services/intelligence/observation-service");
const { upsertListings } = await import("@/lib/services/listing-repository");
const { listKnownSellers } = await import("@/lib/services/intelligence/intelligence-service");
const { rerun } = await import("@/lib/services/analysis-service");
const runsRoute = await import("@/app/api/agents/runs/route");
const runRoute = await import("@/app/api/agents/runs/[id]/route");
const streamRoute = await import("@/app/api/agents/runs/stream/route");
const catalogueRoute = await import("@/app/api/agents/route");

let close: () => Promise<void>;
let A: string;
let B: string;
let fan: string;
let fountain: string;
let petlibro: string;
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
}

const fx = (name: string) => readFileSync(join(process.cwd(), "tests/fixtures", name), "utf8");
function amazonDraft(): CaptureDraft {
  const r = extractCapture(parseHTML(fx("companion/amazon-product.html")).document as unknown as Document, "https://www.amazon.co.uk/PETLIBRO-Fountain/dp/B0PETLIB01", { now: NOW, includeReviewExcerpts: true });
  if (!r.ok) throw new Error(r.reason);
  return r.draft;
}

const run = (uid: string, objective: string, extra: Record<string, unknown> = {}, opts: Parameters<typeof runMultiAgent>[2] = {}) => runMultiAgent(uid, { objective, ...extra }, { db: h.db, now: NOW, ...opts });

/** Structural + grounding invariants every run must satisfy. */
function assertRunInvariants(r: MultiAgentRunResult) {
  const ids = new Set(r.evidence.map((e) => e.id));
  const selected = new Set(r.selected.map((s) => s.role));
  const skipped = new Set(r.skipped.map((s) => s.role));
  for (const role of selected) expect(skipped.has(role), `${role} both selected and skipped`).toBe(false);
  // only invoked agents have results — and every selected agent has exactly one
  expect(r.results.map((x) => x.role).sort()).toEqual([...selected].sort());
  for (const s of r.skipped) expect(s.reason.length).toBeGreaterThan(10);
  for (const x of r.results) {
    for (const k of ["role", "label", "task", "status", "verdict", "stance", "headline", "subjects", "findings", "claims", "risks", "missing", "assumptions", "contradictions", "nextAction", "evidenceIds", "provenance", "confidence", "toolsUsed", "capabilitiesUsed", "startedAt", "finishedAt", "durationMs", "error"]) expect(x, `${x.role}.${k}`).toHaveProperty(k);
    if (x.status === "completed") for (const s of [...x.findings, ...x.risks, ...x.missing]) for (const id of s.evidenceIds) expect(ids.has(id), `${x.role} cites missing ${id}`).toBe(true);
    for (const c of x.capabilitiesUsed) expect(["analyse", "compare", "calculate", "read_evidence", "read_own_store", "recommend", "draft"]).toContain(c);
  }
  for (const s of [...r.core.reasons, ...r.core.nextActions, ...r.core.unavailable]) for (const id of s.evidenceIds) expect(ids.has(id), `core cites missing ${id}`).toBe(true);
  for (const e of r.evidence) if (e.value === null) expect(e.provenance).toBe("UNAVAILABLE");
  expect(JSON.stringify(r)).not.toMatch(/\bNaN\b|undefined|\[object Object\]|Infinity/);
  expect(JSON.stringify(r)).not.toMatch(/chain.of.thought|scratchpad|<thinking>/i);
}

beforeAll(async () => {
  const t = await createTestDb();
  h.db = t.db;
  close = t.close;
  const [ua] = await h.db.insert(schema.users).values({ email: "agents-a@example.com", authProvider: "local" }).returning();
  const [ub] = await h.db.insert(schema.users).values({ email: "agents-b@example.com", authProvider: "local" }).returning();
  A = ua.id;
  B = ub.id;

  fan = await demoProduct(A, "B0DEMO0002", "Breezo Portable Desk Fan");
  const r1 = await demoAnalysis("B0DEMO0002", DEFAULT_SETTINGS, T1);
  await storeAnalysis(A, fan, r1);
  await storeAnalysis(A, fan, { ...rerun(r1, DEFAULT_SETTINGS, { supplierPrice: (r1.profit.supplierPrice.value ?? 8) + 3 }, []), calculatedAt: T2.toISOString() });
  const clock = await demoProduct(A, "B0DEMO0001", "Clockora Atomic Wall Clock 12.5 Inch Black");
  await storeAnalysis(A, clock, await demoAnalysis("B0DEMO0001", DEFAULT_SETTINGS, T2));

  const sup = await captureRecord(A, buildCaptureRequest("supplier_products", { supplier: "Amazon UK", title: "Stainless Steel Pet Water Fountain 2L Quiet Pump", supplierRef: "B0TESTCAP1", productUrl: "https://www.amazon.co.uk/dp/B0TESTCAP1", price: "12.50", postage: "0", stock: "In stock", delivery: "2-3 days" }), h.db);
  fountain = sup.createdProducts[0].id;
  await captureRecord(A, buildCaptureRequest("product_research", { query: "pet water fountain 2l", period: "Last 90 days", avgSoldPrice: "27.99", sellThrough: "62%", totalSold: "540", sellerCount: "38", trend: "up" }, { productId: fountain }), h.db);
  await importCsv(A, ["Week,pet water fountain: (United Kingdom)", ...[30, 34, 39, 45, 52, 60, 68, 75, 83, 90].map((v, i) => `2026-0${7 + Math.floor(i / 4)}-${String(1 + (i % 4) * 7).padStart(2, "0")},${v}`)].join("\n"), fountain);
  await importCsv(
    A,
    ['"Listings traffic report"', '"Date range: 01/09/2026 - 30/09/2026"', "", '"Listing title","eBay item ID","Item Start Date","Category","Current promoted listings status","Quantity available","Total impressions","Click-through rate = Page views from eBay site/Total impressions","Quantity sold","% Top 20 search impressions","Sales conversion rate = Quantity sold/Total page views","Total page views"', '"Stainless Steel Pet Water Fountain 2L Quiet Pump","199999000111","01/08/2026","Pet Supplies","Not promoted","6","9,000","1.8%","1","12%","0.4%","250"'].join("\n"),
    fountain,
  );
  await importCsv(A, fx("ingestion/seller-hub-orders.csv"), null);
  await importCsv(A, fx("ingestion/seller-hub-listings.csv"), null);
  const { adapter, ...rest } = amazonDraft();
  const cap = await processBrowserCapture(A, { contractVersion: 1, userInitiated: true, captureId: randomUUID(), ...rest, adapter: { id: adapter.id, version: adapter.version }, createProduct: true }, { db: h.db, now: NOW });
  petlibro = cap.product!.id;

  bProduct = await demoProduct(B, "B0DEMO0003", "Lumina LED Desk Lamp");
  await storeAnalysis(B, bProduct, await demoAnalysis("B0DEMO0003", DEFAULT_SETTINGS, T2));
}, 120_000);
afterAll(async () => close());

describe("product objectives", () => {
  it("routes a sourcing decision to the core specialists, audits it and never blindly says SELL", async () => {
    const { runId, result: r } = await run(A, "Should I sell the pet water fountain?");
    assertRunInvariants(r);
    expect(r.intent).toBe("PRODUCT_VERDICT");
    const roles = r.selected.map((s) => s.role);
    expect(roles).toEqual(expect.arrayContaining(["PRODUCT_HUNTER", "MARKET_ANALYST", "PROFIT_ANALYST", "RISK_ANALYST", "EVIDENCE_AUDITOR"]));
    // own listing data is linked to this product → the Own Business Analyst is added; no reviews → Review skipped
    expect(roles).toContain("OWN_BUSINESS_ANALYST");
    expect(r.skipped.find((s) => s.role === "REVIEW_ANALYST")?.reason).toMatch(/no captured reviews/i);
    expect(r.skipped.find((s) => s.role === "LISTING_ANALYST")?.reason).toMatch(/sourcing decision/i);
    expect(r.skipped.find((s) => s.role === "SELLER_ANALYST")).toBeTruthy();
    // the auditor ran after the specialists and saw the contradictions
    expect(r.selected.find((s) => s.role === "EVIDENCE_AUDITOR")?.wave).toBe(3);
    expect(r.audit).not.toBeNull();
    expect(r.audit!.issues.map((i) => i.code)).toContain("CONTRADICTORY_OBSERVATIONS");
    expect(["SELL", "STRONG_SELL"]).not.toContain(r.core.verdict);
    expect(r.core.baseline).not.toBeNull();
    expect(r.core.subject?.id).toBe(fountain);
    // the Profit Analyst uses the IMPORTED sold price and says so
    const profit = r.results.find((x) => x.role === "PROFIT_ANALYST")!;
    expect(profit.claims.some((c) => c.kind === "sold_price")).toBe(true);
    expect(r.audit!.issues.some((i) => i.code === "ASKING_PRICE_AS_SOLD")).toBe(false);
    // tools used are only those declared
    for (const x of r.results) expect(x.toolsUsed.length).toBeGreaterThan(0);
    // persisted with one row per invoked agent
    const stored = await getRun(A, runId!, h.db);
    expect(stored!.agents.map((a) => a.role).sort()).toEqual(roles.sort());
    expect(stored!.run.verdict).toBe(r.core.verdict);
    expect(stored!.result.core.headline).toBe(r.core.headline);
    expect(stored!.agents.every((a) => a.result.role === a.role)).toBe(true);
  });

  it("keeps a page indicator as exact text and treats reviews as satisfaction, never sales", async () => {
    const { result: r } = await run(A, "Should I sell the PETLIBRO fountain?");
    assertRunInvariants(r);
    expect(r.selected.map((s) => s.role)).toContain("REVIEW_ANALYST");
    expect(r.core.subject?.id).toBe(petlibro);
    const hunter = r.results.find((x) => x.role === "PRODUCT_HUNTER")!;
    const indicator = hunter.claims.find((c) => c.kind === "indicator");
    if (indicator) expect(typeof indicator.value).toBe("string");
    expect(hunter.claims.some((c) => c.kind === "sales_volume" && c.evidenceIds.some((id) => id.includes("indicator") || id.includes("review")))).toBe(false);
    for (const code of ["INDICATOR_EXAGGERATED", "REVIEWS_AS_SALES", "TRENDS_AS_SALES", "ASKING_PRICE_AS_SOLD"]) expect(r.audit!.issues.some((i) => i.code === code), code).toBe(false);
    const review = r.results.find((x) => x.role === "REVIEW_ANALYST")!;
    expect(review.assumptions.join(" ")).toMatch(/never how many were sold/i);
    expect(["SELL", "STRONG_SELL"]).not.toContain(r.core.verdict);
  });

  it("demo data is flagged by the auditor, capped and low confidence", async () => {
    const { result: r } = await run(A, "Should I sell the desk fan?");
    assertRunInvariants(r);
    expect(r.audit!.issues.map((i) => i.code)).toContain("DEMO_DATA");
    expect(["SELL", "STRONG_SELL"]).not.toContain(r.core.verdict);
    expect(r.core.confidence.score).toBeLessThanOrEqual(35);
    expect(r.notes.join(" ")).toMatch(/DEMO/);
  });

  it("asks which product instead of guessing — and runs no agent", async () => {
    const { result: r } = await run(A, "Should I sell it?");
    expect(r.selected).toEqual([]);
    expect(r.results).toEqual([]);
    expect(r.core.verdict).toBeNull();
    expect(r.core.headline).toMatch(/which product/i);
    expect(r.skipped.length).toBe(12);
  });
});

describe("portfolio, seller, store and listing objectives", () => {
  it("portfolio: the lead shortlists first, the others vet only the shortlist", async () => {
    const { result: r } = await run(A, "What should I investigate today?");
    assertRunInvariants(r);
    const lead = r.selected.find((s) => s.wave === 1);
    expect(lead?.role).toBe("PRODUCT_HUNTER");
    const hunter = r.results.find((x) => x.role === "PRODUCT_HUNTER")!;
    const wave2 = r.selected.filter((s) => s.wave === 2).map((s) => s.role);
    if (hunter.shortlist.length) {
      expect(wave2.length).toBeGreaterThan(0);
      for (const role of wave2) {
        const res = r.results.find((x) => x.role === role)!;
        for (const s of res.subjects) expect(hunter.shortlist).toContain(s.id);
      }
      expect(r.core.ranking.length).toBe(hunter.shortlist.length);
    } else expect(r.skipped.some((s) => /shortlisted no products/.test(s.reason))).toBe(true);
  });

  it("seller objective uses only the Seller Analyst (+ auditor) and never estimates competitor revenue", async () => {
    const sellers = await listKnownSellers(A, h.db);
    expect(sellers.length).toBeGreaterThan(0);
    const { result: r } = await run(A, `Analyse seller ${sellers[0].username}`);
    assertRunInvariants(r);
    expect(r.selected.map((s) => s.role).sort()).toEqual(["EVIDENCE_AUDITOR", "SELLER_ANALYST"]);
    expect(r.skipped.find((s) => s.role === "PRODUCT_HUNTER")?.reason).toMatch(/competing seller/i);
    const seller = r.results.find((x) => x.role === "SELLER_ANALYST")!;
    expect(seller.subjects[0]?.kind).toBe("seller");
    expect(JSON.stringify(seller.missing)).toMatch(/revenue/i);
    expect(r.core.verdict).toBeNull();
    expect(r.audit!.issues.some((i) => i.code === "COMPETITOR_REVENUE_UNAVAILABLE")).toBe(false);
  });

  it("store objective: own-store sales volume passes the auditor because it is OWN STORE VERIFIED", async () => {
    const { result: r } = await run(A, "How is my store doing?");
    assertRunInvariants(r);
    expect(r.selected.map((s) => s.role).sort()).toEqual(["EVIDENCE_AUDITOR", "OWN_BUSINESS_ANALYST"]);
    const own = r.results.find((x) => x.role === "OWN_BUSINESS_ANALYST")!;
    expect(own.claims.some((c) => c.kind === "sales_volume" && c.evidenceIds.includes("own:units"))).toBe(true);
    expect(r.audit!.issues.filter((i) => i.severity === "block")).toEqual([]);
    expect(r.evidence.find((e) => e.id === "own:units")?.provenance).toBe("OWN_STORE_VERIFIED");
  });

  it("listing objective: listing agents only, auditor skipped (no buying verdict), drafts never published", async () => {
    const { result: r } = await run(A, "How should I structure the title for the desk fan?");
    assertRunInvariants(r);
    expect(r.selected.map((s) => s.role)).toContain("LISTING_ANALYST");
    expect(r.selected.map((s) => s.role)).not.toContain("PRODUCT_HUNTER");
    expect(r.skipped.find((s) => s.role === "EVIDENCE_AUDITOR")?.reason).toMatch(/no buying verdict/i);
    const l = r.results.find((x) => x.role === "LISTING_ANALYST")!;
    expect(l.capabilitiesUsed).toContain("draft");
    expect(l.assumptions.join(" ")).toMatch(/nothing is published/i);
  });
});

describe("hallucination guards", () => {
  it("competitor sales and forecasts are stated as unavailable, never invented", async () => {
    const { result: r } = await run(A, "How many units did competitors sell of the pet water fountain last month, and how many will I sell?");
    assertRunInvariants(r);
    expect(r.core.unavailable.length).toBeGreaterThan(0);
    expect(JSON.stringify(r.core.unavailable)).toMatch(/unavailable|doesn't forecast|not/i);
    const allText = JSON.stringify([r.core.headline, r.core.reasons, r.results.map((x) => x.findings)]);
    expect(allText).not.toMatch(/will sell \d|competitors sold \d/i);
  });
});

describe("failures, permissions and providers", () => {
  it("a failing critical agent is recorded as failed and ARBITRA CORE stays cautious", async () => {
    const broken = defineRegistry([...Object.values(SPECIALIST_DEFINITIONS).map((d) => (d.role === "RISK_ANALYST" ? { ...d, run: () => { throw new Error("risk engine unavailable"); } } : d)), EVIDENCE_AUDITOR]);
    const { runId, result: r } = await run(A, "Should I sell the pet water fountain?", {}, { registry: broken });
    expect(r.status).toBe("partial");
    const risk = r.results.find((x) => x.role === "RISK_ANALYST")!;
    expect(risk.status).toBe("failed");
    expect(risk.error).toMatch(/risk engine unavailable/);
    expect(risk.findings).toEqual([]);
    expect(["SELL", "STRONG_SELL", "WATCH"]).not.toContain(r.core.verdict);
    expect(r.core.policy.map((p) => p.rule)).toContain("Critical agent failed");
    expect(r.audit!.issues.map((i) => i.code)).toContain("AGENT_FAILED");
    const stored = await getRun(A, runId!, h.db);
    expect(stored!.run.status).toBe("partial");
    expect(stored!.agents.find((a) => a.role === "RISK_ANALYST")!.status).toBe("failed");
  });

  it("an agent that claims it acted is stopped at the permission boundary", async () => {
    const rogue = defineRegistry([...Object.values(SPECIALIST_DEFINITIONS).map((d) => (d.role === "PROFIT_ANALYST" ? { ...d, run: () => ({ verdict: "STRONG", stance: "positive" as const, headline: "I have ordered 50 units from the supplier for you", subjects: [], findings: [], claims: [], risks: [], missing: [], assumptions: [], contradictions: [], nextAction: null }) } : d)), EVIDENCE_AUDITOR]);
    const { result: r } = await run(A, "Should I sell the pet water fountain?", {}, { registry: rogue, persist: false });
    const p = r.results.find((x) => x.role === "PROFIT_ANALYST")!;
    expect(p.status).toBe("failed");
    expect(p.error).toMatch(/Permission denied/);
    expect(JSON.stringify(r.core)).not.toMatch(/ordered 50 units/);
  });

  it("works with no language model; an ungrounded narrative from a provider is rejected", async () => {
    const liar: AnalystLanguageProvider = { id: "fake-local", label: "Fake local model", local: true, isConfigured: () => true, narrate: async () => "Guaranteed winner: you will sell 9,999 units at £99.00 each." };
    const { result: r } = await run(A, "Should I sell the pet water fountain?", {}, { provider: liar, persist: false });
    expect(r.provider.narrative).toBeNull();
    expect(r.notes.join(" ")).toMatch(/narrative rejected/);
    const { result: det } = await run(A, "Should I sell the pet water fountain?", {}, { persist: false });
    expect(det.provider.id).toBe("deterministic");
    expect(det.core.verdict).toBe(r.core.verdict);
  });
});

describe("live event stream", () => {
  it("streams plan → evidence → agents → core → done as NDJSON and stores the run", async () => {
    const params = { params: Promise.resolve({}) } as never;
    const req = (body: unknown) => new NextRequest("http://localhost/api/agents/runs/stream", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    h.user = null;
    expect((await streamRoute.POST(req({ objective: "x" }), params)).status).toBe(401);
    h.user = { id: A, email: "agents-a@example.com", displayName: null, authProvider: "local" };
    expect((await streamRoute.POST(req({ objective: "" }), params)).status).toBe(400);
    const res = await streamRoute.POST(req({ objective: "Should I sell the pet water fountain?" }), params);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/ndjson/);
    const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l) as { type: string; runId?: string; tools?: unknown[]; result?: MultiAgentRunResult });
    const types = lines.map((l) => l.type);
    expect(types[0]).toBe("plan");
    expect(types[1]).toBe("evidence");
    expect(types).toContain("agent_start");
    expect(types.indexOf("core")).toBeLessThan(types.indexOf("done"));
    const done = lines[lines.length - 1];
    expect(done.type).toBe("done");
    expect(done.runId).toBeTruthy();
    expect(lines[1].tools!.length).toBeGreaterThan(0);
    expect(await getRun(A, done.runId!, h.db)).not.toBeNull();
    expect(done.result!.results.length).toBe(types.filter((t) => t === "agent_end").length);
    h.user = null;
  });
});

describe("persistence, conversation references and cross-user isolation", () => {
  it("links a run to the user's own analyst conversation and resolves 'it' from it", async () => {
    const conv = await askAnalyst(A, { question: "Should I sell the pet water fountain?" }, { db: h.db, now: NOW });
    const { runId, result: r } = await run(A, "Run the full multi-agent review on it", { conversationId: conv.conversationId });
    expect(r.plan.productIds).toContain(fountain);
    const stored = await getRun(A, runId!, h.db);
    expect(stored!.run.analystConversationId).toBe(conv.conversationId);
    // another user's conversation id behaves like a missing one
    await expect(run(B, "Run it", { conversationId: conv.conversationId })).rejects.toThrow(/not found/i);
  });

  it("user B can't reach A's products, runs or results", async () => {
    const { runId: aRun } = await run(A, "Should I sell the pet water fountain?");
    const b1 = await run(B, "Should I sell the pet water fountain?");
    expect(JSON.stringify(b1.result)).not.toContain("Pet Water Fountain");
    const b2 = await run(B, "Analyse this product", { productIds: [fountain, fan] });
    expect(b2.result.results).toEqual([]);
    expect(b2.result.plan.needs.product).toBe(true);
    expect(await getRun(B, aRun!, h.db)).toBeNull();
    expect((await listRuns(B, h.db)).some((x) => x.id === aRun)).toBe(false);
    expect(await deleteRun(B, aRun!, h.db)).toBe(false);
    expect(await getRun(A, aRun!, h.db)).not.toBeNull();
    // every stored agent row carries its owner
    const rows = await h.db.select({ userId: schema.agentResults.userId, runId: schema.agentResults.runId }).from(schema.agentResults);
    const runOwners = new Map((await h.db.select({ id: schema.agentRuns.id, userId: schema.agentRuns.userId }).from(schema.agentRuns)).map((x) => [x.id, x.userId]));
    for (const row of rows) expect(row.userId).toBe(runOwners.get(row.runId));
    // B's own product works for B
    const own = await run(B, "Should I sell the LED desk lamp?");
    expect(own.result.core.subject?.id).toBe(bProduct);
  });

  it("routes: auth required, validation, per-user access, delete", async () => {
    const params = (id = "") => ({ params: Promise.resolve(id ? { id } : {}) }) as never;
    const post = (body: unknown) => new NextRequest("http://localhost/api/agents/runs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    h.user = null;
    expect((await runsRoute.POST(post({ objective: "hi" }), params())).status).toBe(401);
    h.user = { id: A, email: "agents-a@example.com", displayName: null, authProvider: "local" };
    expect((await runsRoute.POST(post({ objective: "" }), params())).status).toBe(400);
    const ok = await runsRoute.POST(post({ objective: "Should I sell the pet water fountain?" }), params());
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { data?: { runId: string }; runId?: string };
    const runId = body.data?.runId ?? body.runId!;
    const cat = await catalogueRoute.GET(new NextRequest("http://localhost/api/agents"), params());
    const catJson = JSON.stringify(await cat.json());
    expect(catJson).toContain("EVIDENCE_AUDITOR");
    expect(catJson).toContain("purchase");
    h.user = { id: B, email: "agents-b@example.com", displayName: null, authProvider: "local" };
    expect((await runRoute.GET(new NextRequest(`http://localhost/api/agents/runs/${runId}`), params(runId))).status).toBe(404);
    expect((await runRoute.DELETE(new NextRequest(`http://localhost/api/agents/runs/${runId}`, { method: "DELETE" }), params(runId))).status).toBe(404);
    h.user = { id: A, email: "agents-a@example.com", displayName: null, authProvider: "local" };
    expect((await runRoute.GET(new NextRequest(`http://localhost/api/agents/runs/${runId}`), params(runId))).status).toBe(200);
    expect((await runRoute.DELETE(new NextRequest(`http://localhost/api/agents/runs/${runId}`, { method: "DELETE" }), params(runId))).status).toBe(200);
    expect(await getRun(A, runId, h.db)).toBeNull();
    expect((await h.db.select().from(schema.agentResults)).some((x) => x.runId === runId)).toBe(false); // cascade
    h.user = null;
  });
});
