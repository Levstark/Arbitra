import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { parseHTML } from "linkedom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { schema, type Db } from "@/lib/db/client";
import { extractCapture, type CaptureDraft } from "@/lib/companion/adapters";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { createTestDb } from "../helpers/test-db";
import { fillDates } from "./market-capture.test";

/**
 * Market intelligence end to end on an in-memory Postgres: eBay sold / active results pages
 * captured on different days → stored history (never overwritten) → identity matching (similar
 * items, accessories and multipacks never count) → the market engine → the ONE product decision.
 */

const h = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock("@/lib/db/client", async (importOriginal) => ({ ...(await importOriginal<object>()), getDb: async () => h.db }));
vi.mock("@/lib/auth/session", async (importOriginal) => ({ ...(await importOriginal<object>()), getCurrentUser: async () => null }));

const { processBrowserCapture } = await import("@/lib/services/companion/capture-service");
const { loadImportedEvidence } = await import("@/lib/services/ingestion/evidence-service");
const { getProductMarketView } = await import("@/lib/services/market/market-intelligence-service");
const { getProductCase, getProductDecisions } = await import("@/lib/services/analyst/product-case-service");

const NOW = new Date();
const DAY = 86_400_000;
const SOLD_URL = "https://www.ebay.co.uk/sch/i.html?_nkw=fabrizo+fz026+lint+remover&LH_Sold=1&LH_Complete=1";
const ACTIVE_URL = "https://www.ebay.co.uk/sch/i.html?_nkw=fabrizo+fz026+lint+remover";
let close: () => Promise<void>;
let userId: string;
let otherId: string;
let productId: string;

const fx = (name: string, at: Date) => fillDates(readFileSync(join(process.cwd(), "tests/fixtures/companion", name), "utf8"), at);
function draftAt(file: string, url: string, at: Date): CaptureDraft {
  const r = extractCapture(parseHTML(fx(file, at)).document as unknown as Document, url, { now: at });
  if (!r.ok) throw new Error(r.reason);
  return r.draft;
}
const payload = (d: CaptureDraft, over: Record<string, unknown> = {}) => {
  const { adapter, ...rest } = d;
  return { contractVersion: 1, userInitiated: true, captureId: randomUUID(), ...rest, adapter: { id: adapter.id, version: adapter.version }, ...over };
};

beforeAll(async () => {
  const t = await createTestDb();
  h.db = t.db;
  close = t.close;
  const [u] = await h.db.insert(schema.users).values({ email: "market@example.com", authProvider: "local" }).returning();
  const [o] = await h.db.insert(schema.users).values({ email: "market-other@example.com", authProvider: "local" }).returning();
  userId = u.id;
  otherId = o.id;
  // the supplier side: an Amazon-style product captured by hand
  const out = await processBrowserCapture(userId, {
    contractVersion: 1,
    userInitiated: true,
    captureId: randomUUID(),
    capturedAt: NOW.toISOString(),
    captureMethod: "manual_entry",
    adapter: { id: "manual", version: 1 },
    pageType: "supplier",
    source: { url: "https://www.amazon.co.uk/dp/B0FABR0001", domain: "amazon.co.uk" },
    product: { title: "Fabrizo FZ026/00 Lint Remover Fabric Shaver, Blue", asin: "B0FABR0001", brand: "Fabrizo", price: 12.99, currency: "GBP", availability: "in_stock", shippingCost: 0 },
    fieldOrigins: { "product.price": "user_supplied" },
    confidence: 0.7,
  }, { now: NOW, db: h.db });
  productId = out.product!.id;
});
afterAll(async () => close());

describe("market capture → history → decision", () => {
  it("stores every captured row with its identity match; similar items, parts and multipacks never count", async () => {
    const out = await processBrowserCapture(userId, payload(draftAt("ebay-sold-search.html", SOLD_URL, NOW), { options: { productId } }), { now: NOW, db: h.db });
    expect(out.status).toBe("saved");
    expect(out.saved.marketObservation).toBe(true);
    expect(out.market).toMatchObject({ rows: 12 });
    expect(out.market!.matched).toBeGreaterThanOrEqual(9);
    const rows = await h.db.select().from(schema.marketObservations).where(eq(schema.marketObservations.productId, productId));
    expect(rows).toHaveLength(12);
    const byItem = Object.fromEntries(rows.map((r) => [r.itemId, r]));
    expect(["WEAK", "NONE"]).toContain(byItem["286001000005"].matchClass); // replacement blades
    expect(["WEAK", "NONE"]).toContain(byItem["286001000006"].matchClass); // 3-pack
    expect(byItem["286001000001"].endedAt).not.toBeNull();
    expect(byItem["286001000004"].bestOffer).toBe("accepted");
    const [snap] = await h.db.select().from(schema.marketSnapshots).where(eq(schema.marketSnapshots.productId, productId));
    expect(snap).toMatchObject({ kind: "sold", query: "fabrizo fz026 lint remover", totalResults: 1240, rowsOnPage: 12 });
  });

  it("an identical re-capture the same day adds nothing; a capture a week ago adds history (never overwrites)", async () => {
    const again = await processBrowserCapture(userId, payload(draftAt("ebay-sold-search.html", SOLD_URL, NOW), { options: { productId } }), { now: NOW, db: h.db });
    expect(again.status).toBe("duplicate");
    const weekAgo = new Date(NOW.getTime() - 7 * DAY);
    const older = await processBrowserCapture(userId, payload(draftAt("ebay-sold-search.html", SOLD_URL, weekAgo), { options: { productId } }), { now: NOW, db: h.db });
    expect(older.status).toBe("saved");
    const snaps = await h.db.select().from(schema.marketSnapshots).where(eq(schema.marketSnapshots.productId, productId));
    expect(snaps).toHaveLength(2);
    await processBrowserCapture(userId, payload(draftAt("ebay-active-search.html", ACTIVE_URL, NOW), { options: { productId } }), { now: NOW, db: h.db });
  });

  it("the evidence every page uses carries product-level matched sales, a sold price and competition", async () => {
    const ev = await loadImportedEvidence(h.db, userId, productId, NOW);
    const m = ev!.market!;
    expect(m.demandScope).toBe("product");
    expect(m.sellingNowPer30).toBeGreaterThan(0);
    expect(m.independentCaptures).toBe(2);
    expect(m.confidence).toBe("STRONG");
    expect(m.priceBasis).toBe("sold");
    expect(m.typicalPrice).toBeGreaterThan(22);
    expect(m.typicalPrice).toBeLessThan(28);
    expect(m.competition.scope).toBe("product");
    expect(m.competition.sellers).toBeGreaterThanOrEqual(4);
  });

  it("the product page view has every period and refuses to rank without comparables", async () => {
    const v = await getProductMarketView(userId, productId, NOW, h.db);
    expect(v.intel.periods["7d"].velocity.level).not.toBeNull();
    expect(v.intel.periods["30d"].velocity.scope).toBe("product");
    expect(v.intel.periods["1y"].velocity.gap === "NO_HISTORY_YET" || v.intel.periods["1y"].velocity.atLeast).toBe(true);
    expect(v.rank["30d"].status).toBe("NOT_ENOUGH_COMPARABLES");
    expect(v.intel.issues.find((i) => i.code === "BEST_OFFER_PRICE")).toBeTruthy();
    expect(v.intel.issues.find((i) => i.code === "DUPLICATE_ROW")).toBeTruthy(); // the two captures overlap
  });

  it("one decision: WATCH while your postage is unset, SELL with strong product-level evidence once it is", async () => {
    const before = await getProductCase(userId, productId, NOW, h.db);
    expect(before!.case.strength.demandScope).toBe("product");
    expect(before!.case.verdict.code).toBe("WATCH");
    expect(before!.case.d.profit.salePriceBasis).toBe("observed_sold");
    await h.db.insert(schema.userSettings).values({ userId, settings: { ...DEFAULT_SETTINGS, fees: { ...DEFAULT_SETTINGS.fees, postageCostPerOrder: 2.2 } } }).onConflictDoUpdate({ target: schema.userSettings.userId, set: { settings: { ...DEFAULT_SETTINGS, fees: { ...DEFAULT_SETTINGS.fees, postageCostPerOrder: 2.2 } } } });
    const after = await getProductCase(userId, productId, NOW, h.db);
    expect(after!.case.strength.strength).toBe("STRONG");
    expect(["SELL", "STRONG_SELL"]).toContain(after!.case.verdict.code);
    const lists = await getProductDecisions(userId, [productId], NOW, h.db);
    expect(lists.get(productId)!.decision).toBe("SELL");
  });

  it("another user can't link a capture to this product and never sees its market history", async () => {
    await expect(processBrowserCapture(otherId, payload(draftAt("ebay-sold-search.html", SOLD_URL, NOW), { options: { productId } }), { now: NOW, db: h.db })).rejects.toThrow(/not found/i);
    const ev = await loadImportedEvidence(h.db, otherId, productId, NOW);
    expect(ev?.market ?? null).toBeNull();
  });
});
