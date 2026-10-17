import { describe, expect, it } from "vitest";
import { competitionIntelligence } from "@/lib/market/competition";
import { buildMarketIntelligence, marketEvidence } from "@/lib/market/intelligence";
import { cleanObservations } from "@/lib/market/observations";
import { priceIntelligence } from "@/lib/market/price";
import { computeProfitIntelligence } from "@/lib/intelligence/profit-intel";
import { DEFAULT_FEES } from "@/lib/domain/settings";
import type { ActiveListing, MarketRow, MarketSnapshot } from "@/lib/market/types";

/**
 * Evidence-integrity regressions: unknown ≠ zero. Unknown postage is never "free", unnamed sellers
 * are never extra competitors, and old active listings are never presented as current competition.
 */

const NOW = new Date("2026-10-17T12:00:00Z");
const DAY = 86_400_000;
const ago = (d: number) => new Date(NOW.getTime() - d * DAY).toISOString();

function snap(id: string, daysAgo: number, kind: MarketSnapshot["kind"], rows: number): MarketSnapshot {
  return { id, capturedAt: ago(daysAgo), kind, query: "status 4 way extension lead", pageNumber: 1, totalResults: rows, rowsOnPage: rows, sortedByRecent: null, currency: "GBP" };
}
function sold(s: MarketSnapshot, n: number, over: Partial<MarketRow> = {}): MarketRow[] {
  return Array.from({ length: n }, (_, k): MarketRow => ({ snapshotId: s.id, itemId: `${s.id}-s${k}`, title: "STATUS 4 Way Extension Lead 1m White 4WS1M20", price: 9 + (k % 3), postage: null, currency: "GBP", condition: "New", seller: `seller${k % 4}`, status: "sold", endedAt: new Date(Date.parse(s.capturedAt) - k * DAY).toISOString(), quantitySold: null, bestOffer: "none", promoted: false, position: k + 1, observedAt: s.capturedAt, matchClass: "STRONG", matchScore: 88, ...over }));
}
function active(s: MarketSnapshot, sellers: Array<string | null>, over: Partial<MarketRow> = {}): MarketRow[] {
  return sellers.map((seller, k): MarketRow => ({ snapshotId: s.id, itemId: `${s.id}-a${k}`, title: "STATUS 4 Way Extension Lead 1m White 4WS1M20", price: 10 + (k % 4), postage: k % 2 ? 0 : null, currency: "GBP", condition: "New", seller, status: "active", endedAt: null, quantitySold: null, bestOffer: "none", promoted: false, position: k + 1, observedAt: s.capturedAt, matchClass: "STRONG", matchScore: 86, ...over }));
}
const listing = (seller: string | null, daysAgo: number, k: number): ActiveListing => ({ key: `k${k}`, itemId: `i${k}`, title: "STATUS 4 Way Extension Lead", price: 10, postage: 0, total: 10, seller, promoted: false, matchClass: "STRONG", lastSeenAt: ago(daysAgo), quantitySold: null });

describe("unknown postage is not free", () => {
  it("a sold or active row without visible postage has no buyer-paid total", () => {
    const s = snap("s1", 0, "sold", 3);
    const c = cleanObservations([s], [...sold(s, 2), ...sold(s, 1, { itemId: "free", postage: 0 })], { now: NOW });
    const byId = Object.fromEntries(c.soldEvents.map((e) => [e.itemId, e]));
    expect(byId["s1-s0"].total).toBeNull();
    expect(byId["free"].total).toBe(byId["free"].price);
  });

  it("the typical sold price is the item price — flagged — when most sales hid their postage", () => {
    const s = snap("s1", 0, "sold", 12);
    const m = buildMarketIntelligence({ productId: "p", category: null, snapshots: [s], rows: sold(s, 12), now: NOW });
    const p = m.periods["30d"].price;
    expect(p.basis).toBe("sold");
    expect(p.medianTotal).toBeNull();
    expect(p.postageShown).toBe(0);
    const ev = marketEvidence(m);
    expect(ev.typicalPrice).toBe(p.median);
    expect(ev.typicalPriceIncludesPostage).toBe(false);
  });

  it("a buyer total is used once postage is shown on most sales", () => {
    const s = snap("s1", 0, "sold", 10);
    const rows = sold(s, 10).map((r, k) => ({ ...r, postage: k < 8 ? 2.5 : null }));
    const p = priceIntelligence(cleanObservations([s], rows, { now: NOW }).soldEvents, [], NOW, 30);
    expect(p.postageShown).toBe(8);
    expect(p.medianTotal).toBeGreaterThan(p.median!);
  });

  it("profit with your postage unset is reported as EXCLUDING it, not as free postage", () => {
    const pi = computeProfitIntelligence({ supplierCost: 4.98, supplierShipping: 0, salePrice: 12.99, postageCharged: 0, ownPostageCost: null, fees: DEFAULT_FEES });
    expect(pi.excludes).toContain("Your postage cost");
    const set = computeProfitIntelligence({ supplierCost: 4.98, supplierShipping: 0, salePrice: 12.99, postageCharged: 0, ownPostageCost: 2.2, fees: DEFAULT_FEES });
    expect(set.excludes).not.toContain("Your postage cost");
    expect(set.estimatedNetProfit!).toBeLessThan(pi.estimatedNetProfit!);
  });
});

describe("unnamed sellers never inflate seller counts", () => {
  it("listings without a visible seller are not distinct competitors", () => {
    const list = [listing(null, 0, 1), listing(null, 0, 2), listing(null, 0, 3), listing(null, 0, 4), listing(null, 0, 5), listing(null, 0, 6), listing("homegoods_uk", 0, 7), listing("sparks_direct", 0, 8)];
    const c = competitionIntelligence(list, [], NOW, 30);
    expect(c.sellers).toBeNull(); // most listings hide the seller: no seller count is invented
    expect(c.unknownSellerListings).toBe(6);
    expect(c.listings).toBe(8);
    expect(c.topSellerShare).toBeNull();
    expect(c.reasons[0]).toMatch(/seller names weren't shown/);
  });

  it("named sellers are counted once each, and a few unnamed listings make the count a minimum", () => {
    const list = ["a", "a", "b", "c", "d", "e", null].map((s, k) => listing(s, 1, k));
    const c = competitionIntelligence(list, [], NOW, 30);
    expect(c.sellers).toBe(5);
    expect(c.unknownSellerListings).toBe(1);
    expect(c.summary).toMatch(/at least 5 sellers/);
    expect(c.topSellerShare).toBeCloseTo(2 / 6, 2);
  });
});

describe("old active listings are history, not current competition", () => {
  it("listings last seen more than 7 days ago never count as current competition — in any period", () => {
    const list = ["a", "b", "c", "d", "e"].map((s, k) => listing(s, 20, k));
    for (const days of [7, 30, 90, 180, 365]) {
      const c = competitionIntelligence(list, [], NOW, days);
      expect(c.level).toBeNull();
      expect(c.gap).toBe("STALE_MARKET_DATA");
      expect(c.staleListings).toBe(5);
      expect(c.summary).toMatch(/20 days old/);
    }
  });

  it("with a fresh capture, only the fresh listings are counted", () => {
    const list = [...["a", "b", "c", "d"].map((s, k) => listing(s, 1, k)), ...["x", "y", "z"].map((s, k) => listing(s, 30, 10 + k))];
    const c = competitionIntelligence(list, [], NOW, 365);
    expect(c.listings).toBe(4);
    expect(c.sellers).toBe(4);
    expect(c.staleListings).toBe(3);
    expect(c.currentAsOf).toBe(ago(1));
  });

  it("stale active pages don't set the current asking price either", () => {
    const old = snap("a1", 12, "search", 6);
    const m = buildMarketIntelligence({ productId: "p", category: null, snapshots: [old], rows: active(old, ["a", "b", "c", "d", "e", "f"]), now: NOW });
    expect(m.periods["30d"].price.basis).toBe("none");
    expect(m.periods["30d"].competition.gap).toBe("STALE_MARKET_DATA");
    expect(m.research.status).toBe("STALE");
  });
});

describe("release candidate adversarial evidence", () => {
  it.each(["WEAK", "NONE"] as const)("%s-only results are unmeasured, never zero demand", (matchClass) => {
    const s = snap("unrelated", 0, "sold", 8);
    const m = buildMarketIntelligence({ productId: "p", category: null, snapshots: [s], rows: sold(s, 8, { matchClass }), now: NOW });
    expect(m.periods["30d"].velocity.level).toBeNull();
    expect(m.periods["30d"].velocity.ratePer30).toBeNull();
    expect(m.periods["30d"].price.median).toBeNull();
  });
  it("an empty captured search does not prove zero product demand or history", () => {
    const s = snap("empty", 0, "sold", 0);
    const m = buildMarketIntelligence({ productId: "p", category: null, snapshots: [s], rows: [], now: NOW });
    expect(m.velocity.sellingNowLevel).toBeNull();
    expect(m.periods["30d"].velocity.trend).toBeNull();
    expect(m.historyDays).toBe(0);
  });
  it("future-dated captures cannot supply current listings or historic coverage", () => {
    const s = snap("future", -2, "sold", 8);
    const a = snap("future-active", -2, "search", 4);
    const m = buildMarketIntelligence({ productId: "p", category: null, snapshots: [s, a], rows: [...sold(s, 8), ...active(a, ["a", "b", "c", "d"])], now: NOW });
    expect(m.periods["30d"].competition.listings).toBeNull();
    expect(m.counts.sales).toBe(0);
    expect(m.historyDays).toBe(0);
  });
});
