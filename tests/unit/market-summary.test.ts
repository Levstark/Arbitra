import { describe, expect, it } from "vitest";
import { buildMarketIntelligence } from "@/lib/market/intelligence";
import { marketRank } from "@/lib/market/ranking";
import { productSummary, type SummaryInput } from "@/lib/market/summary";
import { PERIODS, parsePeriod, type MarketRow, type MarketSnapshot, type Period } from "@/lib/market/types";
import { rankInputFor } from "@/lib/market/intelligence";

const NOW = new Date("2026-10-17T12:00:00Z");
const DAY = 86_400_000;
const ago = (d: number) => new Date(NOW.getTime() - d * DAY).toISOString();

function soldPage(id: string, daysAgo: number, n: number, spanDays: number): { s: MarketSnapshot; rows: MarketRow[] } {
  const s: MarketSnapshot = { id, capturedAt: ago(daysAgo), kind: "sold", query: "fabrizo fz026", pageNumber: 1, totalResults: n, rowsOnPage: n, sortedByRecent: null, currency: "GBP" };
  const cap = Date.parse(s.capturedAt);
  const rows = Array.from({ length: n }, (_, k): MarketRow => ({ snapshotId: id, itemId: `${id}-${k}`, title: "Fabrizo FZ026 Lint Remover", price: 24 + (k % 3), postage: 0, currency: "GBP", condition: "Brand New", seller: `s${k % 6}`, status: "sold", endedAt: new Date(cap - (spanDays * DAY * k) / Math.max(1, n - 1)).toISOString(), quantitySold: null, bestOffer: "none", promoted: false, position: k + 1, observedAt: s.capturedAt, matchClass: "STRONG", matchScore: 88 }));
  return { s, rows };
}

const profitLines = (supplier: number | null) => [
  { label: "Selling price", amount: 25, certainty: "ESTIMATE" as const, note: "" },
  { label: "Supplier price", amount: supplier === null ? null : -supplier, certainty: supplier === null ? ("UNKNOWN" as const) : ("KNOWN" as const), note: "" },
];

function brief(over: Partial<SummaryInput["brief"]> = {}): SummaryInput["brief"] {
  return {
    decision: "WATCH",
    strength: "MODERATE",
    strengthReasons: ["Two capture days"],
    thinks: ["Estimated profit £6.20 per sale (25% margin) before your postage — meets your minimums."],
    next: [{ label: "Set your postage cost", href: "/settings#fees", why: "Profit excludes postage" }],
    missing: [],
    profit: { lines: profitLines(12.99), net: 6.2, marginPct: 25, certainty: "ESTIMATE", excludesPostage: true, note: "", inputs: { supplierPrice: 12.99, supplierShipping: 0, salePrice: 25, salePriceNote: "", ownPostage: null } },
    ...over,
  } as SummaryInput["brief"];
}

function input(m: ReturnType<typeof buildMarketIntelligence>, period: Period, over: Partial<SummaryInput> = {}): SummaryInput {
  const rank = Object.fromEntries(PERIODS.map((p) => [p, marketRank(rankInputFor(m, null, p), [])])) as SummaryInput["rank"];
  return { productId: "p1", period, currency: "GBP", brief: brief(), market: m, rank, evidence: null, facts: { title: true, brand: true, model: true, identifier: true, category: false }, supplierPricePoints: 1, ...over };
}

const empty = () => buildMarketIntelligence({ productId: "p1", category: null, snapshots: [], rows: [], now: NOW });
function activePage(id: string, sellers: string[]): { s: MarketSnapshot; rows: MarketRow[] } {
  const s: MarketSnapshot = { id, capturedAt: ago(0), kind: "search", query: "fabrizo fz026", pageNumber: 1, totalResults: sellers.length, rowsOnPage: sellers.length, sortedByRecent: null, currency: "GBP" };
  return { s, rows: sellers.map((seller, k): MarketRow => ({ snapshotId: id, itemId: `${id}-a${k}`, title: "Fabrizo FZ026 Lint Remover", price: 25 + (k % 3), postage: 0, currency: "GBP", condition: "Brand New", seller, status: "active", endedAt: null, quantitySold: null, bestOffer: "none", promoted: false, position: k + 1, observedAt: s.capturedAt, matchClass: "STRONG", matchScore: 85 })) };
}
const observed = (withActive = true) => {
  const a = soldPage("a", 0, 40, 80);
  const b = soldPage("b", 9, 30, 60);
  const c = activePage("c", ["s1", "s2", "s3", "s4"]);
  const pages = withActive ? [a, b, c] : [a, b];
  return buildMarketIntelligence({ productId: "p1", category: null, snapshots: pages.map((x) => x.s), rows: pages.flatMap((x) => x.rows), now: NOW });
};

describe("ADHD-first product summary", () => {
  it("never says UNKNOWN or zero when nothing was captured — each gap says what fills it", () => {
    const s = productSummary(input(empty(), "30d", { brief: brief({ profit: { ...brief().profit, net: null, marginPct: null, certainty: "UNKNOWN", note: "Needs a selling price" } }) }));
    expect(s.tiles.map((t) => t.key)).toEqual(["source", "rank", "demand", "trend", "competition", "price", "profit", "confidence"]);
    const json = JSON.stringify(s);
    expect(json).not.toMatch(/UNKNOWN|Unknown/);
    const t = Object.fromEntries(s.tiles.map((x) => [x.key, x]));
    expect(t.demand.value).toBe("NEEDS MARKET DATA");
    expect(t.demand.state).toBe("gap");
    expect(t.rank.value).toBe("NEEDS MARKET DATA");
    expect(t.price.value).toBe("NEEDS MARKET DATA");
    expect(t.profit.value).toBe("NEEDS EVIDENCE");
    expect(s.next.some((a) => a.href === "/companion?product=p1&market=1")).toBe(true);
    expect(s.progress.find((p) => p.key === "market")!.status).toBe("missing");
    expect(s.progress.find((p) => p.key === "market")!.detail).toBe("WAITING FOR MARKET DATA");
  });

  it("shows measured product-level demand, sold price and competition for the chosen period only", () => {
    const m = observed();
    const s30 = productSummary(input(m, "30d"));
    const d = s30.tiles.find((t) => t.key === "demand")!;
    expect(d.state).toBe("measured");
    expect(d.detail).toMatch(/sold \/ 30 days · sold results matched to this product/);
    expect(s30.tiles.find((t) => t.key === "price")!.value).toMatch(/^£2[4-6]\.\d\d$/);
    expect(s30.tiles.find((t) => t.key === "competition")!.state).toBe("measured");
    // sold pages alone don't show who is selling now: competition is named as a gap, not guessed
    const soldOnly = productSummary(input(observed(false), "30d")).tiles.find((t) => t.key === "competition")!;
    expect(soldOnly).toMatchObject({ value: "NEEDS MARKET DATA", state: "gap" });
    // the profit tile is the case's figure, with its certainty and the postage caveat
    const p = s30.tiles.find((t) => t.key === "profit")!;
    expect(p).toMatchObject({ value: "£6.20", state: "minimum" });
    expect(p.detail).toMatch(/ESTIMATED · 25% margin · before your postage/);
    // 1Y has no history yet: named, never zero
    const s1y = productSummary(input(m, "1y"));
    const d1y = s1y.tiles.find((t) => t.key === "demand")!;
    expect(d1y.state === "minimum" || d1y.value === "NO HISTORY YET").toBe(true);
    expect(s1y.periodLabel).toBe("1Y");
    expect(s1y.periodNote).toMatch(/doesn't change with this selector/);
  });

  it("ranks only against enough comparables and never claims eBay-wide position", () => {
    const m = observed();
    const s = productSummary(input(m, "30d"));
    const r = s.tiles.find((t) => t.key === "rank")!;
    expect(r.value).toBe("BUILDING MARKET BENCHMARK");
    expect(JSON.stringify(s)).not.toMatch(/#1|on eBay overall|best seller on eBay/i);
  });

  it("caps WHY at three short lines — a concern leads only when it drives an AVOID — and NEXT at three", () => {
    const m = observed();
    const thinks = ["Concern: VeRO brand — check the brand's rules", "Estimated profit £6.20 per sale", "x1", "x2", "x3", "x4"];
    const s = productSummary(input(m, "30d", { brief: brief({ thinks, next: [{ label: "A" }, { label: "B" }, { label: "C" }, { label: "D" }] }) }));
    expect(s.why.length).toBeLessThanOrEqual(3);
    expect(s.why.join(" ")).not.toMatch(/VeRO/); // a WATCH isn't explained by category speculation
    expect(new Set(s.why).size).toBe(s.why.length);
    expect(s.next.map((n) => n.label)).toEqual(["A", "B", "C"]);
    const avoid = productSummary(input(m, "30d", { brief: brief({ decision: "AVOID", thinks }) }));
    expect(avoid.why[0]).toBe("VeRO brand");
  });

  it("evidence progress reflects what is actually held", () => {
    const m = observed();
    const s = productSummary(input(m, "30d", { supplierPricePoints: 3, evidence: { research: null, supplier: null, trend: null, ownSales: null } }));
    const st = Object.fromEntries(s.progress.map((p) => [p.key, p.status]));
    expect(st).toMatchObject({ facts: "done", supplier: "partial", market: "done", history: "done", own: "missing" });
  });

  it("parses the period from the URL, defaulting to 30D", () => {
    expect(parsePeriod("7d")).toBe("7d");
    expect(parsePeriod("1y")).toBe("1y");
    expect(parsePeriod("bogus")).toBe("30d");
    expect(parsePeriod(undefined)).toBe("30d");
  });
});

describe("eBay search links the user opens", () => {
  it("keeps the type with brand and model, removes marketing copy, and never fetches anything", async () => {
    const { marketQuery, ebaySearchLinks } = await import("@/lib/market/search-links");
    expect(marketQuery({ title: "Fabrizo FZ026/00 Lint Remover", brand: "Fabrizo", model: "FZ026/00" })).toBe("Fabrizo lint remover FZ026/00");
    expect(marketQuery({ title: "Steel Desktop Pen Holder with 3 Compartments for the Office" })).toBe("steel desktop pen holder 3 compartments");
    const l = ebaySearchLinks("Fabrizo FZ026/00");
    expect(l.sold).toBe("https://www.ebay.co.uk/sch/i.html?_nkw=Fabrizo+FZ026%2F00&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240");
    expect(l.active).toBe("https://www.ebay.co.uk/sch/i.html?_nkw=Fabrizo+FZ026%2F00&_ipg=240");
  });
});
