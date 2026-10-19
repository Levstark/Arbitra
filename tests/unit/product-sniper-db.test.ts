import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseHTML } from "linkedom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { schema, type Db } from "@/lib/db/client";
import { extractCapture } from "@/lib/companion/adapters";
import { processTable } from "@/lib/ingestion/pipeline";
import { parseDelimited } from "@/lib/ingestion/text";
import { createTestDb } from "../helpers/test-db";
import { fillDates } from "./market-capture.test";

/**
 * Product Sniper on real storage: a captured product that sells on eBay, a wholesale price list
 * imported as CSV (EAN, MOQ, supplier type, dropship), identity classes, delivered economics,
 * the recommended price, substitutes and account isolation.
 */

const h = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock("@/lib/db/client", async (importOriginal) => ({ ...(await importOriginal<object>()), getDb: async () => h.db }));
vi.mock("@/lib/auth/session", async (importOriginal) => ({ ...(await importOriginal<object>()), getCurrentUser: async () => null }));

const { processBrowserCapture } = await import("@/lib/services/companion/capture-service");
const { appendImportRecords, beginImport, finishImport } = await import("@/lib/services/ingestion/import-service");
const { getSniperView, loadSupplierOffers } = await import("@/lib/services/supplier/sniper-service");

const NOW = new Date();
const AMAZON = "https://www.amazon.co.uk/dp/B0STATUS41";
const SOLD = "https://www.ebay.co.uk/sch/i.html?_nkw=STATUS+4+Way+Socket+Extension+Lead&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240";
const ACTIVE = "https://www.ebay.co.uk/sch/i.html?_nkw=STATUS+4+Way+Socket+Extension+Lead&_ipg=240";
let close: () => Promise<void>;

const fx = (name: string) => fillDates(readFileSync(join(process.cwd(), "tests/fixtures/companion", name), "utf8"), NOW);
async function capture(userId: string, file: string, url: string, options: Record<string, unknown> = {}) {
  const r = extractCapture(parseHTML(fx(file)).document as unknown as Document, url, { now: NOW });
  if (!r.ok) throw new Error(r.reason);
  const { adapter, ...rest } = r.draft;
  return processBrowserCapture(userId, { contractVersion: 1, userInitiated: true, captureId: randomUUID(), ...rest, capturedAt: NOW.toISOString(), adapter: { id: adapter.id, version: adapter.version }, options }, { now: NOW, db: h.db });
}
async function importCsv(userId: string, csv: string) {
  const r = processTable(parseDelimited(csv), { fileName: "wholesale.csv", sourceType: "csv", now: NOW, defaultCurrency: "GBP", marketplace: "EBAY_GB" });
  if (!r.ok) throw new Error(r.error);
  const { importId } = await beginImport(userId, { kind: r.result.kind, sourceType: "csv", fileName: "wholesale.csv", fileHash: randomUUID(), summary: { ...r.result.summary } }, h.db);
  await appendImportRecords(userId, importId, { records: JSON.parse(JSON.stringify(r.result.records)), productId: null }, h.db);
  await finishImport(userId, importId, h.db, { refresh: false });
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

describe("Product Sniper — wholesale price list against a product that sells", () => {
  let a: string;
  let b: string;
  let productId: string;
  beforeAll(async () => {
    a = await newUser("sniper-a@example.com");
    b = await newUser("sniper-b@example.com");
    productId = (await capture(a, "amazon-status-extension.html", AMAZON, { createProduct: true })).product!.id;
    await capture(a, "ebay-status-sold.html", SOLD, { productId });
    await capture(a, "ebay-status-active.html", ACTIVE, { productId });
    await h.db.insert(schema.userSettings).values({ userId: a, settings: { fees: { postageCostPerOrder: 1.2 } } }).onConflictDoUpdate({ target: schema.userSettings.userId, set: { settings: { fees: { postageCostPerOrder: 1.2 } } } });
    await importCsv(a, [
      "Supplier,Title,Supplier SKU,Price,Postage,Stock,Delivery,Brand,Model,EAN,MOQ,Supplier type,Dropship",
      "UK Electrical Wholesale,STATUS 4 Way Socket Extension Lead 1m White 4WS1M20,UKW-4WS1M20,2.10,0.40,In stock,2-3 days,STATUS,4WS1M20,5012345678900,12,Wholesaler,No",
      "Trade Distributor,STATUS 4 Way Extension Lead 1m White,TD-881,2.30,,In stock,3 days,STATUS,,,,Distributor,Yes",
      "UK Electrical Wholesale,STATUS 4 Way Extension Lead 5m White 4WS5M20,UKW-4WS5M20,3.90,0.40,In stock,2-3 days,STATUS,4WS5M20,,12,Wholesaler,No",
      "Budget Imports,Masterplug 4 Socket Extension Lead 1m White,BI-MP4,1.70,0.30,In stock,5 days,Masterplug,SRG4110N,,24,Wholesaler,Yes",
    ].join("\n"));
    await importCsv(b, ["Supplier,Title,Price,Postage,Stock,Brand,Model", "Other Account Supplier,STATUS 4 Way Socket Extension Lead 1m White 4WS1M20,1.00,0,In stock,STATUS,4WS1M20"].join("\n"));
  }, 90_000);

  it("stores wholesale facts exactly as the file stated them", async () => {
    const offers = await loadSupplierOffers(h.db, a, NOW);
    const ukw = offers.find((o) => o.ref === "UKW-4WS1M20")!;
    expect(ukw).toMatchObject({ gtin: "5012345678900", model: "4WS1M20", moq: 12, supplierType: "wholesaler", dropship: false, origin: "import", postage: 0.4 });
    expect(offers.find((o) => o.ref === "TD-881")).toMatchObject({ postage: null, gtin: null, dropship: true });
  });

  it("finds the identical offer by identifier, costs it delivered and recommends a price within the market", async () => {
    const view = (await getSniperView(a, productId, { db: h.db, now: NOW }))!;
    expect(view.target.typicalSold).not.toBeNull();
    const best = view.result.best!;
    expect(best.offer.ref).toBe("UKW-4WS1M20");
    expect(best.cls).toBe("IDENTICAL");
    expect(best.economics.deliveredCost).toBe(2.5);
    expect(best.economics.profit).not.toBeNull();
    expect(view.result.recommendation.price).not.toBeNull();
    // the title-only offer is never identical, and with no delivery cost it gets no profit figure
    const td = [...view.result.sources, ...view.result.substitutes].find((r) => r.offer.ref === "TD-881");
    expect(td).toBeDefined();
    expect(td!.cls).not.toBe("IDENTICAL");
    expect(td!.economics.profit).toBeNull();
  });

  it("lists other models and brands only as substitutes, never as the product", async () => {
    const view = (await getSniperView(a, productId, { db: h.db, now: NOW }))!;
    expect(view.result.sources.map((r) => r.offer.ref)).not.toContain("UKW-4WS5M20");
    expect(view.result.sources.map((r) => r.offer.ref)).not.toContain("BI-MP4");
    const sub = view.result.substitutes.find((r) => r.offer.ref === "BI-MP4");
    expect(sub?.cls).toBe("SUBSTITUTE");
    expect(sub!.saving).toBeGreaterThan(0);
    expect(sub!.match.differences.length).toBeGreaterThan(0);
  });

  it("account isolation: another account's supplier offers and products are never used or shown", async () => {
    const view = (await getSniperView(a, productId, { db: h.db, now: NOW }))!;
    expect([...view.result.sources, ...view.result.substitutes].some((r) => r.offer.supplier === "Other Account Supplier")).toBe(false);
    expect(await getSniperView(b, productId, { db: h.db, now: NOW })).toBeNull();
    expect((await loadSupplierOffers(h.db, b, NOW)).every((o) => o.supplier === "Other Account Supplier")).toBe(true);
  });
});
