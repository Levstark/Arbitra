import { describe, expect, it } from "vitest";
import { buildSellerProducts, type SellerEvidenceRow } from "@/lib/market/seller-products";
import type { MarketRow, MarketSnapshot } from "@/lib/market/types";

/**
 * Seller products: group the rows on a seller's public pages into products, describe each with the
 * market engine, and rank by evidence + demand — never by price. The lifetime "N sold" counter is
 * never a dated sale, and rows that belong to other sellers on the same page are left out.
 */

const NOW = new Date("2026-10-17T12:00:00Z");
const DAY = 86_400_000;
const ago = (d: number) => new Date(NOW.getTime() - d * DAY).toISOString();
const SELLER = "topgadgets";

const soldSnap: MarketSnapshot = { id: "s-sold", capturedAt: ago(0), kind: "sold", query: null, pageNumber: 1, totalResults: 6, rowsOnPage: 6, sortedByRecent: true, currency: "GBP" };
const activeSnap: MarketSnapshot = { id: "s-active", capturedAt: ago(0), kind: "search", query: null, pageNumber: 1, totalResults: null, rowsOnPage: 7, sortedByRecent: null, currency: "GBP" };

const WIDGET = "Acme Widget XL 1000 White";
const GADGET = "Acme Gadget Mini Black";

function row(snapshotId: string, over: Partial<MarketRow> & { title: string }): SellerEvidenceRow {
  return {
    snapshotId,
    itemId: null,
    price: null,
    postage: null,
    currency: "GBP",
    condition: "New",
    seller: SELLER,
    status: "active",
    endedAt: null,
    quantitySold: null,
    bestOffer: "none",
    promoted: false,
    position: null,
    observedAt: ago(0),
    matchClass: "NONE",
    matchScore: 0,
    ...over,
  };
}

// Widget: six dated sales (19–24) over the last month, plus three active listings (one with no seller name).
const widgetSold = Array.from({ length: 6 }, (_, k) =>
  row("s-sold", { itemId: `w-s${k}`, title: WIDGET, price: 19 + k, seller: k === 0 ? null : SELLER, status: "sold", endedAt: ago((k + 1) * 4) }),
);
const widgetActive = Array.from({ length: 3 }, (_, k) => row("s-active", { itemId: `w-a${k}`, title: WIDGET, price: 25, position: k + 1 }));
// Gadget: active only (one shows a lifetime "47 sold" counter — never a dated sale), priced far higher.
const gadgetActive = [row("s-active", { itemId: "g-0", title: GADGET, price: 99, quantitySold: 47, position: 4 }), row("s-active", { itemId: "g-1", title: GADGET, price: 99, position: 5 }), row("s-active", { itemId: "g-2", title: GADGET, price: 99, position: 6 })];
// A different seller's row on the same page must not be attributed to this seller.
const otherSeller = row("s-active", { itemId: "x-0", title: "Totally Different Item", price: 5, seller: "someoneelse", position: 7 });

const rows: SellerEvidenceRow[] = [...widgetSold, ...widgetActive, ...gadgetActive, otherSeller];

describe("buildSellerProducts", () => {
  const res = buildSellerProducts({ seller: SELLER, snapshots: [soldSnap, activeSnap], rows, now: NOW, strongSales30: 30 });
  const widget = res.products.find((p) => p.title === WIDGET)!;
  const gadget = res.products.find((p) => p.title === GADGET)!;

  it("groups the seller's rows into product identities and drops other sellers' rows", () => {
    expect(res.products).toHaveLength(2);
    expect(res.activeRows).toBe(6);
    expect(res.soldRows).toBe(6);
  });

  it("counts dated sales for the product that has them and re-tags the rows as the same product", () => {
    expect(widget.evidence).toBe("OBSERVED_SOLD");
    expect(widget.soldObserved).toBe(6);
    expect(widget.soldIn30).toBe(6);
    expect(widget.activeListings).toBe(3);
    expect(widget.typicalSoldPrice).toBeCloseTo(21.5, 5);
    expect(widget.typicalAskingPrice).toBeNull();
  });

  it("never treats a listing's lifetime sold counter as a dated sale", () => {
    expect(gadget.evidence).toBe("OBSERVED_ACTIVE");
    expect(gadget.soldObserved).toBe(0);
    expect(gadget.soldIn30).toBe(0);
    expect(gadget.typicalSoldPrice).toBeNull();
    expect(gadget.typicalAskingPrice).toBe(99);
  });

  it("ranks the proven seller by evidence and demand — never by price", () => {
    expect(res.strongest[0].id).toBe(widget.id);
    // the higher-priced, active-only product is ranked below the cheaper product with real sales
    expect(gadget.typicalAskingPrice!).toBeGreaterThan(widget.typicalSoldPrice!);
    expect(res.products.indexOf(gadget)).toBeGreaterThan(res.products.indexOf(widget));
  });

  it("reports each product's share of the seller's observed sales", () => {
    expect(widget.soldSharePct).toBe(100);
    expect(widget.recentSharePct).toBe(100);
    expect(gadget.recentSharePct).toBe(0);
    expect(res.totalSoldEvents).toBe(6);
  });

  it("states the limits it will not cross", () => {
    expect(res.limitations.join(" ")).toMatch(/revenue, profit or conversion/i);
    expect(res.limitations.join(" ")).toMatch(/90 days/i);
  });
});

describe("buildSellerProducts with no captures", () => {
  it("returns nothing rather than a fabricated product", () => {
    const res = buildSellerProducts({ seller: SELLER, snapshots: [], rows: [], now: NOW });
    expect(res.products).toEqual([]);
    expect(res.strongest).toEqual([]);
    expect(res.limitations.join(" ")).toMatch(/No sold results captured yet/i);
  });
});
