import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { parseHTML } from "linkedom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { schema, type Db } from "@/lib/db/client";
import { extractCapture, pickAdapter, type CaptureDraft } from "@/lib/companion/adapters";
import { buildPayload } from "@/lib/companion/payload";
import { sanitizeCaptureUrl } from "@/lib/companion/guard";
import { createTestDb } from "../helpers/test-db";
import { fillDates } from "./market-capture.test";

/**
 * Supply-side discovery: an Amazon search or Best Sellers page captured with the Companion becomes
 * loose supplier offers on the Opportunity Radar — never a product, never eBay demand, nothing personal.
 */

const h = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock("@/lib/db/client", async (importOriginal) => ({ ...(await importOriginal<object>()), getDb: async () => h.db }));
vi.mock("@/lib/auth/session", async (importOriginal) => ({ ...(await importOriginal<object>()), getCurrentUser: async () => null }));
const { processBrowserCapture } = await import("@/lib/services/companion/capture-service");
const { getOpportunityRadar } = await import("@/lib/services/opportunity/radar-service");

const NOW = new Date();
const BEST = "https://www.amazon.co.uk/gp/bestsellers/diy/1938954031/ref=zg_bs_nav_diy_2";
const SEARCH = "https://www.amazon.co.uk/s?k=status+extension+lead&crid=2ABCDEF&sprefix=status%2Caps%2C90&ref=nb_sb_noss_2&qid=1792270000&page=1";
const BROAD_SOLD = "https://www.ebay.co.uk/sch/i.html?_nkw=4+way+extension+lead&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240";
const fx = (name: string) => fillDates(readFileSync(join(process.cwd(), "tests/fixtures/companion", name), "utf8"), NOW);
function draft(file: string, url: string): CaptureDraft {
  const r = extractCapture(parseHTML(fx(file)).document as unknown as Document, url, { now: NOW });
  if (!r.ok) throw new Error(r.reason);
  return { ...r.draft, capturedAt: NOW.toISOString() };
}
const send = (userId: string, d: CaptureDraft) => processBrowserCapture(userId, JSON.parse(JSON.stringify(buildPayload(d, { captureId: randomUUID() }))), { now: NOW, db: h.db });

let close: () => Promise<void>;
beforeAll(async () => {
  const t = await createTestDb();
  h.db = t.db;
  close = t.close;
});
afterAll(async () => close());

describe("Amazon list pages — Companion adapter", () => {
  it("reads a Best Sellers page: rank, title, price, stars, ratings, image — and nothing personal", () => {
    expect(pickAdapter(BEST).id).toBe("amazon_list");
    const d = draft("amazon-bestsellers.html", BEST);
    expect(d.pageType).toBe("source_list");
    const l = d.sourceList!;
    expect(l.kind).toBe("bestsellers");
    expect(l.store).toBe("Amazon UK");
    expect(l.listName).toBe("Best Sellers in Power Strips & Extension Leads");
    expect(l.items).toHaveLength(5);
    const status = l.items.find((i) => i.asin === "B0STATUS41")!;
    expect(status).toMatchObject({ rank: 1, price: 4.98, currency: "GBP", rating: 4.6, reviewCount: 8912, url: "https://www.amazon.co.uk/dp/B0STATUS41" });
    expect(l.items.find((i) => i.asin === "B0NOPRICE1")!.price).toBeNull();
    const all = JSON.stringify(d);
    for (const secret of ["Jane", "W1A", "secret search history", "261-0000000"]) expect(all).not.toContain(secret);
  });

  it("reads search results: one tile per product, sponsored marked, badges and 'bought in past month' kept as text, carousels ignored", () => {
    const d = draft("amazon-search.html", SEARCH);
    const l = d.sourceList!;
    expect(l.kind).toBe("search");
    expect(l.query).toBe("status extension lead");
    expect(l.items.map((i) => i.asin)).toEqual(["B0SPONSOR1", "B0STATUS41", "B0STAT5M20"]);
    expect(l.items[0].sponsored).toBe(true);
    expect(l.items[1]).toMatchObject({ badge: "Amazon's Choice", salesIndicator: "1K+ bought in past month", rank: null, sponsored: false });
    expect(d.source.url).toBe("https://www.amazon.co.uk/s?k=status+extension+lead&page=1"); // crid / sprefix / ref / qid dropped
  });

  it("keeps only the search words, department, refinements and page on Amazon /s URLs; product pages stay canonical", () => {
    const s = sanitizeCaptureUrl("https://www.amazon.co.uk/s?k=wall+clock&i=kitchen&rh=n%3A3147411&page=2&crid=X&qid=1&ref=sr_pg_2&tag=aff-21");
    expect(s.ok && s.url).toBe("https://www.amazon.co.uk/s?k=wall+clock&i=kitchen&rh=n%3A3147411&page=2");
    const p = sanitizeCaptureUrl("https://www.amazon.co.uk/STATUS-Socket-Extension/dp/B0STATUS41/ref=zg_bs?psc=1&k=x");
    expect(p.ok && p.url).toBe("https://www.amazon.co.uk/dp/B0STATUS41");
  });
});

describe("Amazon list pages — stored as supplier offers for the radar", () => {
  it("saves every priced product as a loose supplier offer, creates no product, and ranks nothing as eBay demand", async () => {
    const [u] = await h.db.insert(schema.users).values({ email: "amazon-list@example.com", authProvider: "local" }).returning();
    const out = await send(u.id, draft("amazon-bestsellers.html", BEST));
    expect(out.product ?? null).toBeNull();
    expect(out.warnings.join(" ")).toMatch(/4 products from this list saved to your Opportunity Radar \(1 without a visible price skipped\)/);
    const offers = await h.db.select().from(schema.supplierObservations).where(and(eq(schema.supplierObservations.userId, u.id), isNull(schema.supplierObservations.productId)));
    expect(offers).toHaveLength(4);
    expect(offers.find((o) => o.supplierRef === "B0STATUS41")).toMatchObject({ supplier: "Amazon UK", price: 4.98, stockStatus: "unknown", productUrl: "https://www.amazon.co.uk/dp/B0STATUS41" });
    expect(await h.db.select().from(schema.products).where(eq(schema.products.userId, u.id))).toHaveLength(0);

    const radar = await getOpportunityRadar(u.id, { now: NOW, db: h.db });
    expect(radar.candidates).toHaveLength(4);
    expect(radar.candidates.every((c) => c.label === "NEEDS_RESEARCH")).toBe(true); // Amazon's ranking is not eBay demand
    expect(radar.candidates[0].supplierSignal?.rank).toBe(1); // ties ordered by the list position
    expect(radar.candidates[0].why.join(" ")).toMatch(/#1 in Best Sellers in Power Strips & Extension Leads — their own signal, not eBay sales/);
  });

  it("once eBay demand for the same product is captured, the list offer merges into it and prices the profit", async () => {
    const [u] = await h.db.insert(schema.users).values({ email: "amazon-list-2@example.com", authProvider: "local" }).returning();
    await send(u.id, draft("amazon-search.html", SEARCH));
    await send(u.id, draft("ebay-status-sold.html", BROAD_SOLD));
    const radar = await getOpportunityRadar(u.id, { now: NOW, db: h.db });
    const status = radar.candidates.filter((c) => /4WS1M20/.test(c.title));
    expect(status).toHaveLength(1);
    expect(status[0].label).toBe("PROMISING");
    expect(status[0].supplier?.price).toBe(4.98);
    expect(status[0].profit).not.toBeNull();
    // the 5m variant stays its own candidate, never merged into the 1m
    expect([...radar.candidates, ...radar.rejected].some((c) => /4WS5M20/.test(c.title) && c.id !== status[0].id)).toBe(true);
  });
});
