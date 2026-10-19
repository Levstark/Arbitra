import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { parseHTML } from "linkedom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { schema, type Db } from "@/lib/db/client";
import { extractCapture } from "@/lib/companion/adapters";
import { processTable } from "@/lib/ingestion/pipeline";
import { parseDelimited } from "@/lib/ingestion/text";
import { createTestDb } from "../helpers/test-db";
import { fillDates } from "./market-capture.test";

/** Orders on real storage: Seller Hub orders report (buyer data stripped) → product → sources → progress → queue. */

const h = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock("@/lib/db/client", async (importOriginal) => ({ ...(await importOriginal<object>()), getDb: async () => h.db }));
vi.mock("@/lib/auth/session", async (importOriginal) => ({ ...(await importOriginal<object>()), getCurrentUser: async () => null }));

const { processBrowserCapture } = await import("@/lib/services/companion/capture-service");
const { appendImportRecords, beginImport, finishImport } = await import("@/lib/services/ingestion/import-service");
const { listOrders, updateFulfilment } = await import("@/lib/services/orders/order-service");
const { getActionQueue } = await import("@/lib/services/actions/action-service");

const NOW = new Date();
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ebayDate = (daysAgo: number) => { const d = new Date(NOW.getTime() - daysAgo * 86_400_000); return `${String(d.getUTCDate()).padStart(2, "0")}-${MON[d.getUTCMonth()]}-${String(d.getUTCFullYear()).slice(2)}`; };
let close: () => Promise<void>;
const fx = (name: string) => fillDates(readFileSync(join(process.cwd(), "tests/fixtures/companion", name), "utf8"), NOW);
async function capture(userId: string, file: string, url: string, options: Record<string, unknown> = {}) {
  const r = extractCapture(parseHTML(fx(file)).document as unknown as Document, url, { now: NOW });
  if (!r.ok) throw new Error(r.reason);
  const { adapter, ...rest } = r.draft;
  return processBrowserCapture(userId, { contractVersion: 1, userInitiated: true, captureId: randomUUID(), ...rest, capturedAt: NOW.toISOString(), adapter: { id: adapter.id, version: adapter.version }, options }, { now: NOW, db: h.db });
}
async function importCsv(userId: string, csv: string, fileName: string) {
  const r = processTable(parseDelimited(csv), { fileName, sourceType: "csv", now: NOW, defaultCurrency: "GBP", marketplace: "EBAY_GB" });
  if (!r.ok) throw new Error(r.error);
  const { importId } = await beginImport(userId, { kind: r.result.kind, sourceType: "csv", fileName, fileHash: randomUUID(), summary: { ...r.result.summary } }, h.db);
  await appendImportRecords(userId, importId, { records: JSON.parse(JSON.stringify(r.result.records)), productId: null }, h.db);
  await finishImport(userId, importId, h.db, { refresh: false });
  return r.result;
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

describe("orders and fulfilment", () => {
  let a: string;
  let b: string;
  let productId: string;
  beforeAll(async () => {
    a = await newUser("orders-a@example.com");
    b = await newUser("orders-b@example.com");
    await h.db.insert(schema.userSettings).values({ userId: a, settings: { fees: { postageCostPerOrder: 1.2 } } }).onConflictDoUpdate({ target: schema.userSettings.userId, set: { settings: { fees: { postageCostPerOrder: 1.2 } } } });
    productId = (await capture(a, "amazon-status-extension.html", "https://www.amazon.co.uk/dp/B0STATUS41", { createProduct: true })).product!.id;
    await importCsv(a, [
      "Supplier,Title,Supplier SKU,Price,Postage,Stock,Delivery,Brand,Model,EAN,MOQ,Supplier type,Dropship",
      "UK Electrical Wholesale,STATUS 4 Way Socket Extension Lead 1m White 4WS1M20,UKW-4WS1M20,2.10,0.40,In stock,2-3 days,STATUS,4WS1M20,5012345678900,12,Wholesaler,No",
    ].join("\n"), "wholesale.csv");
    const result = await importCsv(a, [
      '"Sales record number","Order number","Buyer username","Buyer name","Buyer email","Post to address 1","Post to postcode","Item number","Item title","Custom label","Quantity","Sold for","Postage and packaging","Total price","Sale date","Dispatched on date","Tracking number"',
      `"2001","11-22222-33333","real_buyer","Real Buyer","buyer@example.com","1 Real Street","AB1 2CD","1234567890","STATUS 4 Way Extension Lead 1m","B0STATUS41","2","£9.99","£0.00","£19.98","${ebayDate(1)}","",""`,
      `"2002","11-22222-44444","other_buyer","Other Buyer","other@example.com","2 Real Street","AB1 2CE","1234567890","STATUS 4 Way Extension Lead 1m","B0STATUS41","1","£9.99","£0.00","£9.99","${ebayDate(3)}","${ebayDate(2)}","TT999GB"`,
      `"2003","11-22222-55555","old_buyer","Old Buyer","old@example.com","3 Real Street","AB1 2CF","1234567890","STATUS 4 Way Extension Lead 1m","B0STATUS41","1","£9.99","£0.00","£9.99","${ebayDate(40)}","",""`,
    ].join("\n"), "orders.csv");
    expect(result.kind).toBe("seller_hub_orders");
  }, 90_000);

  it("stores the sales record number and dispatch date — never the eBay order number or buyer details", async () => {
    const rows = await h.db.select().from(schema.ownSales).where(eq(schema.ownSales.userId, a));
    expect(rows.map((r) => r.orderRef).sort()).toEqual(["Sales record 2001", "Sales record 2002", "Sales record 2003"]);
    expect(rows.find((r) => r.orderRef === "Sales record 2002")!.dispatchedAt).not.toBeNull();
    expect(rows.every((r) => r.productId === productId)).toBe(true);
    const all = JSON.stringify(rows);
    for (const pii of ["Real Buyer", "buyer@example.com", "1 Real Street", "AB1 2CD", "real_buyer", "TT999GB", "11-22222-33333"]) expect(all).not.toContain(pii);
  });

  it("each order shows its sources (wholesale allowed, Amazon refused), states and economics", async () => {
    const { orders } = await listOrders(a, { db: h.db, now: NOW });
    expect(orders).toHaveLength(3);
    const fresh = orders.find((o) => o.order.orderRef === "Sales record 2001")!;
    expect(fresh.plan).toEqual(expect.objectContaining({ state: "new", needsAction: true, historical: false }));
    const w = fresh.plan.sources.find((s) => s.source.supplier === "UK Electrical Wholesale")!;
    expect(w).toEqual(expect.objectContaining({ kind: "wholesale", allowed: true }));
    const amz = fresh.plan.sources.find((s) => s.kind === "retail")!;
    expect(amz.allowed).toBe(false);
    expect(fresh.plan.best?.source.supplier).toBe("UK Electrical Wholesale");
    expect(fresh.plan.economics.revenue).toBe(19.98);
    expect(fresh.plan.economics.supplierCost).toBe(4.6);
    expect(fresh.plan.economics.profit).not.toBeNull();
    expect(orders.find((o) => o.order.orderRef === "Sales record 2002")!.plan).toEqual(expect.objectContaining({ state: "dispatched", stateFrom: "report" }));
    expect(orders.find((o) => o.order.orderRef === "Sales record 2003")!.plan.historical).toBe(true);
  });

  it("the unfulfilled order is in the action queue until progress is recorded; retailers are refused", async () => {
    const before = await getActionQueue(a, { db: h.db, now: NOW });
    const act = before.actions.find((x) => x.kind === "order")!;
    expect(act.label).toBe("ORDER ACTION REQUIRED");
    expect(before.actions.filter((x) => x.kind === "order")).toHaveLength(1); // dispatched and historical orders aren't to-dos
    const { orders } = await listOrders(a, { db: h.db, now: NOW });
    const saleId = orders.find((o) => o.order.orderRef === "Sales record 2001")!.order.id;
    await expect(updateFulfilment(a, { saleId, to: "ordered", method: "supplier_to_buyer", supplier: "Amazon" }, { db: h.db, now: NOW })).rejects.toThrow(/another retailer/);
    await updateFulfilment(a, { saleId, to: "ordered", method: "supplier_to_me", supplier: "UK Electrical Wholesale", supplierRef: "PO-77", supplierCost: 5 }, { db: h.db, now: NOW });
    const after = await listOrders(a, { db: h.db, now: NOW });
    const o = after.orders.find((x) => x.order.id === saleId)!;
    expect(o.plan.state).toBe("ordered");
    expect(o.plan.economics.supplierBasis).toMatch(/ACTUAL/);
    expect(o.plan.economics.supplierCost).toBe(5);
    expect((await getActionQueue(a, { db: h.db, now: NOW })).actions.filter((x) => x.kind === "order")).toHaveLength(0);
    await expect(updateFulfilment(a, { saleId, to: "new" }, { db: h.db, now: NOW })).rejects.toThrow(/Can't move/);
    await updateFulfilment(a, { saleId, to: "dispatched" }, { db: h.db, now: NOW });
    await updateFulfilment(a, { saleId, to: "delivered" }, { db: h.db, now: NOW });
    const [rec] = await h.db.select().from(schema.orderFulfilments).where(eq(schema.orderFulfilments.saleId, saleId));
    expect((rec.events as Array<{ state: string }>).map((e) => e.state)).toEqual(["ordered", "dispatched", "delivered"]);
  });

  it("account isolation", async () => {
    expect((await listOrders(b, { db: h.db, now: NOW })).orders).toEqual([]);
    const [mine] = await h.db.select().from(schema.ownSales).where(eq(schema.ownSales.userId, a)).limit(1);
    await expect(updateFulfilment(b, { saleId: mine.id, to: "cancelled" }, { db: h.db, now: NOW })).rejects.toThrow(/not found/i);
  });
});
