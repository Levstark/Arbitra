import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { parseHTML } from "linkedom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { schema, type Db } from "@/lib/db/client";
import { extractCapture, type CaptureDraft } from "@/lib/companion/adapters";
import { isSellerPageFor, sellerScopeOf } from "@/lib/market/seller-scope";
import { accountDeletionNotificationSchema } from "@/lib/providers/ebay/notifications";
import { samplePayload } from "../helpers/ebay-notify";
import { createTestDb } from "../helpers/test-db";
import { fillDates } from "./market-capture.test";

/**
 * Seller-ID semantics for Seller Intelligence (Checkpoint B):
 *  - a seller's `_ssn` page is evidence about that seller, never a sample of a product's market;
 *  - a seller is matched by the exact username (`powerpoint_uk` never matches `powerpoint`/`powerpoint_uk2`);
 *  - an eBay account deletion removes that seller's own pages.
 */

const h = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock("@/lib/db/client", async (importOriginal) => ({ ...(await importOriginal<object>()), getDb: async () => h.db }));
vi.mock("@/lib/auth/session", async (importOriginal) => ({ ...(await importOriginal<object>()), getCurrentUser: async () => null }));

const { processBrowserCapture } = await import("@/lib/services/companion/capture-service");
const { getSellerMarketResearch } = await import("@/lib/services/market/seller-market-service");
const { getProductMarketView } = await import("@/lib/services/market/market-intelligence-service");
const { processAccountDeletion } = await import("@/lib/services/ebay-account-deletion-service");

const NOW = new Date();
const QUERY = "STATUS+4+way+extension+lead+1m+white+4WS1M20";
const SELLER_ACTIVE = `https://www.ebay.co.uk/sch/i.html?_ssn=powerpoint_uk&_nkw=${QUERY}&_ipg=240`;
const SELLER_SOLD = `https://www.ebay.co.uk/sch/i.html?_ssn=powerpoint_uk&_nkw=${QUERY}&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240`;
const OTHER_SELLER = `https://www.ebay.co.uk/sch/i.html?_ssn=powerpoint_uk2&_nkw=${QUERY}&_ipg=240`;
let close: () => Promise<void>;
let userId: string;
let productId: string;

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

beforeAll(async () => {
  const t = await createTestDb();
  h.db = t.db;
  close = t.close;
  const [u] = await h.db.insert(schema.users).values({ email: "seller-scope@example.com", authProvider: "local" }).returning();
  userId = u.id;
  const out = await processBrowserCapture(userId, payload(draft("amazon-status-extension.html", "https://www.amazon.co.uk/dp/B0STATUS41"), { options: { createProduct: true } }), { now: NOW, db: h.db });
  productId = out.product!.id;
});
afterAll(async () => close());

describe("seller scope of an eBay search page", () => {
  it("reads _ssn / single-seller _sasl exactly; a whole-market search has no seller", () => {
    expect(sellerScopeOf(SELLER_ACTIVE)).toEqual({ scoped: true, seller: "powerpoint_uk" });
    expect(sellerScopeOf("https://www.ebay.co.uk/sch/i.html?_nkw=x&_sasl=PowerPoint_UK")).toEqual({ scoped: true, seller: "powerpoint_uk" });
    expect(sellerScopeOf("https://www.ebay.co.uk/sch/i.html?_nkw=x&_sasl=a_shop,b_shop")).toEqual({ scoped: true, seller: null });
    expect(sellerScopeOf(`https://www.ebay.co.uk/sch/i.html?_nkw=${QUERY}`)).toEqual({ scoped: false, seller: null });
    expect(sellerScopeOf("https://www.amazon.co.uk/s?k=x&_ssn=a")).toEqual({ scoped: false, seller: null });
    expect(isSellerPageFor(OTHER_SELLER, "powerpoint_uk")).toBe(false);
    expect(isSellerPageFor(SELLER_ACTIVE, "POWERPOINT_UK")).toBe(true);
    expect(isSellerPageFor(SELLER_ACTIVE, "powerpoint")).toBe(false);
  });
});

describe("seller pages stay out of the product's market", () => {
  it("a seller page whose keyword is the product's generated search is NOT auto-linked to the product", async () => {
    const out = await processBrowserCapture(userId, payload(draft("ebay-status-active.html", SELLER_ACTIVE)), { now: NOW, db: h.db });
    expect(out.product ?? null).toBeNull();
    expect(out.warnings.join(" ")).toMatch(/Seller Intelligence for powerpoint_uk/);
  });

  it("even when the user picks the product, the seller's page is saved for the seller, not the product", async () => {
    const out = await processBrowserCapture(userId, payload(draft("ebay-status-sold.html", SELLER_SOLD), { options: { productId } }), { now: NOW, db: h.db });
    expect(out.product ?? null).toBeNull();
    const snaps = await h.db.select().from(schema.marketSnapshots).where(eq(schema.marketSnapshots.userId, userId));
    expect(snaps.length).toBe(2);
    expect(snaps.every((s) => s.productId === null)).toBe(true);
    const v = await getProductMarketView(userId, productId, NOW, h.db);
    expect(v.research.active.count).toBe(0);
    expect(v.research.sold.count).toBe(0); // no "1 competitor", no one seller's sales as the market
  });

  it("Seller Intelligence finds exactly that seller's pages — never a longer or shorter username", async () => {
    await processBrowserCapture(userId, payload(draft("ebay-status-active.html", OTHER_SELLER)), { now: NOW, db: h.db });
    const mine = await getSellerMarketResearch(userId, "PowerPoint_UK", { now: NOW, db: h.db });
    expect(mine.error).toBeNull();
    expect(mine.research!.capturedPages).toBe(2);
    expect(mine.research!.soldRows).toBeGreaterThan(0);
    expect((await getSellerMarketResearch(userId, "powerpoint", { now: NOW, db: h.db })).research!.capturedPages).toBe(0);
    expect((await getSellerMarketResearch(userId, "powerpoint_uk2", { now: NOW, db: h.db })).research!.capturedPages).toBe(1);
  });

  it("an eBay account deletion for the seller removes their own pages (and only theirs)", async () => {
    const n = accountDeletionNotificationSchema.parse(samplePayload({ id: "n-seller-pages", username: "powerpoint_uk", userId: "u9TestSellerPowerpoint" }));
    const out = await processAccountDeletion(h.db, n);
    expect(out.status).toBe("processed");
    const left = await h.db.select({ url: schema.marketSnapshots.sourceUrl }).from(schema.marketSnapshots).where(eq(schema.marketSnapshots.userId, userId));
    expect(left.map((s) => s.url).join(" ")).not.toMatch(/_ssn=powerpoint_uk(&|$)/);
    expect(left.some((s) => isSellerPageFor(s.url, "powerpoint_uk2"))).toBe(true);
    const caps = await h.db.select({ url: schema.companionCaptures.sourceUrl }).from(schema.companionCaptures).where(eq(schema.companionCaptures.userId, userId));
    expect(caps.some((c) => isSellerPageFor(c.url, "powerpoint_uk"))).toBe(false);
    expect((await getSellerMarketResearch(userId, "powerpoint_uk", { now: NOW, db: h.db })).research!.capturedPages).toBe(0);
  });
});
