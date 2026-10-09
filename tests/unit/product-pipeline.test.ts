import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
const h = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock("@/lib/db/client", async (original) => ({ ...await original<typeof import("@/lib/db/client")>(), getDb: async () => h.db }));
import { schema } from "@/lib/db/client";
import { createTestDb } from "../helpers/test-db";
import { analyseForUser, refreshProduct } from "@/lib/services/analysis-service";
import { getUserContext } from "@/lib/services/settings-service";
import { processBrowserCapture } from "@/lib/services/companion/capture-service";
import { extractCapture } from "@/lib/companion/adapters";
import { captureRecord } from "@/lib/services/ingestion/import-service";
import { buildCaptureRequest } from "@/lib/ingestion/companion";
import { getProductIntelligence } from "@/lib/services/intelligence/intelligence-service";
import { addDrafts, updateDraft, listDrafts, exportDrafts } from "@/lib/services/listings/draft-service";
import { assessDraft, type ListingDraftRecord } from "@/lib/listings/drafts";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { manualProductSchema } from "@/lib/validation/schemas";
import { canonicalProductUrl, sameProduct } from "@/lib/domain/product-identity";
let close: () => Promise<void>, user: string, other: string, id: string, draft: ListingDraftRecord;
const url = "https://www.amazon.co.uk/PETLIBRO-Fountain/dp/B0PETLIB01/ref=sr_1_1?tag=aff-21";
function payload() {
  const doc = parseHTML(readFileSync("tests/fixtures/companion/amazon-product.html", "utf8")).document as unknown as Document;
  const captured = extractCapture(doc, url, { now: new Date() });
  if (!captured.ok) throw new Error(captured.reason);
  return { ...captured.draft, contractVersion: 1, userInitiated: true, captureId: randomUUID(), adapter: { id: captured.draft.adapter.id, version: captured.draft.adapter.version } };
}
beforeAll(async () => {
  vi.stubEnv("DATA_MODE", "live"); vi.stubEnv("ALLOW_DEMO_DATA", "false");
  for (const k of ["EBAY_CLIENT_ID","EBAY_CLIENT_SECRET","KEEPA_API_KEY","AMAZON_CREATORS_CREDENTIAL_ID","AMAZON_CREATORS_CREDENTIAL_SECRET","AMAZON_CREATORS_CLIENT_ID","AMAZON_CREATORS_CLIENT_SECRET","OPENAI_API_KEY"]) vi.stubEnv(k, "");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden"); }));
  const t = await createTestDb(); h.db = t.db; close = t.close;
  [user, other] = (await h.db.insert(schema.users).values([{email:"pipeline@example.com"},{email:"pipeline-other@example.com"}]).returning()).map(x=>x.id);
});
afterAll(async () => { await close(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe("URL to capture to listing, without marketplace APIs", () => {
  it("canonicalises Amazon aliases and ASINs", () => {
    expect(canonicalProductUrl(url)).toBe("https://www.amazon.co.uk/dp/B0PETLIB01");
    expect(sameProduct({sourceUrl:url,sourceProductId:"old",asin:null},"B0PETLIB01",null)).toBe(true);
  });
  it("URL-only has null product, competition and risk values, and research-required draft", async () => {
    const result = await analyseForUser(await getUserContext(user), {url}, {recordUsage:false}); id=result.productId;
    expect(result.result.product.asin).toBe("B0PETLIB01");expect(result.result.product.price.value).toBeNull();expect(result.result.product.reviewCount.value).toBeNull();expect(result.result.scores.risk.score).toBeNull();
    expect((await getProductIntelligence(user,id,result.result,h.db)).intel.scores.risk.score).toBeNull();
    const [empty] = await addDrafts(user,{references:[id]},h.db);expect(assessDraft(empty.source,empty.edit,DEFAULT_SETTINGS.fees).readiness).toBe("RESEARCH REQUIRED");
  });
  it("late Browser Companion capture refreshes the existing Amazon research ID", async () => {
    const body = payload(); const outcome=await processBrowserCapture(user,body,{db:h.db});
    expect(outcome.product?.id).toBe(id);expect(outcome.product?.created).toBe(false);expect(outcome.refreshed).toBe(true);
    const r=await refreshProduct(user,id);expect(r.productId).toBe(id);expect(r.result.product.title).toContain("PETLIBRO");expect(r.result.product.price.value).toBeGreaterThan(0);expect(r.result.product.features.length).toBeGreaterThan(0);expect(r.result.product.imageUrl).toBeTruthy();expect(r.result.isDemo).toBe(false);
    expect((await h.db.select().from(schema.products).where(eq(schema.products.userId,user))).length).toBe(1);
  });
  it("same ASIN and canonical URL automatically reuse the capture", async () => {
    for(const reference of ["B0PETLIB01","https://www.amazon.co.uk/gp/product/B0PETLIB01?ref=x"]){const r=await analyseForUser(await getUserContext(user),{url:reference},{recordUsage:false});expect(r.productId).toBe(id);expect(r.result.product.brand).toBeTruthy();}
    expect(fetch).not.toHaveBeenCalled();
  });
  it("capture before analysis also resolves without duplicate products", async () => {
    const outcome=await processBrowserCapture(other,payload(),{db:h.db});const r=await analyseForUser(await getUserContext(other),{url},{recordUsage:false});expect(r.productId).toBe(outcome.product?.id);expect(r.productId).not.toBe(id);
    expect((await h.db.select().from(schema.products).where(eq(schema.products.userId,other))).length).toBe(1);
  });
  it("matching supplier import updates URL-created records and preserves their identity",async()=>{
    const first=await analyseForUser(await getUserContext(user),{url:"B0PIPEIMP1"},{recordUsage:false});
    await captureRecord(user,buildCaptureRequest("supplier_products",{supplier:"Amazon",title:"Steel Desktop Pen Holder",productUrl:"https://www.amazon.co.uk/name/gp/product/B0PIPEIMP1?tag=x",price:"8.50",stock:"In stock"}),h.db);
    const r=await analyseForUser(await getUserContext(user),{url:"B0PIPEIMP1"},{recordUsage:false});expect(r.productId).toBe(first.productId);expect(r.result.product.price.value).toBe(8.5);expect(r.result.product.title).toBe("Steel Desktop Pen Holder");
  });
  it("Product Research links automatically by a unique product query and updates demand",async()=>{
    const r=await refreshProduct(user,id);
    const imported=await captureRecord(user,buildCaptureRequest("product_research",{query:r.result.product.title,period:"Last 90 days",totalSold:"180",avgSoldPrice:"39.99",sellerCount:"8",sellThrough:"50%"}),h.db);
    expect(imported.affectedProducts.map(p=>p.id)).toContain(id);
    const intel=await getProductIntelligence(user,id,r.result,h.db);expect(intel.evidence?.research?.sellerCount).toBe(8);expect(intel.intel.scores.demand.score).not.toBeNull();
  });
  it("generates factual title/description and imported price reference",async()=>{
    [draft]=await addDrafts(user,{references:[url]},h.db);expect(draft.source.productId).toBe(id);expect(draft.edit.title.length).toBeGreaterThan(0);expect(draft.edit.title.length).toBeLessThanOrEqual(80);expect(draft.edit.description).toContain("KNOWN FACTS");expect(draft.edit.description).toContain("UNAVAILABLE DETAILS");expect(draft.edit.supplierPrice).toBeGreaterThan(0);expect(draft.edit.salePrice).toBe(39.99);expect(draft.edit.imageUrls).toEqual([]);expect(draft.source.imageUrl).toBeTruthy();
  });
  it("saves, reopens and exports the reviewed factual listing",async()=>{
    draft=await updateDraft(user,{id:draft.id,revision:draft.revision,edit:{...draft.edit,category:"Pet Supplies",condition:"New",quantity:2,handlingDays:2},approve:true},h.db);
    const reopened=(await listDrafts(user,h.db)).find(x=>x.id===draft.id)!;expect(reopened.edit.description).toBe(draft.edit.description);expect((await exportDrafts(user,{ids:[draft.id]},h.db)).csv).toContain("PETLIBRO");
    expect(await listDrafts(other,h.db)).toEqual([]);
  });
  it("blank manual counts remain null and explicitly measured zero survives",()=>{
    const empty=manualProductSchema.parse({title:"Test product",price:"",rating:"",reviewCount:""});expect(empty.price).toBeNull();expect(empty.rating).toBeNull();expect(empty.reviewCount).toBeNull();
    const zero=manualProductSchema.parse({title:"Test product",price:0,rating:0,reviewCount:0});expect(zero.price).toBe(0);expect(zero.reviewCount).toBe(0);
  });
  it("does not invent free supplier delivery, profit, or an MPN from a model", async()=>{
    const r=await analyseForUser(await getUserContext(user),{url:"B0PIPENUL1",manual:{title:"Example desktop organiser",price:10,model:"Z10"},overrides:{targetSalePrice:25}},{recordUsage:false});
    expect(r.result.product.mpn).toBeNull();expect(r.result.profit.supplierShipping.value).toBeNull();expect(r.result.profit.result).toBeNull();
  });
  it("stores no demo products or cross-user evidence",async()=>{
    const rows=await h.db.select().from(schema.products).where(and(eq(schema.products.userId,user),eq(schema.products.isDemo,true)));expect(rows).toEqual([]);expect(fetch).not.toHaveBeenCalled();
  });
});
