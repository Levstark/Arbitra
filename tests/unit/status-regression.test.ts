import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { parseHTML } from "linkedom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { schema, type Db } from "@/lib/db/client";
import { extractCapture, type CaptureDraft } from "@/lib/companion/adapters";
import { orchestrateResearch } from "@/lib/market/orchestrator";
import { createTestDb } from "../helpers/test-db";
import { fillDates } from "./market-capture.test";

/**
 * Regression for the real product that was called a "mains heating appliance":
 *   STATUS 4 Way Socket Extension Lead, 1m Cable, White (4WS1M20) — source £4.98.
 * Controlled fixtures (an Amazon page, eBay sold and active results) go through the real
 * Companion adapters, capture storage, market engine and the one product decision.
 */

const h = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock("@/lib/db/client", async (importOriginal) => ({ ...(await importOriginal<object>()), getDb: async () => h.db }));
vi.mock("@/lib/auth/session", async (importOriginal) => ({ ...(await importOriginal<object>()), getCurrentUser: async () => null }));

const { processBrowserCapture } = await import("@/lib/services/companion/capture-service");
const { loadImportedEvidence } = await import("@/lib/services/ingestion/evidence-service");
const { getProductMarketView, getMarketCaptureTarget } = await import("@/lib/services/market/market-intelligence-service");
const { getProductCase, getProductDecisions } = await import("@/lib/services/analyst/product-case-service");
const { productBrief } = await import("@/lib/analyst/brief");
const { runMultiAgent } = await import("@/lib/services/agents/engine");
const { askAnalyst } = await import("@/lib/services/analyst/engine");
const { decisionFromAnyVerdict } = await import("@/lib/analyst/decision");

const NOW = new Date();
const DAY = 86_400_000;
const AMAZON_URL = "https://www.amazon.co.uk/dp/B0STATUS41";
const QUERY = "STATUS 4 way extension lead 1m white 4WS1M20";
const SOLD_URL = `https://www.ebay.co.uk/sch/i.html?_nkw=${QUERY.replace(/ /g, "+")}&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240`;
const ACTIVE_URL = `https://www.ebay.co.uk/sch/i.html?_nkw=${QUERY.replace(/ /g, "+")}&_ipg=240`;
let close: () => Promise<void>;
let userId: string;
let productId: string;

const fx = (name: string, at: Date) => fillDates(readFileSync(join(process.cwd(), "tests/fixtures/companion", name), "utf8"), at);
function draftAt(file: string, url: string, at: Date): CaptureDraft {
  const r = extractCapture(parseHTML(fx(file, at)).document as unknown as Document, url, { now: at });
  if (!r.ok) throw new Error(r.reason);
  return { ...r.draft, capturedAt: at.toISOString() };
}
const payload = (d: CaptureDraft, over: Record<string, unknown> = {}) => {
  const { adapter, ...rest } = d;
  return { contractVersion: 1, userInitiated: true, captureId: randomUUID(), ...rest, adapter: { id: adapter.id, version: adapter.version }, ...over };
};

beforeAll(async () => {
  const t = await createTestDb();
  h.db = t.db;
  close = t.close;
  const [u] = await h.db.insert(schema.users).values({ email: "status@example.com", authProvider: "local" }).returning();
  userId = u.id;
  const out = await processBrowserCapture(userId, payload(draftAt("amazon-status-extension.html", AMAZON_URL, NOW), { options: { createProduct: true } }), { now: NOW, db: h.db });
  productId = out.product!.id;
});
afterAll(async () => close());

describe("STATUS 4 Way Socket Extension Lead (4WS1M20)", () => {
  it("is an electrical power product — never a heating appliance, whatever its bullets say it can power", async () => {
    const [p] = await h.db.select().from(schema.products).where(eq(schema.products.id, productId));
    expect(p.title).toMatch(/STATUS 4 Way Socket Extension Lead/);
    const pc = await getProductCase(userId, productId, NOW, h.db);
    const risks = pc!.case.d.productRisks.map((r) => `${r.label} ${r.detail}`).join(" | ");
    const concerns = (pc!.case.d.classification?.concerns ?? []).map((c) => `${c.title} ${c.detail}`).join(" | ");
    expect(`${risks} ${concerns}`).not.toMatch(/heating/i);
    expect(risks).toMatch(/Mains-powered electrical item/);
  });

  it("gets a clean eBay search from its identity", async () => {
    const target = await getMarketCaptureTarget(userId, productId, h.db);
    expect(target!.query).toBe(QUERY);
    expect(target!.sold).toContain("LH_Sold=1");
    expect(target!.active).not.toContain("LH_Sold");
  });

  it("captures sold and active results separately; variants, multipacks and other products never count", async () => {
    const sold = await processBrowserCapture(userId, payload(draftAt("ebay-status-sold.html", SOLD_URL, NOW)), { now: NOW, db: h.db });
    expect(sold.product?.id).toBe(productId); // the generated search links back without being told the product
    expect(sold.market!.rows).toBe(27);
    expect(sold.market!.matched).toBe(22);
    const active = await processBrowserCapture(userId, payload(draftAt("ebay-status-active.html", ACTIVE_URL, NOW), { options: { productId } }), { now: NOW, db: h.db });
    expect(active.market!.matched).toBeGreaterThanOrEqual(13);
    const rows = await h.db.select().from(schema.marketObservations).where(eq(schema.marketObservations.productId, productId));
    const cls = (id: string) => rows.find((r) => r.itemId === id)!.matchClass;
    for (const id of ["287001099001", "287001099002", "287001099003", "287001099004", "287001099005"]) expect(["EXACT", "STRONG"]).not.toContain(cls(id));
    expect(rows.filter((r) => r.status === "active").every((r) => r.endedAt === null)).toBe(true);
  });

  it("keeps unknown postage unknown, counts only named sellers, and prices the sale from SOLD results", async () => {
    const v = await getProductMarketView(userId, productId, NOW, h.db);
    const p30 = v.intel.periods["30d"];
    expect(p30.price.basis).toBe("sold");
    expect(p30.price.postageShown).toBeLessThan(p30.price.n); // some rows hid their postage
    expect(p30.competition.unknownSellerListings).toBe(3);
    expect(p30.competition.sellers).toBe(7); // 7 named sellers; the 3 unnamed listings are not extra competitors
    expect(p30.competition.listings).toBe(13); // the sponsored copy is one listing
    const ev = await loadImportedEvidence(h.db, userId, productId, NOW);
    expect(ev!.market!.priceBasis).toBe("sold");
    expect(ev!.market!.typicalPrice).toBeGreaterThan(9);
    expect(ev!.market!.typicalPrice).toBeLessThan(13); // never an asking price or a multipack price
  });

  it("one decision everywhere: WATCH until postage is set, with profit EXCLUDING it — the research plan says so", async () => {
    const pc = await getProductCase(userId, productId, NOW, h.db);
    expect(pc!.case.d.profit.salePriceBasis).toBe("observed_sold");
    expect(pc!.case.d.profit.ownPostage).toBeNull();
    const brief = productBrief(pc!.case, pc!.result.product, pc!.settings.fees, NOW);
    expect(brief.profit.excludesPostage).toBe(true);
    expect(brief.decision).toBe("WATCH");
    const lists = await getProductDecisions(userId, [productId], NOW, h.db);
    expect(lists.get(productId)!.decision).toBe("WATCH");
    expect(lists.get(productId)!.sold30Scope).toBe("matched");
    expect(lists.get(productId)!.sold30).toBe(pc!.case.d.evidence!.market!.sales30);
    expect(lists.get(productId)!.sellers).toBe(pc!.case.d.evidence!.market!.competition.sellers);
    const v = await getProductMarketView(userId, productId, NOW, h.db, { decision: brief.decision });
    const plan = orchestrateResearch({ productId, market: v.intel, evidence: null, decision: brief.decision, gaps: brief.missing, facts: { title: true, brand: true, model: true, identifier: true }, supplierPrice: brief.profit.inputs.supplierPrice, productResearchAvailable: false, now: NOW });
    expect(plan.state).toBe("READY");
    expect(plan.nextAction).toMatchObject({ kind: "FIX_GAP", label: "Set your postage cost" });
    expect(plan.followUps.some((a) => /product research/i.test(a.label))).toBe(false);
  });

  it("the AI Analyst and ARBITRA CORE agree with the product page — a matched SOLD median is sold evidence, not an asking price", async () => {
    const pc = await getProductCase(userId, productId, NOW, h.db);
    const page = decisionFromAnyVerdict(pc!.case.verdict.code);
    const a = await askAnalyst(userId, { question: "Is this selling?", productIds: [productId] }, { db: h.db, now: NOW, persist: false });
    expect(decisionFromAnyVerdict(a.answer.verdict?.code)).toBe(page);
    const text = JSON.stringify(a.answer.why ?? []) + JSON.stringify(a.answer.reasoning ?? "");
    expect(JSON.stringify(a.answer)).toMatch(/strongly matched eBay sold result/);
    expect(text).not.toMatch(/bestseller|best seller|definitely/i);
    const run = await runMultiAgent(userId, { objective: "Should I sell this?", productIds: [productId] }, { db: h.db, now: NOW, persist: false });
    const core = (run as unknown as { result?: { core: { verdict: string; policy: Array<{ rule: string; detail: string }> } }; core?: { verdict: string; policy: Array<{ rule: string; detail: string }> } }).result?.core ?? (run as unknown as { core: { verdict: string; policy: Array<{ rule: string; detail: string }> } }).core;
    expect(core.policy.map((p) => p.detail).join(" ")).not.toMatch(/ASKING price as a sold price/);
    expect(decisionFromAnyVerdict(core.verdict)).toBe(page);
  });

  it("a week later the same captures are history: competition needs a refresh, the plan says REFRESH", async () => {
    const later = new Date(NOW.getTime() + 9 * DAY);
    const v = await getProductMarketView(userId, productId, later, h.db);
    expect(v.intel.periods["30d"].competition.gap).toBe("STALE_MARKET_DATA");
    expect(v.research.status).toBe("STALE");
    expect(v.research.freshness.label).toBe("STALE");
  });
});
