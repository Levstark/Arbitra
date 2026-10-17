import { describe, expect, it } from "vitest";
import { identifyMatch } from "@/lib/market/identity";
import { cleanObservations, soldCoverage } from "@/lib/market/observations";
import { allWindows } from "@/lib/market/history";
import { salesVelocity, thresholds, levelFor, trendFor, demandText, trendText } from "@/lib/market/velocity";
import { priceIntelligence, removeOutliers } from "@/lib/market/price";
import { competitionIntelligence } from "@/lib/market/competition";
import { marketRank, rankScore, MIN_COMPARABLES, type RankInput } from "@/lib/market/ranking";
import { seasonality } from "@/lib/market/seasonality";
import { marketConfidence } from "@/lib/market/confidence";
import { buildMarketIntelligence, marketEvidence, rankInputFor } from "@/lib/market/intelligence";
import type { MarketRow, MarketSnapshot, MatchClass } from "@/lib/market/types";

const NOW = new Date("2026-10-17T12:00:00Z");
const DAY = 86_400_000;
const ago = (d: number) => new Date(NOW.getTime() - d * DAY).toISOString();

let seq = 0;
function snap(capturedDaysAgo: number, over: Partial<MarketSnapshot> = {}): MarketSnapshot {
  seq++;
  return { id: `s${seq}`, capturedAt: ago(capturedDaysAgo), kind: "sold", query: "philips lint remover", pageNumber: 1, totalResults: null, rowsOnPage: 0, sortedByRecent: true, currency: "GBP", ...over };
}

/** n sold rows, newest first, spread evenly over `spanDays` before the capture. */
function soldRows(s: MarketSnapshot, n: number, spanDays: number, over: Partial<MarketRow> & { priceOf?: (i: number) => number | null } = {}): MarketRow[] {
  const cap = Date.parse(s.capturedAt);
  const rows = Array.from({ length: n }, (_, i): MarketRow => ({
    snapshotId: s.id,
    itemId: `${s.id}-${i}`,
    title: "Philips Lint Remover GC026 Fabric Shaver",
    price: over.priceOf ? over.priceOf(i) : 24 + (i % 5),
    postage: 0,
    currency: "GBP",
    condition: "Brand New",
    seller: `seller${i % 7}`,
    status: "sold",
    endedAt: new Date(cap - (spanDays * DAY * i) / Math.max(1, n - 1)).toISOString(),
    quantitySold: null,
    bestOffer: "none",
    promoted: false,
    position: i + 1,
    observedAt: s.capturedAt,
    matchClass: "STRONG",
    matchScore: 85,
    ...over,
  }));
  s.rowsOnPage = Math.max(s.rowsOnPage, rows.length);
  return rows;
}

function activeRows(s: MarketSnapshot, sellers: string[], over: Partial<MarketRow> = {}): MarketRow[] {
  s.kind = "search";
  const rows = sellers.map((seller, i): MarketRow => ({ snapshotId: s.id, itemId: `${s.id}-a${i}`, title: "Philips Lint Remover GC026", price: 25 + (i % 4), postage: 0, currency: "GBP", condition: "Brand New", seller, status: "active", endedAt: null, quantitySold: null, bestOffer: "none", promoted: i % 3 === 0, position: i + 1, observedAt: s.capturedAt, matchClass: "STRONG", matchScore: 82, ...over }));
  s.rowsOnPage = rows.length;
  return rows;
}

const SOURCE = { title: "Philips GC026/00 Lint Remover Fabric Shaver, Blue", brand: "Philips", model: "GC026/00", gtin: "8710103878826", color: "Blue" };

describe("ProductIdentity", () => {
  it("EXACT when an identifier agrees (GTIN or same ASIN)", () => {
    const m = identifyMatch(SOURCE, { title: "Philips GC026 Lint Remover - Blue", brand: "Philips", gtin: "8710103878826", color: "Blue" });
    expect(m.matchClass).toBe("EXACT");
    expect(m.label).toMatch(/^EXACT MATCH — \d+%$/);
    expect(m.matched.join(" ")).toMatch(/barcode|GTIN|EAN/i);
    expect(identifyMatch({ title: "Fountain", asin: "B0PETLIB01" }, { title: "Fountain", asin: "b0petlib01" }).matchClass).toBe("EXACT");
  });
  it("STRONG for the same item by brand, type and attributes without an identifier", () => {
    const m = identifyMatch(SOURCE, { title: "Philips Lint Remover GC026 Fabric Shaver Blue Brand New" });
    expect(["STRONG", "EXACT"]).toContain(m.matchClass);
    expect(m.score).toBeGreaterThanOrEqual(75);
  });
  it("WEAK or NOT A MATCH for variants, multipacks and accessories — never counted", () => {
    expect(["WEAK", "NONE"]).toContain(identifyMatch(SOURCE, { title: "Philips GC026 Lint Remover 3 Pack Blue", brand: "Philips" }).matchClass);
    expect(identifyMatch(SOURCE, { title: "Replacement blades for Philips GC026 lint remover" }).matchClass).toBe("NONE");
    expect(identifyMatch(SOURCE, { title: "Bluetooth speaker waterproof" }).matchClass).toBe("NONE");
    const red = identifyMatch(SOURCE, { title: "Philips GC026 Lint Remover Red", brand: "Philips", color: "Red" });
    expect(["EXACT", "STRONG"]).not.toContain(red.matchClass);
  });
});

describe("MarketObservation — data quality", () => {
  it("drops identical re-captures, pagination/sponsored duplicates and counts every issue", () => {
    const a = snap(1);
    const b = { ...a, id: "dup" }; // same page captured twice the same day
    const rows = soldRows(a, 6, 5);
    rows.push({ ...rows[0], position: 99, promoted: true }); // sponsored copy of the first result
    const copy = rows.map((r) => ({ ...r, snapshotId: "dup" }));
    const c = cleanObservations([a, b], [...rows, ...copy], { now: NOW });
    expect(c.snapshots).toHaveLength(1);
    expect(c.soldEvents).toHaveLength(6);
    expect(c.issues.find((i) => i.code === "DUPLICATE_SNAPSHOT")?.count).toBe(1);
    expect(c.issues.find((i) => i.code === "DUPLICATE_ROW")?.count).toBe(1);
  });
  it("rejects future and stale dates, other currencies and malformed prices; Best Offer sales keep no price", () => {
    const s = snap(0);
    const rows = soldRows(s, 5, 4);
    rows[0].endedAt = ago(-5); // after the capture
    rows[1].endedAt = ago(500); // too old
    rows[2].currency = "USD";
    rows[3].price = -3;
    rows[4].bestOffer = "accepted";
    const c = cleanObservations([s], rows, { now: NOW });
    const codes = Object.fromEntries(c.issues.map((i) => [i.code, i.count]));
    expect(codes).toMatchObject({ FUTURE_DATE: 1, STALE_DATE: 1, NON_GBP: 1, MALFORMED_PRICE: 1, BEST_OFFER_PRICE: 1 });
    expect(c.soldEvents).toHaveLength(3); // the two undated rows aren't dated sales
    expect(c.soldEvents.find((e) => e.bestOffer === "accepted")?.price).toBeNull();
  });
  it("covers ~90 days only when a page lists every result; date-ordered pages cover their span; other orders are samples", () => {
    const full = snap(0, { totalResults: 8 });
    const fullRows = soldRows(full, 8, 60);
    const recent = snap(0, { totalResults: 500 });
    const recentRows = soldRows(recent, 20, 6);
    const shuffled = snap(0, { totalResults: 500, sortedByRecent: null });
    const shuffledRows = soldRows(shuffled, 6, 30).reverse().map((r, i) => ({ ...r, endedAt: i % 2 ? ago(3) : ago(25) }));
    expect(Math.round((soldCoverage([full], fullRows).intervals[0].to - soldCoverage([full], fullRows).intervals[0].from) / DAY)).toBeGreaterThanOrEqual(90);
    const cov = soldCoverage([recent], recentRows);
    const span = (cov.intervals[0].to - cov.intervals[0].from) / DAY;
    expect(span).toBeGreaterThanOrEqual(6);
    expect(span).toBeLessThan(7); // oldest sale's day → capture time
    expect(soldCoverage([shuffled], shuffledRows).sampleSnapshots).toBe(1);
  });
});

describe("Historical windows and SalesVelocity", () => {
  it("7-day and 30-day velocity are measured only on covered days; thin coverage gives a minimum", () => {
    const s = snap(0, { totalResults: 1000 });
    const rows = soldRows(s, 40, 20); // 40 sales over the last 20 days, date-ordered page
    const c = cleanObservations([s], rows, { now: NOW });
    const w = allWindows(c.soldEvents, soldCoverage(c.snapshots, c.rows), NOW);
    expect(w["7d"].coverage).toBe("FULL");
    expect(w["7d"].ratePer30).toBeGreaterThan(50);
    expect(w["30d"].coverage).toBe("PARTIAL"); // 20 of 30 days
    expect(w["30d"].ratePer30).toBeCloseTo((40 / 20.5) * 30, 0); // covered from the oldest sale's day
    expect(w["3m"].coverage).toBe("MINIMUM"); // 20 of 90 days → only a floor
    expect(w["3m"].minimumPer30).toBeCloseTo((40 / 90) * 30, 0);
    const v = salesVelocity(w, { historyDays: 20 });
    expect(v.windows["30d"].level).toBe("HIGH");
    expect(v.windows["7d"].level).toBe("VERY_HIGH");
    expect(v.windows["3m"].atLeast).toBe(true);
    expect(demandText(v.windows["3m"])).toMatch(/^AT LEAST /);
    expect(v.windows["1y"].gap === null ? "" : demandText(v.windows["1y"])).not.toMatch(/UNKNOWN/);
  });
  it("90-, 180- and 365-day trends come from history captured over time — never back-filled", () => {
    // complete pages (all results visible) captured every 90 days: recent quarter busier than before
    const snaps: MarketSnapshot[] = [];
    const rows: MarketRow[] = [];
    const perQuarter = [30, 22, 12, 10, 9]; // newest first
    perQuarter.forEach((n, q) => {
      const s = snap(q * 90 + 1, { totalResults: n });
      snaps.push(s);
      rows.push(...soldRows(s, n, 85));
    });
    const c = cleanObservations(snaps, rows, { now: NOW });
    const cov = soldCoverage(c.snapshots, c.rows);
    const w = allWindows(c.soldEvents, cov, NOW);
    const v = salesVelocity(w, { historyDays: 365 });
    expect(w["1y"].coverage).toBe("FULL");
    expect(v.windows["3m"].trend).toMatch(/RISING/);
    expect(v.windows["6m"].trend).toMatch(/RISING/);
    expect(v.windows["1y"].trendGap).toBe("NO_HISTORY_YET"); // the year before isn't covered
    expect(trendText(v.windows["1y"])).toBe("NO HISTORY YET");
  });
  it("no captures → plain gaps (NEEDS MARKET DATA / NO HISTORY YET), Product Research only as a labelled search-level fallback", () => {
    const w = allWindows([], { intervals: [], sampleSnapshots: 0 }, NOW);
    const v = salesVelocity(w, { historyDays: 0 });
    expect(v.windows["30d"].gap).toBe("NEEDS_MARKET_DATA");
    expect(v.windows["1y"].gap).toBe("NO_HISTORY_YET");
    expect(v.patterns).toContain("INSUFFICIENT_HISTORY");
    const r = salesVelocity(w, { historyDays: 0, research: { ratePer30: 45, periodDays: 90, query: "lint remover" } });
    expect(r.windows["30d"].scope).toBe("search");
    expect(r.windows["1y"].scope).toBeNull(); // a 90-day research period says nothing about a year
    expect(r.sellingNowPer30).toBe(45);
  });
  it("levels and trends use the strong-sales setting and need enough sales", () => {
    const t = thresholds(30);
    expect([levelFor(61, t), levelFor(30, t), levelFor(10, t), levelFor(3, t), levelFor(1, t)]).toEqual(["VERY_HIGH", "HIGH", "MODERATE", "LOW", "VERY_LOW"]);
    expect(trendFor(20, 10, 20, 10)).toBe("RISING_FAST");
    expect(trendFor(10, 10, 10, 10)).toBe("STABLE");
    expect(trendFor(5, 10, 5, 10)).toBe("DECLINING_FAST");
    expect(trendFor(2, 1, 2, 1)).toBeNull(); // too few to tell
  });
  it("detects a recent spike", () => {
    const s = snap(0, { totalResults: 33 });
    const rows = [...soldRows(s, 20, 5), ...soldRows({ ...s }, 13, 80).map((r, i) => ({ ...r, itemId: `old${i}`, endedAt: ago(10 + i * 6) }))];
    s.rowsOnPage = 33;
    const c = cleanObservations([s], rows, { now: NOW });
    const v = salesVelocity(allWindows(c.soldEvents, soldCoverage(c.snapshots, c.rows), NOW), { historyDays: 90 });
    expect(v.patterns).toContain("RECENT_SPIKE");
  });
});

describe("PriceIntelligence", () => {
  it("prefers the median, removes outliers, keeps postage separate and leaves Best Offer prices out", () => {
    const s = snap(0, { totalResults: 12 });
    const rows = soldRows(s, 12, 20, { priceOf: (i) => (i === 3 ? 240 : 26 + (i % 3)), postage: 2.5 });
    rows[5].bestOffer = "accepted";
    const c = cleanObservations([s], rows, { now: NOW });
    const p = priceIntelligence(c.soldEvents, c.active, NOW, 30);
    expect(p.basis).toBe("sold");
    expect(p.outliers).toBe(1);
    expect(p.median).toBeGreaterThanOrEqual(26);
    expect(p.median).toBeLessThanOrEqual(28);
    expect(p.medianPostage).toBe(2.5);
    expect(p.medianTotal).toBeCloseTo((p.median as number) + 2.5, 1);
    expect(p.bestOfferExcluded).toBe(1);
    expect(p.stability).toBe("STABLE");
    expect(p.band).not.toBeNull();
    expect(removeOutliers([10, 11, 12, 100]).outliers).toBe(1);
  });
  it("falls back to asking prices, labelled", () => {
    const s = snap(0);
    const c = cleanObservations([s], activeRows(s, ["a", "b", "c"]), { now: NOW });
    expect(priceIntelligence(c.soldEvents, c.active, NOW, 30).basis).toBe("asking");
  });
});

describe("CompetitionIntelligence", () => {
  it("measures sellers, concentration, promoted share and explains why", () => {
    const s = snap(1);
    const sellers = ["big", "big", "big", "big", "big", "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m"];
    const c = cleanObservations([s], activeRows(s, sellers), { now: NOW });
    const k = competitionIntelligence(c.active, c.soldEvents, NOW, 30, { salesPer30: 20 });
    expect(k.sellers).toBe(14);
    expect(k.topSellerShare).toBeCloseTo(5 / 18, 2);
    expect(k.level).toBe("MODERATE");
    expect(k.reasons.join(" ")).toMatch(/14 sellers across 18 current matching listings/);
    expect(k.reasons.join(" ")).toMatch(/Top seller has 28%/);
    const dominated = cleanObservations([s], activeRows(s, ["big", "big", "big", "big", "x", "y"]), { now: NOW });
    expect(competitionIntelligence(dominated.active, [], NOW, 30).largeSellerDominance).toBe(true);
  });
  it("falls back to Product Research seller counts (search-level) and asks for captures otherwise", () => {
    expect(competitionIntelligence([], [], NOW, 30, { researchSellers: { count: 22, query: "lint remover" } })).toMatchObject({ level: "HIGH", scope: "search" });
    expect(competitionIntelligence([], [], NOW, 30).gap).toBe("NEEDS_MARKET_DATA");
  });
});

describe("MarketRanking", () => {
  const base = (id: string, rate: number, over: Partial<RankInput> = {}): RankInput => ({ productId: id, category: "Home", ratePer30: rate, atLeast: false, scope: "product", consistency: 0.5, competition: "MODERATE", listingsPerMonthlySale: 1, priceStability: "STABLE", evidence: "MODERATE", soldCount: 15, ...over });
  it("ranks against observed comparables and never claims eBay-wide positions", () => {
    const universe = Array.from({ length: 24 }, (_, i) => base(`p${i}`, i + 1));
    const top = marketRank(base("me", 90), universe, { periodLabel: "30 days" });
    expect(top.status).toBe("RANKED");
    expect(top.bucket).toBe("TOP_5");
    expect(top.text).toMatch(/^Top \d+% among the 25 comparable Home products Arbitra has observed \(30 days\)$/);
    expect(top.text).not.toMatch(/#1|on eBay|best-?selling item/i);
    const low = marketRank(base("me", 0.2, { competition: "VERY_HIGH", evidence: "WEAK" }), universe);
    expect(low.bucket).toBe("BOTTOM_25");
    expect(rankScore(base("x", 30))).toBeGreaterThan(rankScore(base("y", 30, { evidence: "WEAK", soldCount: 1 })));
  });
  it("refuses to rank with too few comparables or no market data", () => {
    expect(marketRank(base("me", 20), [base("a", 3), base("b", 5)]).status).toBe("NOT_ENOUGH_COMPARABLES");
    expect(MIN_COMPARABLES).toBe(5);
    expect(marketRank(base("me", 20, { ratePer30: null }), []).status).toBe("NEEDS_MARKET_DATA");
  });
});

describe("Seasonality", () => {
  it("needs ~a year of history to confirm; otherwise says POSSIBLE / LIKELY", () => {
    const xmas = { evergreen: false, best: { name: "Christmas", kind: "event" as const } };
    expect(seasonality(new Map(), 40, [], xmas).label).toBe("POSSIBLY EVENT-DRIVEN (Christmas)");
    expect(seasonality(new Map(), 40, [], { evergreen: true, best: null }).label).toBe("LIKELY EVERGREEN");
    const months = new Map([["2025-12", 40], ["2026-01", 4], ["2026-03", 3], ["2026-06", 3], ["2026-09", 4]]);
    expect(seasonality(months, 330, [], xmas)).toMatchObject({ seasonClass: "EVENT_DRIVEN", possible: false, peakMonth: "12" });
    const flat = new Map(Array.from({ length: 12 }, (_, i) => [`2026-${String(i + 1).padStart(2, "0")}`, 5]));
    expect(seasonality(flat, 360, [], null).seasonClass).toBe("EVERGREEN");
    expect(seasonality(flat, 360, ["DECLINING_INTEREST"], null).seasonClass).toBe("DECLINING");
  });
});

describe("EvidenceConfidence", () => {
  it("one capture can't be STRONG; copies aren't independent; stale evidence weakens; contradictions drop a level", () => {
    const s = snap(1, { totalResults: 1000 });
    const rows = soldRows(s, 30, 20);
    const one = cleanObservations([s], rows, { now: NOW });
    expect(marketConfidence({ ...one, now: NOW, historyDays: 20 }).level).toBe("MODERATE");
    const s2 = snap(8, { totalResults: 1000 });
    const two = cleanObservations([s, s2], [...rows, ...soldRows(s2, 30, 20)], { now: NOW });
    expect(marketConfidence({ ...two, now: NOW, historyDays: 28 }).level).toBe("STRONG");
    expect(marketConfidence({ ...two, now: NOW, historyDays: 28, contradiction: "x" }).level).toBe("MODERATE");
    const old = snap(45, { totalResults: 1000 });
    const stale = cleanObservations([old], soldRows(old, 30, 20), { now: NOW });
    expect(marketConfidence({ ...stale, now: NOW, historyDays: 20 }).level).toBe("WEAK");
    const single = snap(1);
    const lone = cleanObservations([single], soldRows(single, 1, 0), { now: NOW });
    const c = marketConfidence({ ...lone, now: NOW, historyDays: 0 });
    expect(c.level).toBe("WEAK");
    expect(c.score).toBeLessThanOrEqual(49);
  });
});

describe("MarketIntelligence orchestrator", () => {
  function input(over: { matchClass?: MatchClass; research?: boolean } = {}) {
    const s1 = snap(1, { totalResults: 1000 });
    const s2 = snap(6, { totalResults: 1000 });
    const a = snap(1);
    const rows = [...soldRows(s1, 30, 20, { matchClass: over.matchClass ?? "STRONG" }), ...soldRows(s2, 30, 20, { matchClass: over.matchClass ?? "STRONG" }), ...activeRows(a, ["a", "b", "c", "d", "e", "f"])];
    return { productId: "p1", category: "Home", snapshots: [s1, s2, a], rows, now: NOW, research: over.research ? { query: "lint remover", totalSold: 900, periodDays: 90, sellerCount: 40, observedAt: ago(2) } : null };
  }
  it("produces one consistent picture per period and a compact decision summary", () => {
    const m = buildMarketIntelligence(input());
    expect(m.hasMarketData).toBe(true);
    expect(m.periods["30d"].velocity.level).not.toBeNull();
    expect(m.periods["30d"].price.basis).toBe("sold");
    expect(m.periods["30d"].competition.scope).toBe("product");
    const e = marketEvidence(m);
    expect(e.demandScope).toBe("product");
    expect(e.typicalPrice).not.toBeNull();
    expect(e.confidence).toBe("STRONG");
    const r = rankInputFor(m, "Home", "30d");
    expect(r.ratePer30).toBe(m.periods["30d"].velocity.ratePer30);
  });
  it("possible/weak matches never become this product's sales", () => {
    const m = buildMarketIntelligence(input({ matchClass: "POSSIBLE" }));
    expect(m.counts.sales).toBe(0);
    expect(m.periods["30d"].velocity.level).toBeNull();
    expect(m.periods["30d"].velocity.gap).toBe("NOT_MEASURED_YET");
    expect(m.periods["30d"].velocity.summary).toMatch(/none confirmed as this exact product/);
    expect(m.issues.find((i) => i.code === "NOT_SAME_PRODUCT")).toBeTruthy();
  });
  it("flags research that contradicts the matched sales", () => {
    const m = buildMarketIntelligence({ ...input({ research: true }), research: { query: "lint remover", totalSold: 3, periodDays: 90, sellerCount: 4, observedAt: ago(2) } });
    expect(m.contradiction).toMatch(/far above your Product Research/);
  });
});
