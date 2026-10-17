import { describe, expect, it } from "vitest";
import type { EvidenceGap } from "@/lib/analyst/decision";
import { buildMarketIntelligence } from "@/lib/market/intelligence";
import { marketCoverage, orchestrateResearch, type OrchestratorInput } from "@/lib/market/orchestrator";
import type { MarketRow, MarketSnapshot } from "@/lib/market/types";

const NOW = new Date("2026-10-17T12:00:00Z");
const DAY = 86_400_000;
const ago = (d: number) => new Date(NOW.getTime() - d * DAY).toISOString();
const TITLE = "STATUS 4 Way Extension Lead 1m White 4WS1M20";
const IDENTITY = { title: "STATUS 4 Way Socket Extension Lead, 1m Cable, White (4WS1M20)", brand: "STATUS", model: "4WS1M20" };

function soldPage(id: string, daysAgo: number, n: number): { s: MarketSnapshot; rows: MarketRow[] } {
  const s: MarketSnapshot = { id, capturedAt: ago(daysAgo), kind: "sold", query: "STATUS 4 way extension lead 1m white 4WS1M20", pageNumber: 1, totalResults: n, rowsOnPage: n, sortedByRecent: null, currency: "GBP" };
  const rows = Array.from({ length: n }, (_, k): MarketRow => ({ snapshotId: id, itemId: `${id}-${k}`, title: TITLE, price: 11.99 + (k % 3), postage: 0, currency: "GBP", condition: "New", seller: `seller${k % 9}`, status: "sold", endedAt: new Date(Date.parse(s.capturedAt) - (k * 28 * DAY) / Math.max(1, n - 1)).toISOString(), quantitySold: null, bestOffer: "none", promoted: false, position: k + 1, observedAt: s.capturedAt, matchClass: "STRONG", matchScore: 90 }));
  return { s, rows };
}
function activePage(id: string, daysAgo: number, sellers: string[]): { s: MarketSnapshot; rows: MarketRow[] } {
  const s: MarketSnapshot = { id, capturedAt: ago(daysAgo), kind: "search", query: "STATUS 4 way extension lead 1m white 4WS1M20", pageNumber: 1, totalResults: sellers.length, rowsOnPage: sellers.length, sortedByRecent: null, currency: "GBP" };
  return { s, rows: sellers.map((seller, k): MarketRow => ({ snapshotId: id, itemId: `${id}-a${k}`, title: TITLE, price: 12.49, postage: 0, currency: "GBP", condition: "New", seller, status: "active", endedAt: null, quantitySold: null, bestOffer: "none", promoted: false, position: k + 1, observedAt: s.capturedAt, matchClass: "STRONG", matchScore: 88 })) };
}
const intel = (pages: Array<{ s: MarketSnapshot; rows: MarketRow[] }>, decision = "WATCH") => buildMarketIntelligence({ identity: IDENTITY, decision, productId: "p1", category: null, snapshots: pages.map((x) => x.s), rows: pages.flatMap((x) => x.rows), now: NOW });

const DEMAND_GAP: EvidenceGap = { key: "demand", label: "Demand evidence", why: "Nothing shows this item actually sells.", blocking: true, actions: [{ label: "Capture eBay sold results", href: "/companion?product=p1&market=1" }, { label: "Import eBay Product Research", href: "/data?tab=research" }, { label: "Import your Seller Hub sales", href: "/data?tab=orders" }] };
const SALE_GAP: EvidenceGap = { key: "sale_price", label: "A selling price", why: "There is no sold price to price against.", blocking: true, actions: [{ label: "Import eBay Product Research", href: "/data?tab=research" }, { label: "Set a target price", href: "#profit" }] };
const POSTAGE_GAP: EvidenceGap = { key: "postage", label: "Your postage cost", why: "Profit shown EXCLUDES what you pay to post each order.", blocking: false, actions: [{ label: "Set your postage cost", href: "/settings#fees" }] };

const input = (over: Partial<OrchestratorInput>): OrchestratorInput => ({ productId: "p1", market: intel([]), evidence: null, decision: "RESEARCH_REQUIRED", gaps: [DEMAND_GAP, SALE_GAP], facts: { title: true, brand: true, model: true, identifier: true }, supplierPrice: 4.98, productResearchAvailable: false, now: NOW, ...over });

describe("MarketResearchOrchestrator", () => {
  it("nothing captured: ONE primary action — GET EBAY MARKET DATA — and Product Research is never offered without access", () => {
    const plan = orchestrateResearch(input({}));
    expect(plan.state).toBe("RESEARCH_REQUIRED");
    expect(plan.nextAction).toMatchObject({ kind: "GET_EBAY_MARKET_DATA", label: "GET EBAY MARKET DATA", href: "/companion?product=p1&market=1" });
    expect(plan.followUps.some((a) => /product research/i.test(a.label))).toBe(false);
    expect(plan.followUps.length).toBeLessThanOrEqual(2);
    expect(plan.coverage.level).toBe("NONE");
    expect(plan.query).toBe("STATUS 4 way extension lead 1m white 4WS1M20");
    const ev = Object.fromEntries(plan.evidence.map((e) => [e.key, e]));
    expect(ev.sold.status).toBe("missing");
    expect(ev.active.status).toBe("missing");
    expect(ev.product_research).toMatchObject({ status: "optional", detail: "Not available on your account — not needed" });
    expect(plan.missing).toEqual(["eBay sold market", "eBay active market", "Market history"]);
  });

  it("with Product Research access, importing it is an optional extra — never the primary step", () => {
    const plan = orchestrateResearch(input({ productResearchAvailable: true, decision: "WATCH", market: intel([soldPage("s", 0, 12), activePage("a", 0, ["a", "b", "c", "d"])]), gaps: [POSTAGE_GAP, { ...SALE_GAP, blocking: false }] }));
    expect(plan.nextAction.kind).not.toBe("GET_EBAY_MARKET_DATA");
    expect(plan.evidence.find((e) => e.key === "product_research")!.detail).toMatch(/Optional/);
  });

  it("sold captured but no active listings: still GET EBAY MARKET DATA, asking for the competition side", () => {
    const plan = orchestrateResearch(input({ market: intel([soldPage("s", 0, 12)]) }));
    expect(plan.state).toBe("PARTIAL");
    expect(plan.nextAction.kind).toBe("GET_EBAY_MARKET_DATA");
    expect(plan.nextAction.why).toMatch(/active listings/);
    expect(plan.coverage.level).toBe("LIMITED");
  });

  it("both sides fresh and the decision is SELL: CREATE LISTING", () => {
    const plan = orchestrateResearch(input({ decision: "SELL", gaps: [], market: intel([soldPage("s", 0, 24), activePage("a", 0, ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k"])], "SELL") }));
    expect(plan.state).toBe("READY");
    expect(plan.nextAction).toMatchObject({ kind: "CREATE_LISTING", href: "/studio/listing?product=p1" });
    expect(plan.coverage.level).toBe("GOOD");
    expect(plan.coverage.lines.join(" ")).toMatch(/24 matched sales/);
    expect(plan.coverage.lines.join(" ")).toMatch(/11 current matched listings/);
  });

  it("evidence complete but WATCH because postage isn't set: the next action fixes that gap", () => {
    const plan = orchestrateResearch(input({ decision: "WATCH", gaps: [POSTAGE_GAP], market: intel([soldPage("s", 0, 12), activePage("a", 0, ["a", "b", "c", "d"])]) }));
    expect(plan.nextAction).toMatchObject({ kind: "FIX_GAP", label: "Set your postage cost", href: "/settings#fees" });
  });

  it("captures older than a week: REFRESH MARKET DATA (history is kept, never overwritten)", () => {
    const plan = orchestrateResearch(input({ market: intel([soldPage("s", 10, 12), activePage("a", 10, ["a", "b", "c", "d"])]) }));
    expect(plan.state).toBe("STALE");
    expect(plan.freshness.label).toBe("STALE");
    expect(plan.nextAction.kind).toBe("REFRESH_MARKET_DATA");
    expect(plan.evidence.find((e) => e.key === "active")!.detail).toMatch(/refresh/i);
  });

  it("coverage is counts, not certainty — and never GOOD when stale", () => {
    const fresh = intel([soldPage("s", 0, 24), activePage("a", 0, Array.from({ length: 12 }, (_, k) => `s${k}`))]);
    expect(marketCoverage(fresh.research).level).toBe("GOOD");
    const stale = intel([soldPage("s", 9, 24), activePage("a", 9, Array.from({ length: 12 }, (_, k) => `s${k}`))]);
    expect(marketCoverage(stale.research).level).toBe("LIMITED");
  });
});
