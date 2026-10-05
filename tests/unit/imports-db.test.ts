import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schema, type Db } from "@/lib/db/client";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { buildCaptureRequest } from "@/lib/ingestion/companion";
import { processTable } from "@/lib/ingestion/pipeline";
import { parseDelimited } from "@/lib/ingestion/text";
import { appendImportRecords, beginImport, captureRecord, deleteImport, finishImport, getOwnBusiness, listImports, queryMatchesTitle } from "@/lib/services/ingestion/import-service";
import { loadImportedEvidence } from "@/lib/services/ingestion/evidence-service";
import { getPulseItems, getProductIntelligence } from "@/lib/services/intelligence/intelligence-service";
import { loadProductObservations, loadSignals } from "@/lib/services/intelligence/observation-service";
import type { AnalysisResult } from "@/lib/domain/analysis";
import { demoAnalysis } from "../helpers/analysis-fixture";
import { createTestDb } from "../helpers/test-db";

/**
 * Real Data Ingestion end to end on an in-memory Postgres: captures create real products,
 * imports persist with provenance, duplicates are detected across imports, intelligence and
 * signals refresh after an import, buyer data never reaches the database, demo products never
 * absorb imported values, and users can't touch each other's imports.
 */

let db: Db;
let close: () => Promise<void>;
let userId: string;
let otherUserId: string;
let captureProductId: string;
let demoProductId: string;

const fx = (name: string) => readFileSync(join(process.cwd(), "tests/fixtures/ingestion", name), "utf8");
const PII = ["buyer.one@example.com", "Test Buyer One", "test_buyer_one", "07700 900001", "1 Example Street", "TE1 1ST", "TT123456789GB", "Please leave by the door"];

async function importFile(uid: string, file: string, opts: { productId?: string } = {}) {
  const now = new Date();
  const r = processTable(parseDelimited(fx(file)), { fileName: file, sourceType: "csv", now, defaultCurrency: "GBP", marketplace: "EBAY_GB" });
  if (!r.ok) throw new Error(r.error);
  const p = r.result;
  const { importId } = await beginImport(uid, { kind: p.kind, sourceType: "csv", fileName: file, fileHash: "abc123", summary: { ...p.summary } }, db);
  const appended = await appendImportRecords(uid, importId, { records: JSON.parse(JSON.stringify(p.records)), productId: opts.productId ?? null }, db);
  const outcome = await finishImport(uid, importId, db);
  return { importId, appended, outcome, processed: p };
}

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  const [u] = await db.insert(schema.users).values({ email: "imports@example.com", authProvider: "local" }).returning();
  const [o] = await db.insert(schema.users).values({ email: "imports-other@example.com", authProvider: "local" }).returning();
  userId = u.id;
  otherUserId = o.id;
  // a demo product with a stored demo analysis
  const [p] = await db.insert(schema.products).values({ userId, sourceMarketplace: "AMAZON_UK", sourceUrl: "https://www.amazon.co.uk/dp/B0DEMO0002", sourceProductId: "B0DEMO0002", title: "Breezo Portable Desk Fan", dataSource: "demo", isDemo: true }).returning();
  demoProductId = p.id;
  const r: AnalysisResult = await demoAnalysis("B0DEMO0002", DEFAULT_SETTINGS, new Date());
  await db.insert(schema.productAnalysis).values({ productId: demoProductId, userId, verdict: r.verdict.code, dataConfidence: r.dataConfidence.score, opportunityScore: r.opportunity, isDemo: true, result: r, calculatedAt: new Date(r.calculatedAt) });
});
afterAll(async () => close());

describe("supplier capture → real (non-demo) product", () => {
  it("creates a product, an analysis and an observation from a user-initiated capture", async () => {
    const out = await captureRecord(
      userId,
      buildCaptureRequest("supplier_products", { supplier: "Amazon UK", title: "Stainless Steel Pet Water Fountain 2L Quiet Pump", supplierRef: "B0TESTCAP1", productUrl: "https://www.amazon.co.uk/dp/B0TESTCAP1", price: "12.50", postage: "0", stock: "In stock", delivery: "2-3 days" }),
      db,
    );
    expect(out.rowsImported).toBe(1);
    expect(out.createdProducts).toHaveLength(1);
    captureProductId = out.createdProducts[0].id;
    const [prod] = await db.select().from(schema.products).where(eq(schema.products.id, captureProductId));
    expect(prod.isDemo).toBe(false);
    expect(prod.dataSource).toBe("supplier_observation");
    const obs = await loadProductObservations(db, userId, captureProductId);
    expect(obs).toHaveLength(1);
    expect(obs[0].isDemo).toBe(false);
    expect(obs[0].evidenceSources).toContain("SUPPLIER_OBSERVATION");
    const [supplierRow] = await db.select().from(schema.supplierObservations).where(eq(schema.supplierObservations.productId, captureProductId));
    expect(supplierRow.provenance).toMatchObject({ source: "supplier_observation", sourceType: "manual", historical: true });
  });

  it("rejects captures that aren't user-initiated", async () => {
    await expect(captureRecord(userId, { ...buildCaptureRequest("supplier_products", { supplier: "X", title: "Y", price: "1" }), userInitiated: false }, db)).rejects.toThrow();
  });
});

describe("Product Research capture → intelligence refresh + signals", () => {
  it("adds a NEW import observation with research evidence and scores the product", async () => {
    const before = (await loadProductObservations(db, userId, captureProductId)).length;
    const out = await captureRecord(userId, buildCaptureRequest("product_research", { query: "pet water fountain 2l", period: "Last 90 days", avgSoldPrice: "27.99", sellThrough: "62%", totalSold: "540", sellerCount: "38", trend: "up" }, { productId: captureProductId }), db);
    expect(out.affectedProducts.find((p) => p.id === captureProductId)?.refreshed).toBe(true);
    const obs = await loadProductObservations(db, userId, captureProductId);
    expect(obs.length).toBe(before + 1); // never overwritten
    const last = obs[obs.length - 1];
    expect(last.trigger).toBe("import");
    expect(last.salesEvidence).toBe("research");
    expect(last.sellThroughPct).toBe(62);
    expect(last.researchSellerCount).toBe(38);
    expect(last.opportunityScore).not.toBeNull();
    const [row] = await db.select().from(schema.marketResearchObservations).where(eq(schema.marketResearchObservations.productId, captureProductId));
    expect(row.provenanceLabel).toBe("EBAY_PRODUCT_RESEARCH_USER_SUPPLIED");
  });

  it("a later capture with lower sell-through raises a SELL_THROUGH_DROP signal", async () => {
    await captureRecord(userId, buildCaptureRequest("product_research", { query: "pet water fountain 2l", period: "Last 90 days", avgSoldPrice: "26.50", sellThrough: "35%", totalSold: "300", sellerCount: "52" }, { productId: captureProductId }), db);
    const signals = await loadSignals(db, userId, { productId: captureProductId });
    expect(signals.some((s) => s.type === "SELL_THROUGH_DROP")).toBe(true);
  });

  it("product intelligence and Market Pulse use the imported evidence", async () => {
    const ev = await loadImportedEvidence(db, userId, captureProductId);
    expect(ev?.research?.sellThroughPct).toBe(35);
    expect(ev?.supplier?.price).toBe(12.5);
    const [latest] = await db.select({ result: schema.productAnalysis.result }).from(schema.productAnalysis).where(eq(schema.productAnalysis.productId, captureProductId));
    const pi = await getProductIntelligence(userId, captureProductId, latest.result as AnalysisResult, db);
    expect(pi.intel.importedEvidence.applied).toBe(true);
    expect(pi.intel.evidenceBadges).toEqual(expect.arrayContaining(["EBAY_PRODUCT_RESEARCH", "SUPPLIER_OBSERVATION"]));
    const pulse = await getPulseItems(userId, db);
    const item = pulse.find((p) => p.productId === captureProductId)!;
    expect(item.isDemo).toBe(false);
    expect(item.uniqueSellers).toBe(52);
    expect(item.sellThroughPct).toBe(35);
  });
});

describe("Seller Hub orders import", () => {
  let firstImportId: string;

  it("persists own sales with provenance and no buyer personal data", async () => {
    const { importId, appended, outcome } = await importFile(userId, "seller-hub-orders.csv");
    firstImportId = importId;
    expect(appended.inserted).toBeGreaterThan(0);
    expect(outcome.status).toBe("completed");
    expect(outcome.piiColumnsRemoved.length).toBeGreaterThan(0);
    const rows = await db.select().from(schema.ownSales).where(eq(schema.ownSales.userId, userId));
    expect(rows.length).toBe(appended.inserted);
    const dump = JSON.stringify(rows) + JSON.stringify(await db.select().from(schema.dataImports));
    for (const p of PII) expect(dump, p).not.toContain(p);
    expect(rows[0].provenance).toMatchObject({ source: "seller_hub", historical: true });
  });

  it("re-importing the same report inserts nothing (duplicates across imports)", async () => {
    const { appended } = await importFile(userId, "seller-hub-orders.csv");
    expect(appended.inserted).toBe(0);
    expect(appended.duplicates).toBeGreaterThan(0);
  });

  it("own business intelligence is computed from the stored sales", async () => {
    const ob = await getOwnBusiness(userId, db);
    expect(ob.hasData).toBe(true);
    expect(ob.label).toBe("OWN STORE VERIFIED DATA");
    expect(ob.totals.units).toBeGreaterThan(0);
    expect(ob.totals.revenue).toBeGreaterThan(0);
    expect(ob.products.length).toBeGreaterThan(1); // grouped per item, item numbers kept
    expect(ob.products.every((p) => p.itemId === null || /^\d+$/.test(p.itemId))).toBe(true);
  });

  it("import history lists the imports; deleting one removes its records", async () => {
    const list = await listImports(userId, 50, db);
    expect(list.length).toBeGreaterThanOrEqual(4);
    expect(list.some((i) => i.importId === firstImportId)).toBe(true);
    await deleteImport(userId, firstImportId, db);
    const rows = await db.select().from(schema.ownSales).where(eq(schema.ownSales.importId, firstImportId));
    expect(rows).toHaveLength(0);
  });
});

describe("demo products and isolation", () => {
  it("imported evidence linked to a demo product is stored but never combined", async () => {
    const before = (await loadProductObservations(db, userId, demoProductId)).length;
    const out = await captureRecord(userId, buildCaptureRequest("product_research", { query: "portable desk fan", avgSoldPrice: "19.99", sellThrough: "48%", sellerCount: "70" }, { productId: demoProductId }), db);
    expect(out.affectedProducts.find((p) => p.id === demoProductId)?.refreshed).toBe(false);
    expect(out.issues.some((i) => i.code === "DEMO_PRODUCT")).toBe(true);
    expect((await loadProductObservations(db, userId, demoProductId)).length).toBe(before);
  });

  it("another user can't read, append to or delete someone else's import", async () => {
    const [mine] = await listImports(userId, 1, db);
    expect(await listImports(otherUserId, 50, db)).toEqual([]);
    await expect(appendImportRecords(otherUserId, mine.importId, { records: [{}] }, db)).rejects.toThrow(/not found/i);
    await expect(deleteImport(otherUserId, mine.importId, db)).rejects.toThrow(/not found/i);
    await expect(captureRecord(otherUserId, buildCaptureRequest("product_research", { query: "x y", sellThrough: "10%" }, { productId: captureProductId }), db)).rejects.toThrow(/not found/i);
  });

  it("matches research queries to product titles only when every word matches", () => {
    expect(queryMatchesTitle("pet water fountain", "Stainless Steel Pet Water Fountain 2L")).toBe(true);
    expect(queryMatchesTitle("pet fountain filter", "Stainless Steel Pet Water Fountain 2L")).toBe(false);
    expect(queryMatchesTitle("fountain", "Pet Water Fountain")).toBe(false); // single words are too vague
  });
});

describe("duplicate detection respects the linked product", () => {
  it("the same Product Research figures linked to a different product are a new observation", async () => {
    const fields = { query: "ceramic dog bowl", period: "Last 30 days", avgSoldPrice: "14.99", sellThrough: "40%", totalSold: "120", sellerCount: "25" };
    const a = await captureRecord(userId, buildCaptureRequest("product_research", fields, { productId: captureProductId }), db);
    expect(a.rowsImported).toBe(1);
    const again = await captureRecord(userId, buildCaptureRequest("product_research", fields, { productId: captureProductId }), db);
    expect(again.duplicates).toBe(1); // same product, same figures, same day → duplicate
    const other = await captureRecord(userId, buildCaptureRequest("product_research", fields, { productId: demoProductId }), db);
    expect(other.rowsImported).toBe(1); // deliberately linked elsewhere → kept
  });
});
