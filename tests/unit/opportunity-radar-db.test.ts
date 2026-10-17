import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { parseHTML } from "linkedom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { schema, type Db } from "@/lib/db/client";
import { extractCapture, type CaptureDraft } from "@/lib/companion/adapters";
import { createTestDb } from "../helpers/test-db";
import { fillDates } from "./market-capture.test";

/**
 * Opportunity Radar end to end on real capture storage: discover → dedupe → research → rank →
 * promote into a normal product that reuses what Arbitra already captured.
 */

const h = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock("@/lib/db/client", async (importOriginal) => ({ ...(await importOriginal<object>()), getDb: async () => h.db }));
vi.mock("@/lib/auth/session", async (importOriginal) => ({ ...(await importOriginal<object>()), getCurrentUser: async () => null }));

const { processBrowserCapture } = await import("@/lib/services/companion/capture-service");
const { getOpportunityRadar, promoteCandidate, rejectCandidate, restoreCandidate } = await import("@/lib/services/opportunity/radar-service");
const { getProductMarketView } = await import("@/lib/services/market/market-intelligence-service");
const { getProductDecisions } = await import("@/lib/services/analyst/product-case-service");
const { askAnalyst } = await import("@/lib/services/analyst/engine");

const NOW = new Date();
const AMAZON = "https://www.amazon.co.uk/dp/B0STATUS41";
const BROAD_SOLD = "https://www.ebay.co.uk/sch/i.html?_nkw=4+way+extension+lead&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240";
const BROAD_ACTIVE = "https://www.ebay.co.uk/sch/i.html?_nkw=4+way+extension+lead&_ipg=240";
const SELLER_SOLD = "https://www.ebay.co.uk/sch/i.html?_ssn=powerpoint_uk&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240";
let close: () => Promise<void>;

const fx = (name: string) => fillDates(readFileSync(join(process.cwd(), "tests/fixtures/companion", name), "utf8"), NOW);
function draft(file: string, url: string): CaptureDraft {
  const r = extractCapture(parseHTML(fx(file)).document as unknown as Document, url, { now: NOW });
  if (!r.ok) throw new Error(r.reason);
  return { ...r.draft, capturedAt: NOW.toISOString() };
}
const payload = (d: CaptureDraft, over: Record<string, unknown> = {}) => {
  const { adapter, ...rest } = d;
  return { contractVersion: 1, userInitiated: true, captureId: randomUUID(), ...rest, adapter: { id: adapter.id, version: adapter.version }, ...over };
};
const capture = (userId: string, file: string, url: string, over: Record<string, unknown> = {}) => processBrowserCapture(userId, payload(draft(file, url), over), { now: NOW, db: h.db });
async function newUser(email: string) {
  const [u] = await h.db.insert(schema.users).values({ email, authProvider: "local" }).returning();
  return u.id;
}

beforeAll(async () => {
  const t = await createTestDb();
  h.db = t.db;
  close = t.close;
});
afterAll(async () => close());

describe("Opportunity Radar — supplier page + wider eBay searches", () => {
  let userId: string;
  beforeAll(async () => {
    userId = await newUser("radar-a@example.com");
    // an Amazon page saved WITHOUT making a product, two wider eBay searches and one seller's page
    const a = await capture(userId, "amazon-status-extension.html", AMAZON, { options: { createProduct: false } });
    expect(a.product ?? null).toBeNull();
    await capture(userId, "ebay-status-sold.html", BROAD_SOLD);
    await capture(userId, "ebay-status-active.html", BROAD_ACTIVE);
    await capture(userId, "ebay-status-sold.html", SELLER_SOLD);
  });

  it("dedupes the Amazon offer, the wider searches and the seller's page into ONE candidate", async () => {
    const radar = await getOpportunityRadar(userId, { now: NOW, db: h.db });
    const status = radar.candidates.filter((c) => /STATUS/i.test(c.title) && /4WS1M20/i.test(`${c.title} ${c.model ?? ""}`));
    expect(status).toHaveLength(1);
    const c = status[0];
    expect(new Set(c.sources.map((s) => s.kind))).toEqual(new Set(["supplier", "ebay_search", "ebay_seller"]));
    expect(c.asin).toBe("B0STATUS41");
    expect(c.supplier?.price).toBe(4.98);
    // demand comes from the wider search (whole market), not the one seller
    expect(c.demand?.scope).toBe("broad_search");
    expect(c.demand?.soldIn30).toBeGreaterThanOrEqual(20);
    expect(c.soldPrice?.value).toBeGreaterThan(9);
    expect(c.soldPrice?.value).toBeLessThan(13);
    expect(c.profit?.excludesPostage).toBe(true);
    expect(c.label).toBe("PROMISING"); // never STRONG until it is researched as a product
    expect(c.decision).toBe("WATCH");
    expect(c.why.length).toBeLessThanOrEqual(3);
    expect(c.why.join(" ")).toMatch(/before your postage/);
    expect(c.next.kind).toBe("RESEARCH_PRODUCT");
    expect(c.links?.amazonSearch).toContain("amazon.co.uk/s?k=");
  });

  it("variants and other products stay separate; one-off rows with no sales are left out", async () => {
    const radar = await getOpportunityRadar(userId, { now: NOW, db: h.db });
    const titles = [...radar.candidates, ...radar.rejected].map((c) => c.title.toLowerCase());
    expect(titles.some((t) => /5m/.test(t) && /4ws1m20/.test(t))).toBe(false); // the 5m is not the 1m
    expect(radar.weakHidden).toBeGreaterThan(0);
  });

  it("a rejected candidate leaves the list and stays rejected; restore brings it back", async () => {
    const before = await getOpportunityRadar(userId, { now: NOW, db: h.db });
    const c = before.candidates.find((x) => /STATUS/i.test(x.title))!;
    await rejectCandidate(userId, { id: c.id, keys: c.keys, title: c.title, reason: "Not my niche" }, h.db);
    const after = await getOpportunityRadar(userId, { now: NOW, db: h.db });
    expect(after.candidates.some((x) => x.id === c.id)).toBe(false);
    expect(after.rejected.find((x) => x.id === c.id)?.rejectedReason).toBe("Not my niche");
    await restoreCandidate(userId, { id: c.id, keys: c.keys }, h.db);
    expect((await getOpportunityRadar(userId, { now: NOW, db: h.db })).candidates.some((x) => x.id === c.id)).toBe(true);
  });

  it("RESEARCH THIS PRODUCT makes a normal product from known facts and reuses the matched eBay sales", async () => {
    const radar = await getOpportunityRadar(userId, { now: NOW, db: h.db });
    const c = radar.candidates.find((x) => /STATUS/i.test(x.title))!;
    const out = await promoteCandidate(userId, c.id, { now: NOW, db: h.db });
    expect(out.created).toBe(true);
    expect(out.reusedSales).toBeGreaterThanOrEqual(20);
    const [p] = await h.db.select().from(schema.products).where(eq(schema.products.id, out.productId));
    expect(p.asin).toBe("B0STATUS41");
    expect(p.sourceUrl).toContain("amazon.co.uk/dp/B0STATUS41");
    // the supplier offer is now this product's, not a loose observation
    const loose = await h.db.select().from(schema.supplierObservations).where(and(eq(schema.supplierObservations.userId, userId), isNull(schema.supplierObservations.productId)));
    expect(loose).toHaveLength(0);
    // the wider searches became its market evidence (re-matched to its identity); the seller page did not
    const v = await getProductMarketView(userId, out.productId, NOW, h.db);
    expect(v.research.sold.count).toBeGreaterThanOrEqual(20);
    const snaps = await h.db.select().from(schema.marketSnapshots).where(eq(schema.marketSnapshots.productId, out.productId));
    expect(snaps.every((s) => !s.sourceUrl.includes("_ssn="))).toBe(true);
    // the radar now shows the product with its authoritative decision
    const again = await getOpportunityRadar(userId, { now: NOW, db: h.db });
    const mine = again.candidates.find((x) => x.productId === out.productId)!;
    expect(mine.id).toBe(`product:${out.productId}`);
    const decision = (await getProductDecisions(userId, [out.productId], NOW, h.db)).get(out.productId)!.decision;
    expect(mine.product?.decision).toBe(decision);
    expect(again.candidates.filter((x) => /STATUS/i.test(x.title) && /4WS1M20/i.test(`${x.title} ${x.model ?? ""}`))).toHaveLength(1);
    // promoting again is idempotent
    expect((await promoteCandidate(userId, c.id, { now: NOW, db: h.db })).productId).toBe(out.productId);
  });
});

describe("Opportunity Radar — eBay demand first, supplier later", () => {
  it("a candidate with no supplier becomes a product whose supplier page later completes it (no duplicate)", async () => {
    const userId = await newUser("radar-b@example.com");
    await capture(userId, "ebay-status-sold.html", BROAD_SOLD);
    const radar = await getOpportunityRadar(userId, { now: NOW, db: h.db });
    const c = radar.candidates.find((x) => /4WS1M20/i.test(`${x.title} ${x.model ?? ""}`))!;
    expect(c.supplier).toBeNull();
    expect(c.why.join(" ")).toMatch(/supplier price not captured/i);
    const out = await promoteCandidate(userId, c.id, { now: NOW, db: h.db });
    const [idea] = await h.db.select().from(schema.products).where(eq(schema.products.id, out.productId));
    expect(idea.sourceUrl).toBe("");
    // now the user opens the Amazon page and presses the Companion
    const cap = await capture(userId, "amazon-status-extension.html", AMAZON);
    expect(cap.product?.id).toBe(out.productId);
    const all = await h.db.select().from(schema.products).where(eq(schema.products.userId, userId));
    expect(all).toHaveLength(1);
    expect(all[0].asin).toBe("B0STATUS41");
  });
});

describe("“What should I sell?” — the AI Analyst answers from the radar", () => {
  it("names the radar's candidates (with their provenance) when no researched product qualifies — and claims nothing it didn't see", async () => {
    const userId = await newUser("radar-c@example.com");
    await capture(userId, "amazon-status-extension.html", AMAZON, { options: { createProduct: false } });
    await capture(userId, "ebay-status-sold.html", BROAD_SOLD);
    const a = await askAnalyst(userId, { question: "What should I sell?" }, { db: h.db, now: NOW, persist: false });
    expect(a.answer.intent).toBe("TOP_OPPORTUNITIES");
    expect(a.answer.headline).toMatch(/Opportunity Radar found 1 candidate/);
    const item = a.answer.items.find((i) => /STATUS/i.test(i.title))!;
    expect(item.productId).toBeNull();
    expect(item.badges).toEqual(["PROMISING", "NOT RESEARCHED YET"]);
    expect(item.href).toMatch(/^\/discover#candidate-/);
    expect(JSON.stringify(a.answer)).not.toMatch(/bestseller|best seller|#1|guaranteed|definitely/i);
    expect(a.answer.next.map((n) => n.text).join(" ")).toMatch(/RESEARCH THIS PRODUCT/);
  });
});
