import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq, isNotNull } from "drizzle-orm";
import { parseHTML } from "linkedom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { schema, type Db } from "@/lib/db/client";
import { extractCapture } from "@/lib/companion/adapters";
import { createTestDb } from "../helpers/test-db";
import { fillDates } from "./market-capture.test";

/** Competitor database (Checkpoint G): aggregation, dedupe, periods, paging, bulk research sessions, export, isolation. */

const h = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock("@/lib/db/client", async (importOriginal) => ({ ...(await importOriginal<object>()), getDb: async () => h.db }));
vi.mock("@/lib/auth/session", async (importOriginal) => ({ ...(await importOriginal<object>()), getCurrentUser: async () => null }));

const { processBrowserCapture } = await import("@/lib/services/companion/capture-service");
const { listCompetitors, researchCompetitors, getResearchSession, listResearchSessions, competitorsCsv, sessionCsv } = await import("@/lib/services/competitors/competitor-db-service");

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

describe("competitor database", () => {
  let a: string;
  let b: string;
  beforeAll(async () => {
    a = await newUser("comp-a@example.com");
    b = await newUser("comp-b@example.com");
    const productId = (await capture(a, "amazon-status-extension.html", "https://www.amazon.co.uk/dp/B0STATUS41", { createProduct: true })).product!.id;
    await capture(a, "ebay-status-sold.html", "https://www.ebay.co.uk/sch/i.html?_nkw=STATUS+4+Way+Socket+Extension+Lead&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240", { productId });
    await capture(a, "ebay-status-active.html", "https://www.ebay.co.uk/sch/i.html?_nkw=STATUS+4+Way+Socket+Extension+Lead&_ipg=240", { productId });
    await capture(a, "ebay-status-sold.html", "https://www.ebay.co.uk/sch/i.html?_ssn=powerpoint_uk&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240");
  }, 90_000);

  it("aggregates every named seller once (case-insensitive), never counting listings without a seller", async () => {
    const [row] = await h.db.select().from(schema.marketObservations).where(and(eq(schema.marketObservations.userId, a), isNotNull(schema.marketObservations.seller))).limit(1);
    // the same seller written in another case is still one competitor
    const [dup] = await h.db.select().from(schema.marketObservations).where(and(eq(schema.marketObservations.userId, a), eq(schema.marketObservations.seller, row.seller!))).limit(2);
    await h.db.update(schema.marketObservations).set({ seller: row.seller!.toUpperCase() }).where(eq(schema.marketObservations.id, dup.id));
    const page = await listCompetitors(a, { periodDays: 90 }, { db: h.db, now: NOW });
    expect(page.total).toBeGreaterThan(0);
    const keys = page.rows.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every((k) => k === k.toLowerCase() && k.length > 0)).toBe(true);
    const named = await h.db.select({ s: schema.marketObservations.seller }).from(schema.marketObservations).where(eq(schema.marketObservations.userId, a));
    const distinct = new Set(named.map((n) => n.s?.trim().toLowerCase()).filter(Boolean));
    expect(page.total).toBe(distinct.size);
  });

  it("dated sales respect the period; listings, prices and overlap come from the captured rows", async () => {
    const d90 = await listCompetitors(a, { periodDays: 90, sort: "sold" }, { db: h.db, now: NOW });
    const d7 = await listCompetitors(a, { periodDays: 7, sort: "sold" }, { db: h.db, now: NOW });
    const sum = (p: typeof d90) => p.rows.reduce((s, r) => s + r.soldInPeriod, 0);
    expect(sum(d7)).toBeLessThanOrEqual(sum(d90));
    expect(d90.rows[0].soldInPeriod).toBeGreaterThanOrEqual(d90.rows.at(-1)!.soldInPeriod);
    const top = d90.rows[0];
    expect(top.listingsSeen).toBeGreaterThan(0);
    expect(top.links.profile).toMatch(/^https:\/\/www\.ebay\.co\.uk\/usr\//);
    const overlap = await listCompetitors(a, { periodDays: 90, overlapOnly: true }, { db: h.db, now: NOW });
    expect(overlap.rows.every((r) => r.yourProducts > 0)).toBe(true);
    const filtered = await listCompetitors(a, { periodDays: 90, search: top.seller.slice(0, 5) }, { db: h.db, now: NOW });
    expect(filtered.rows.some((r) => r.key === top.key)).toBe(true);
  });

  it("pages through large databases instead of loading everything", async () => {
    const page = await listCompetitors(a, { periodDays: 90, page: 99 }, { db: h.db, now: NOW });
    expect(page.rows).toEqual([]);
    expect(page.pageSize).toBe(50);
  });

  it("bulk research: bounded, saved as a reopenable session, exported as CSV", async () => {
    const page = await listCompetitors(a, { periodDays: 90 }, { db: h.db, now: NOW });
    const sellers = [...page.rows.map((r) => r.seller), "powerpoint_uk", "not a valid username!!"];
    const res = await researchCompetitors(a, sellers, 30, { db: h.db, now: NOW, name: "Extension lead rivals" });
    expect(res.sessionId).not.toBeNull();
    const pp = res.results.find((r) => r.seller === "powerpoint_uk")!;
    expect(pp.sellerPagesCaptured).toBe(true);
    expect(pp.productsFound).toBeGreaterThan(0);
    expect(res.results.find((r) => r.seller !== "powerpoint_uk" && !r.sellerPagesCaptured)?.captureLinks?.sold).toMatch(/_ssn=/);
    const s = (await getResearchSession(a, res.sessionId!, h.db))!;
    expect(s.name).toBe("Extension lead rivals");
    expect(s.results.length).toBe(res.results.length);
    expect((await listResearchSessions(a, h.db)).length).toBe(1);
    expect(sessionCsv(s.results).split("\n")[0]).toContain("Seller pages captured");
  });

  it("CSV export is formula-safe and states what was observed", () => {
    const csv = competitorsCsv([{ key: "x", seller: "=HYPERLINK(evil)", listingsSeen: 1, activeSeen7: 0, soldInPeriod: 2, medianSoldPrice: 9.99, lowPrice: 9, highPrice: 11, yourProducts: 0, firstSeen: NOW.toISOString(), lastSeen: NOW.toISOString(), links: { profile: "p", sold: "s", active: "a" } }], 30);
    expect(csv).toContain("'=HYPERLINK(evil)");
    expect(csv.split("\n")[0]).toContain("Dated sales seen (30 days)");
    expect(csv).not.toMatch(/revenue/i);
  });

  it("account isolation: another account sees none of these competitors or sessions", async () => {
    expect((await listCompetitors(b, { periodDays: 90 }, { db: h.db, now: NOW })).total).toBe(0);
    expect(await listResearchSessions(b, h.db)).toEqual([]);
    const [sess] = await listResearchSessions(a, h.db);
    expect(await getResearchSession(b, sess.id, h.db)).toBeNull();
  });
});
