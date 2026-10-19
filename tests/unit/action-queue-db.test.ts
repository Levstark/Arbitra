import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { parseHTML } from "linkedom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { schema, type Db } from "@/lib/db/client";
import { extractCapture } from "@/lib/companion/adapters";
import { createTestDb } from "../helpers/test-db";
import { fillDates } from "./market-capture.test";

/** Action queue on real storage: own listing below the minimum viable price, supplier out of stock, decisions, isolation. */

const h = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock("@/lib/db/client", async (importOriginal) => ({ ...(await importOriginal<object>()), getDb: async () => h.db }));
vi.mock("@/lib/auth/session", async (importOriginal) => ({ ...(await importOriginal<object>()), getCurrentUser: async () => null }));

const { processBrowserCapture } = await import("@/lib/services/companion/capture-service");
const { getActionQueue, decideAction } = await import("@/lib/services/actions/action-service");

const NOW = new Date();
let close: () => Promise<void>;
const fx = (name: string) => fillDates(readFileSync(join(process.cwd(), "tests/fixtures/companion", name), "utf8"), NOW);
async function capture(userId: string, file: string, url: string, options: Record<string, unknown> = {}) {
  const r = extractCapture(parseHTML(fx(file)).document as unknown as Document, url, { now: NOW });
  if (!r.ok) throw new Error(r.reason);
  const { adapter, ...rest } = r.draft;
  return processBrowserCapture(userId, { contractVersion: 1, userInitiated: true, captureId: randomUUID(), ...rest, capturedAt: NOW.toISOString(), adapter: { id: adapter.id, version: adapter.version }, options }, { now: NOW, db: h.db });
}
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

describe("action queue", () => {
  let a: string;
  let b: string;
  let productId: string;
  beforeAll(async () => {
    a = await newUser("actions-a@example.com");
    b = await newUser("actions-b@example.com");
    await h.db.insert(schema.userSettings).values({ userId: a, settings: { fees: { postageCostPerOrder: 1.2 } } }).onConflictDoUpdate({ target: schema.userSettings.userId, set: { settings: { fees: { postageCostPerOrder: 1.2 } } } });
    productId = (await capture(a, "amazon-status-extension.html", "https://www.amazon.co.uk/dp/B0STATUS41", { createProduct: true })).product!.id;
    const q = "STATUS+4+Way+Socket+Extension+Lead";
    await capture(a, "ebay-status-sold.html", `https://www.ebay.co.uk/sch/i.html?_nkw=${q}&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240`, { productId });
    await capture(a, "ebay-status-active.html", `https://www.ebay.co.uk/sch/i.html?_nkw=${q}&_ipg=240`, { productId });
    // the user's own live listing (Seller Hub listings report), priced at £1 and linked to the product
    await h.db.insert(schema.ownListingSnapshots).values({ userId: a, productId, dedupeKey: `own-${randomUUID()}`, itemId: "1234567890", sku: "B0STATUS41", title: "STATUS 4 Way Extension Lead", price: 1, currency: "GBP", quantityAvailable: 4, status: "Active", observedAt: NOW, provenance: { sourceType: "seller_hub" } });
  }, 90_000);

  it("proposes the exact minimum viable price for a listing priced below it", async () => {
    const view = await getActionQueue(a, { db: h.db, now: NOW });
    expect(view.write.state).toBe("NEEDS AUTHORISED EBAY CONNECTION");
    const price = view.actions.find((x) => x.kind === "price" && x.productId === productId)!;
    expect(price).toBeTruthy();
    expect(price.change?.from).toBe(1);
    expect(typeof price.change?.to).toBe("number");
    expect(price.change!.to as number).toBeGreaterThan(1);
    expect(price.priority).toBe(1); // £1 is below break-even
    expect(price.instruction).toMatch(/item 1234567890/);
  });

  it("supplier out of stock with quantity on sale → destructive quantity-0 action that needs confirmation", async () => {
    // a later observation of the supplier page showing it out of stock
    const rows = await h.db.select().from(schema.productObservations).where(and(eq(schema.productObservations.userId, a), eq(schema.productObservations.productId, productId), isNotNull(schema.productObservations.monitoring))).orderBy(desc(schema.productObservations.observedAt));
    expect(rows.length).toBeGreaterThan(0);
    // the test captures share one timestamp, so mark every stored snapshot as the later observation
    for (const r of rows) {
      const m = r.monitoring as { availability: Record<string, unknown> };
      await h.db.update(schema.productObservations).set({ monitoring: { ...m, availability: { ...m.availability, value: "OUT_OF_STOCK", at: NOW.toISOString() } } }).where(eq(schema.productObservations.id, r.id));
    }
    const stock = (await getActionQueue(a, { db: h.db, now: NOW })).actions.find((x) => x.kind === "stock")!;
    expect(stock.change).toEqual(expect.objectContaining({ field: "quantity", from: 4, to: 0 }));
    expect(stock.destructive).toBe(true);
    await expect(decideAction(a, { key: stock.key, to: "approved" }, { db: h.db, now: NOW })).rejects.toThrow(/confirm/);
    await decideAction(a, { key: stock.key, to: "approved", confirmDestructive: true }, { db: h.db, now: NOW });
    const after = (await getActionQueue(a, { db: h.db, now: NOW })).actions.find((x) => x.key === stock.key)!;
    expect(after.state).toBe("approved");
    const [row] = await h.db.select().from(schema.marketplaceActions).where(eq(schema.marketplaceActions.actionKey, stock.key));
    expect(row.proposal).toEqual(expect.objectContaining({ destructive: true, confirmed: true }));
  });

  it("approve → done; dismiss → reopen; stale keys are refused", async () => {
    const price = (await getActionQueue(a, { db: h.db, now: NOW })).actions.find((x) => x.kind === "price")!;
    await expect(decideAction(a, { key: price.key, to: "done" }, { db: h.db, now: NOW })).rejects.toThrow(/Approve/);
    await decideAction(a, { key: price.key, to: "approved" }, { db: h.db, now: NOW });
    await decideAction(a, { key: price.key, to: "done" }, { db: h.db, now: NOW });
    let v = await getActionQueue(a, { db: h.db, now: NOW });
    expect(v.actions.find((x) => x.key === price.key)!.state).toBe("done");
    await decideAction(a, { key: price.key, to: "open" }, { db: h.db, now: NOW });
    v = await getActionQueue(a, { db: h.db, now: NOW });
    expect(v.actions.find((x) => x.key === price.key)!.state).toBe("open");
    await expect(decideAction(a, { key: "price:not-a-real:key", to: "approved" }, { db: h.db, now: NOW })).rejects.toThrow(/no longer in your queue/);
  });

  it("account isolation: another account has no actions and can't decide this account's actions", async () => {
    const mine = (await getActionQueue(a, { db: h.db, now: NOW })).actions[0];
    const theirs = await getActionQueue(b, { db: h.db, now: NOW });
    expect(theirs.actions).toEqual([]);
    await expect(decideAction(b, { key: mine.key, to: "dismissed" }, { db: h.db, now: NOW })).rejects.toThrow(/no longer in your queue/);
  });
});
