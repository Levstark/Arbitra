import { describe, expect, it } from "vitest";
import { DEFAULT_FEES } from "@/lib/domain/settings";
import { buildRadar, LABEL_DECISION, type RadarSettings, type RawCandidate } from "@/lib/opportunity/radar";
import { clusterByIdentity, samePeer } from "@/lib/opportunity/cluster";

const NOW = new Date("2026-10-17T12:00:00Z");
const settings = (over: Partial<RadarSettings> = {}): RadarSettings => ({ fees: { ...DEFAULT_FEES, postageCostPerOrder: null }, minProfit: 3, minMarginPct: 15, strongSales30: 30, currency: "GBP", ...over });
const at = "2026-10-16T12:00:00Z";

const ebay = (title: string, sold: number, over: Partial<RawCandidate> = {}): RawCandidate => ({
  title,
  keys: [`item:${Math.abs(hash(title))}`],
  source: { kind: "ebay_search", ref: "s1", label: "eBay search “x”", observedAt: at, snapshotIds: ["s1"] },
  demand: { scope: "broad_search", level: sold >= 30 ? "HIGH" : sold >= 10 ? "MODERATE" : sold >= 3 ? "LOW" : "VERY_LOW", atLeast: false, soldIn30: sold, soldObserved: sold, lastSoldAt: at },
  soldPrice: { value: 19.99, includesPostage: true },
  competition: { level: "MODERATE", listings: 8, sellers: 5 },
  ...over,
});
const supplier = (title: string, price: number, over: Partial<RawCandidate> = {}): RawCandidate => ({
  title,
  asin: "B0TESTASIN",
  keys: ["asin:B0TESTASIN"],
  source: { kind: "supplier", ref: "o1", label: "Amazon UK page you captured", observedAt: at, supplierObservationId: "o1" },
  supplier: { name: "Amazon UK", price, postage: 0, currency: "GBP", url: "https://www.amazon.co.uk/dp/B0TESTASIN", ref: "B0TESTASIN", stock: "in_stock", observedAt: at },
  ...over,
});
function hash(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return h;
}
const product = (id: string, title: string, decision: "SELL" | "WATCH" | "AVOID" | "RESEARCH_REQUIRED", over: Partial<RawCandidate> = {}): RawCandidate => ({
  title,
  productId: id,
  keys: [`product:${id}`],
  source: { kind: "product", ref: id, label: "Your product", observedAt: at },
  product: { decision, strength: decision === "SELL" ? "STRONG" : "MODERATE", opportunity: 70, netProfit: 4.2, marginPct: 22, excludesPostage: false, meetsMinimums: true, salePrice: 19.99, salePriceIsSold: true, missing: [] },
  demand: { scope: "product_search", level: "HIGH", atLeast: false, soldIn30: 35, soldObserved: 40, lastSoldAt: at },
  ...over,
});
const run = (candidates: RawCandidate[], over: { rejected?: Map<string, string | null>; settings?: Partial<RadarSettings> } = {}) => buildRadar({ candidates, settings: settings(over.settings), rejected: over.rejected ?? new Map(), now: NOW });

describe("Opportunity Radar — classification", () => {
  it("only your researched product can be a STRONG OPPORTUNITY; its label follows its one decision", () => {
    const r = run([product("p1", "Kelvora KX-125A Atomic Wall Clock", "SELL"), ebay("Lumio LED Desk Lamp Grey LX-200", 60)]);
    const mine = r.candidates.find((c) => c.productId === "p1")!;
    expect(mine.label).toBe("STRONG_OPPORTUNITY");
    expect(mine.decision).toBe("SELL");
    const other = r.candidates.find((c) => !c.productId)!;
    expect(other.label).toBe("PROMISING"); // 60 sales a month, still not STRONG until researched
    expect(other.decision).toBe("WATCH");
    expect(Object.values(LABEL_DECISION).every((d) => ["SELL", "WATCH", "AVOID", "RESEARCH_REQUIRED"].includes(d))).toBe(true);
  });

  it("product decisions map one-to-one: AVOID → REJECTED, RESEARCH REQUIRED → NEEDS RESEARCH, WATCH by demand", () => {
    const r = run([
      product("a", "Avoid Brand Gizmo AV-1", "AVOID"),
      product("b", "Research Brand Thing RB-2", "RESEARCH_REQUIRED", { demand: null }),
      product("c", "Watch Brand Lamp WB-3", "WATCH"),
      product("d", "Slow Brand Lamp SB-4", "WATCH", { demand: { scope: "product_search", level: "LOW", atLeast: false, soldIn30: 3, soldObserved: 3, lastSoldAt: at } }),
    ]);
    const by = (id: string) => [...r.candidates, ...r.rejected].find((c) => c.productId === id)!;
    expect(by("a").label).toBe("REJECTED");
    expect(by("a").rejectedReason).toMatch(/AVOID/);
    expect(by("b").label).toBe("NEEDS_RESEARCH");
    expect(by("c").label).toBe("PROMISING");
    expect(by("d").label).toBe("WATCH");
  });

  it("Product Research is search-level demand: NEEDS RESEARCH, never this product's sales", () => {
    const r = run([{ title: "wall clock", keys: ["q:wall clock"], source: { kind: "research", ref: "r1", label: "Product Research “wall clock”", observedAt: at }, demand: { scope: "search_level", level: "VERY_HIGH", atLeast: false, soldIn30: 900, soldObserved: 900, lastSoldAt: null, context: "wall clock" } }]);
    expect(r.candidates[0].label).toBe("NEEDS_RESEARCH");
    expect(r.candidates[0].why[0]).toMatch(/not this exact product/);
  });

  it("one seller's sales are at most PROMISING and say whose sales they are", () => {
    const r = run([ebay("Nordic Wool Throw Blanket Grey 130x170", 14, { source: { kind: "ebay_seller", ref: "s", label: "shopx's eBay pages", observedAt: at }, demand: { scope: "one_seller", level: "MODERATE", atLeast: false, soldIn30: 14, soldObserved: 14, lastSoldAt: at, context: "shopx" } })]);
    expect(r.candidates[0].label).toBe("PROMISING");
    expect(r.candidates[0].why[0]).toMatch(/shopx sold it 14 times.*not the whole market/);
  });
});

describe("Opportunity Radar — profit, risk and rejection", () => {
  it("dedupes the supplier offer into the eBay candidate and computes profit with postage EXCLUDED, never as £0", () => {
    const r = run([ebay("Kelvora KX-125A Atomic Wall Clock Silver", 20, { brand: "Kelvora", model: "KX-125A" }), supplier("Kelvora KX-125A Atomic Wall Clock, Silver", 7.5, { brand: "Kelvora", model: "KX-125A" })]);
    expect(r.candidates).toHaveLength(1);
    const c = r.candidates[0];
    expect(c.title).toBe("Kelvora KX-125A Atomic Wall Clock, Silver"); // the supplier's own product name
    expect(c.profit?.excludesPostage).toBe(true);
    expect(c.profit!.net).toBeGreaterThan(0);
    expect(c.why.join(" ")).toMatch(/before your postage/);
    expect(c.label).toBe("PROMISING");
  });

  it("an unshown supplier delivery charge is left out of profit and said so — never treated as free", () => {
    const r = run([ebay("Kelvora KX-125A Atomic Wall Clock Silver", 20, { brand: "Kelvora", model: "KX-125A" }), supplier("Kelvora KX-125A Atomic Wall Clock, Silver", 7.5, { brand: "Kelvora", model: "KX-125A", supplier: { name: "Amazon UK", price: 7.5, postage: null, currency: "GBP", url: "https://www.amazon.co.uk/dp/B0TESTASIN", ref: "B0TESTASIN", stock: "unknown", observedAt: at, fromList: true } })]);
    const c = r.candidates[0];
    expect(c.profit?.excludesSupplierDelivery).toBe(true);
    expect(c.why.join(" ")).toMatch(/before supplier delivery and your postage/);
  });

  it("prefers the supplier's product page (delivery, stock) over a later list tile for the same item", () => {
    const page = supplier("Kelvora KX-125A Atomic Wall Clock, Silver", 7.5, { brand: "Kelvora", model: "KX-125A", supplier: { name: "Amazon UK", price: 7.5, postage: 0, currency: "GBP", url: "https://www.amazon.co.uk/dp/B0TESTASIN", ref: "B0TESTASIN", stock: "in_stock", observedAt: "2026-10-15T12:00:00Z" } });
    const tile = supplier("Kelvora KX-125A Atomic Wall Clock, Silver", 7.4, { brand: "Kelvora", model: "KX-125A", source: { kind: "supplier", ref: "o2", label: "Amazon UK: Best Sellers in Clocks", observedAt: at, supplierObservationId: "o2" }, supplier: { name: "Amazon UK", price: 7.4, postage: null, currency: "GBP", url: "https://www.amazon.co.uk/dp/B0TESTASIN", ref: "B0TESTASIN", stock: "unknown", observedAt: at, fromList: true } });
    const c = run([tile, page]).candidates[0];
    expect(c.supplier?.stock).toBe("in_stock");
    expect(c.supplier?.price).toBe(7.5);
  });

  it("rejects a loss or a below-minimum profit only when buyers' postage is in the sold price", () => {
    const loss = run([ebay("Gadget Pro GP-9 Black", 25, { brand: "Gadget", model: "GP-9" }), supplier("Gadget Pro GP-9 Black", 25, { brand: "Gadget", model: "GP-9" })]);
    expect(loss.rejected[0]?.label).toBe("REJECTED");
    expect(loss.rejected[0].rejectedReason).toMatch(/Loses about/);
    const thin = run([ebay("Gadget Pro GP-9 Black", 25, { brand: "Gadget", model: "GP-9" }), supplier("Gadget Pro GP-9 Black", 14, { brand: "Gadget", model: "GP-9" })]);
    expect(thin.rejected[0]?.rejectedReason).toMatch(/below your minimums/);
    const hidden = run([ebay("Gadget Pro GP-9 Black", 25, { brand: "Gadget", model: "GP-9", soldPrice: { value: 19.99, includesPostage: false } }), supplier("Gadget Pro GP-9 Black", 14, { brand: "Gadget", model: "GP-9" })]);
    expect(hidden.rejected).toHaveLength(0); // buyers may have paid postage on top: revenue unknown, not rejected
    expect(hidden.candidates[0].why.join(" ")).toMatch(/buyers' postage not shown/);
  });

  it("a serious product risk is rejected with its reason; an unread brand is a check, not a rejection", () => {
    const crib = run([ebay("Kids Crib Bumper Baby Sleep Positioner", 40)]);
    expect(crib.rejected[0]?.rejectedReason).toMatch(/Safety-critical child product/);
    const nike = run([ebay("Nike Air Max 90 Trainers White UK 9", 40)]);
    expect(nike.rejected).toHaveLength(0);
    expect(nike.candidates[0].risks.join(" ")).toMatch(/protected brand/);
  });

  it("your rejection sticks through any of the candidate's keys and can show the reason", () => {
    const c = ebay("Lumio LED Desk Lamp Grey LX-200", 20);
    const r = run([c], { rejected: new Map([[c.keys[0], "Too bulky to post"]]) });
    expect(r.candidates).toHaveLength(0);
    expect(r.rejected[0].userRejected).toBe(true);
    expect(r.rejected[0].rejectedReason).toBe("Too bulky to post");
    expect(r.rejected[0].next.kind).toBe("RESTORE");
  });

  it("leaves out one-off eBay items (≤ 1 sale, ≤ 1 listing, no supplier) and counts them", () => {
    const r = run([ebay("Random Thing RT-1", 1, { competition: { level: null, listings: 1, sellers: null } }), ebay("Lumio LED Desk Lamp Grey LX-200", 12)]);
    expect(r.candidates).toHaveLength(1);
    expect(r.weakHidden).toBe(1);
  });
});

describe("Opportunity Radar — dedupe and ranking", () => {
  it("never merges two of your products, variants or packs", () => {
    const r = run([product("p1", "STATUS 4 Way Extension Lead 1m White 4WS1M20", "WATCH"), product("p2", "STATUS 4 Way Extension Lead 1m White 4WS1M20", "SELL"), ebay("STATUS 4 Way Extension Lead 1m White 4WS1M20 Pack of 3", 12), ebay("STATUS 4 Way Extension Lead 5m White 4WS5M20", 12)]);
    expect(r.candidates.filter((c) => c.productId)).toHaveLength(2);
    expect(r.candidates.filter((c) => !c.productId)).toHaveLength(2);
  });

  it("ranks by label, then evidence scope and demand — and explains in at most three lines", () => {
    const r = run([ebay("Slow Lamp SL-1 Grey", 4), product("p1", "Kelvora KX-125A Atomic Wall Clock", "SELL"), ebay("Busy Lamp BL-2 Grey", 25)]);
    expect(r.candidates.map((c) => c.label)).toEqual(["STRONG_OPPORTUNITY", "PROMISING", "WATCH"]);
    for (const c of r.candidates) expect(c.why.length).toBeLessThanOrEqual(3);
    expect(r.counts.STRONG_OPPORTUNITY + r.counts.PROMISING + r.counts.WATCH).toBe(3);
  });

  it("peer matching is symmetric for '1m Cable' titles but refuses 'for / replacement' parts", () => {
    expect(samePeer({ title: "Status 4-Way 13A Extension Lead 1 Metre White 4WS1M20" }, { title: "STATUS 4 Way Socket Extension Lead 1m Cable White 4WS1M20" })).toBe(true);
    expect(samePeer({ title: "STATUS 4 Way Extension Lead 1m White 4WS1M20" }, { title: "Replacement fuse for STATUS 4 Way Extension Lead 4WS1M20" })).toBe(false);
    const big = Array.from({ length: 1500 }, (_, i) => ({ title: `Widget Model W${i}X Blue ${i % 7}cm` }));
    const t0 = Date.now();
    clusterByIdentity(big, (x) => ({ subject: x }));
    expect(Date.now() - t0).toBeLessThan(15_000); // blocked matcher, not 1500² comparisons
  });
});
