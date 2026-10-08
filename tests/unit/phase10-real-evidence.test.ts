import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
const h = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock("@/lib/db/client", async (original) => ({ ...await original<typeof import("@/lib/db/client")>(), getDb: async () => h.db }));
import { schema } from "@/lib/db/client";
import { createTestDb } from "../helpers/test-db";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { buildCaptureRequest } from "@/lib/ingestion/companion";
import { captureRecord } from "@/lib/services/ingestion/import-service";
import { analyseForUser, persistAnalysis } from "@/lib/services/analysis-service";
import { getHistory } from "@/lib/services/reports-service";
import { getUserContext } from "@/lib/services/settings-service";
import { addDrafts, listDrafts, updateDraft, draftHistory, exportDrafts, removeDrafts } from "@/lib/services/listings/draft-service";
import { assessDraft, type ListingDraftRecord } from "@/lib/listings/drafts";
import { storedDiscovery } from "@/lib/services/intelligence/discovery-service";
import { filterDiscovery } from "@/lib/intelligence/discovery";
import { demoAnalysis } from "../helpers/analysis-fixture";
import { loadCatalog } from "@/lib/services/analyst/tools";
import { askAnalyst } from "@/lib/services/analyst/engine";
import { runMultiAgent } from "@/lib/services/agents/engine";

let close: () => Promise<void>; let a: string; let b: string; let productId: string; let draft: ListingDraftRecord;
beforeAll(async () => {
  vi.stubEnv("DATA_MODE", "live"); vi.stubEnv("ALLOW_DEMO_DATA", "false");
  for (const name of ["EBAY_CLIENT_ID", "EBAY_CLIENT_SECRET", "KEEPA_API_KEY", "AMAZON_CREATORS_CREDENTIAL_ID", "AMAZON_CREATORS_CREDENTIAL_SECRET", "OPENAI_API_KEY"]) vi.stubEnv(name, "");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("No network permitted in this regression"); }));
  const t = await createTestDb(); h.db = t.db; close = t.close;
  const users = await h.db.insert(schema.users).values([{ email: "phase10-a@example.com" }, { email: "phase10-b@example.com" }]).returning(); [a, b] = users.map((u) => u.id);
});
afterAll(async () => { await close(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("normal operation without any marketplace or reasoning provider", () => {
  it("saves a product URL with null prices and sales instead of demo or an error", async () => {
    const r = await analyseForUser(await getUserContext(a), { url: "https://www.amazon.co.uk/dp/B0TESTNEW1" }, { recordUsage: false });
    expect(r.mode).toBe("live"); expect(r.result.isDemo).toBe(false); expect(r.result.product.source).toBe("unavailable");
    expect(r.result.product.price.value).toBeNull(); expect(r.result.listings).toEqual([]); expect(r.result.verdict.code).toBe("INSUFFICIENT_DATA");
    expect(r.result.scores.competition.score).toBeNull();
    expect(r.warnings.join(" ")).toContain("NO DATA YET");
  });
  it("analyses stored supplier evidence without any network call", async () => {
    const capture = await captureRecord(a, buildCaptureRequest("supplier_products", { supplier: "Test supplier", title: "Steel Desktop Pen Holder", supplierRef: "B0TESTCAP1", productUrl: "https://www.amazon.co.uk/dp/B0TESTCAP1", price: "8.50", postage: "0", stock: "In stock" }), h.db);
    productId = capture.createdProducts[0].id;
    const r = await analyseForUser(await getUserContext(a), { url: "B0TESTCAP1" }, { recordUsage: false });
    expect(r.productId).toBe(productId); expect(r.result.product.price.value).toBe(8.5); expect(r.result.product.source).toBe("supplier_observation");
    expect(r.result.isDemo).toBe(false); expect(fetch).not.toHaveBeenCalled();
  });
  it("excludes archived demo products from reports, discovery and the analyst catalogue", async () => {
    const result = await demoAnalysis("B0DEMO0002", DEFAULT_SETTINGS);
    const saved = await persistAnalysis(h.db, a, result.product, result, { sales: new Map(), settings: DEFAULT_SETTINGS });
    expect((await getHistory(a)).flatMap((g) => g.items).some((r) => r.productId === saved.productId)).toBe(false);
    expect((await storedDiscovery(a, h.db)).some((r) => r.id === saved.productId)).toBe(false);
    expect((await loadCatalog(h.db, a, new Date())).products.some((r) => r.productId === saved.productId)).toBe(false);
    await expect(addDrafts(a, { references: [saved.productId] }, h.db)).rejects.toThrow();
  });
  it("uses imported Product Research while keeping query-level provenance", async () => {
    await captureRecord(a, buildCaptureRequest("product_research", { query: "steel desktop pen holder", period: "Last 90 days", totalSold: "180", avgSoldPrice: "19.99", sellerCount: "8", sellThrough: "50%" }, { productId }), h.db);
    const item = (await storedDiscovery(a, h.db)).find((r) => r.id === productId)!;
    expect(item.soldPerDay).toBe(2); expect(item.velocityBasis).toContain("not exact-product sales");
    expect(item.provenance).toContain("EBAY_PRODUCT_RESEARCH");
    expect(filterDiscovery([item], { minVelocity: 3 })).toHaveLength(0);
  });
  it("missing discovery values never pass a numeric filter as zero", async () => {
    const item = (await storedDiscovery(a, h.db)).find((r) => r.price === null)!;
    expect(item).toBeDefined(); expect(filterDiscovery([item], { minPrice: 0 })).toEqual([]); expect(item.opportunity).toBeNull();
  });
  it("Analyst and ARBITRA CORE work with stored evidence and no OpenAI", async () => {
    const answer = await askAnalyst(a, { question: "What evidence is missing for the steel desktop pen holder?", productIds: [productId] }, { db: h.db });
    expect(answer.answer.demo).toBe("none"); expect(answer.answer.evidence.length).toBeGreaterThan(0);
    const run = await runMultiAgent(a, { objective: "Should I sell the steel desktop pen holder?", productIds: [productId] }, { db: h.db });
    expect(run.result.evidence.length).toBeGreaterThan(0); expect(run.result.evidence.some((e) => e.provenance === "DEMO")).toBe(false);
  });
});

describe("persistent private listing drafts", () => {
  it("creates multiple drafts from stored evidence and unresolved URLs", async () => {
    const rows = await addDrafts(a, { references: [productId, "https://supplier.example.com/unknown"] }, h.db);
    [draft] = rows; expect(rows).toHaveLength(2); expect(draft.source.provenance).toBe("supplier_observation");
    expect(rows[1].edit.title).toBe(""); expect(rows[1].edit.supplierPrice).toBeNull(); expect(rows[1].edit.quantity).toBeNull();
    expect((await listDrafts(a, h.db))).toHaveLength(2); expect(await listDrafts(b, h.db)).toEqual([]);
  });
  it("saves edits and immutable revisions, rejects stale overwrites", async () => {
    const original = draft;
    draft = await updateDraft(a, { id: draft.id, revision: draft.revision, edit: { ...draft.edit, notes: "Check stock before listing" } }, h.db);
    expect(draft.revision).toBe(2); expect((await draftHistory(a, draft.id, h.db)).map((r) => r.revision)).toEqual([2,1]);
    await expect(updateDraft(a, { id: original.id, revision: original.revision, edit: original.edit }, h.db)).rejects.toThrow(/another tab/);
  });
  it("blocks unsupported specifications, claims and unlicensed images", () => {
    const result = assessDraft(draft.source, { ...draft.edit, title: "Waterproof 500ml Pen Holder", itemSpecifics: { Material: "Titanium" }, imageUrls: ["https://example.com/image.jpg"] }, DEFAULT_SETTINGS.fees);
    expect(result.blocks.join(" ")).toMatch(/Unsupported claims/); expect(result.blocks.join(" ")).toMatch(/measurement/); expect(result.blocks.join(" ")).toMatch(/Unverified item specifics/); expect(result.blocks.join(" ")).toMatch(/permission/);
  });
  it("approval and export require verified fields; unknown costs remain unavailable", async () => {
    await expect(exportDrafts(a, { ids: [draft.id] }, h.db)).rejects.toThrow(/approve/);
    const edit = { ...draft.edit, title: "Steel Desktop Pen Holder", description: "Steel Desktop Pen Holder", category: "Desk Accessories", condition: "New", quantity: 2, handlingDays: 2, salePrice: 19.99, notes: "=SUM(1,2)" };
    expect(assessDraft(draft.source, edit, DEFAULT_SETTINGS.fees).profit).toBeNull();
    draft = await updateDraft(a, { id: draft.id, revision: draft.revision, edit, approve: true }, h.db);
    const out = await exportDrafts(a, { ids: [draft.id] }, h.db); expect(out.count).toBe(1); expect(out.csv).toContain("supplier_observation"); expect(out.csv).toContain("'=SUM(1,2)");
  });
  it("cross-user read, update, export, history and deletion cannot access a draft", async () => {
    await expect(updateDraft(b, { id: draft.id, revision: draft.revision, edit: draft.edit }, h.db)).rejects.toThrow(/not found/);
    await expect(draftHistory(b, draft.id, h.db)).rejects.toThrow(/not found/);
    await expect(exportDrafts(b, { ids: [draft.id] }, h.db)).rejects.toThrow(/not found/);
    expect(await removeDrafts(b, { ids: [draft.id] }, h.db)).toEqual({ removed: 0 });
  });
  it("changing an approved draft revokes approval and retains prior snapshots", async () => {
    draft = await updateDraft(a, { id: draft.id, revision: draft.revision, edit: { ...draft.edit, salePrice: 20.99 } }, h.db);
    expect(draft.status).toBe("draft"); expect(await draftHistory(a, draft.id, h.db)).toHaveLength(4);
  });
  it("both new tables enable RLS and owner deletion cascades history", async () => {
    const r = await h.db.execute(sql`select relrowsecurity from pg_class where relname in ('listing_drafts','listing_draft_revisions')`);
    expect((r as unknown as { rows: Array<{ relrowsecurity: boolean }> }).rows.every((row) => row.relrowsecurity)).toBe(true);
    expect(await removeDrafts(a, { ids: [draft.id] }, h.db)).toEqual({ removed: 1 });
    await expect(draftHistory(a, draft.id, h.db)).rejects.toThrow(/not found/);
  });
});
