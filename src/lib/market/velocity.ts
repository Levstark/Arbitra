import type { WindowStats } from "./history";
import { DEMAND_LABELS, DEMAND_ORDER, PERIOD_DAYS, PERIOD_LONG, PERIODS, TREND_LABELS, type DemandLevel, type EvidenceScope, type GapReason, type Period, type TrendLevel } from "./types";

/**
 * SalesVelocity — how fast the product sells in each window, and which way it's moving.
 *
 * Levels come from sales per 30 days relative to your "strong sales" setting (default 30):
 *   VERY HIGH ≥ 2× strong · HIGH ≥ strong · MODERATE ≥ ⅓ · LOW ≥ ⅒ · VERY LOW below.
 * A MINIMUM (thin coverage) only ever claims the level its floor reaches ("at least …").
 * Trend compares a window with the equal-length window before it, only when both are measured
 * and there are enough sales to tell. Review counts, Amazon "bought in past month" and Google
 * Trends never enter here — only dated eBay sales (or, as a labelled fallback, Product Research).
 */

export interface VelocityThresholds {
  veryHigh: number;
  high: number;
  moderate: number;
  low: number;
}

export function thresholds(strongSales30 = 30): VelocityThresholds {
  const s = Math.max(1, strongSales30);
  return { veryHigh: 2 * s, high: s, moderate: s / 3, low: s / 10 };
}

export function levelFor(ratePer30: number, t: VelocityThresholds): DemandLevel {
  if (ratePer30 >= t.veryHigh) return "VERY_HIGH";
  if (ratePer30 >= t.high) return "HIGH";
  if (ratePer30 >= t.moderate) return "MODERATE";
  if (ratePer30 >= t.low) return "LOW";
  return "VERY_LOW";
}

export interface VelocityView {
  period: Period;
  level: DemandLevel | null;
  /** True when the level is a floor from thin coverage ("at least"). */
  atLeast: boolean;
  ratePer30: number | null;
  soldCount: number;
  coveredDays: number;
  days: number;
  scope: EvidenceScope | null;
  gap: GapReason | null;
  trend: TrendLevel | null;
  trendGap: GapReason | null;
  trendDetail: string;
  summary: string;
}

export type VelocityPattern = "RECENT_SPIKE" | "SUSTAINED_DEMAND" | "DECLINING_INTEREST" | "SEASONAL_PATTERN" | "INSUFFICIENT_HISTORY";
export const PATTERN_LABELS: Record<VelocityPattern, string> = {
  RECENT_SPIKE: "Recent spike",
  SUSTAINED_DEMAND: "Sustained demand",
  DECLINING_INTEREST: "Declining interest",
  SEASONAL_PATTERN: "Seasonal pattern",
  INSUFFICIENT_HISTORY: "Not enough history yet",
};

export interface VelocityResult {
  windows: Record<Period, VelocityView>;
  patterns: VelocityPattern[];
  /** Recent-weighted sales per 30 days for "is it selling NOW" (7D 40% · 30D 40% · 3M 20% of measured windows). */
  sellingNowPer30: number | null;
  sellingNowLevel: DemandLevel | null;
  sellingNowAtLeast: boolean;
  scope: EvidenceScope | null;
}

/** Product Research fallback: a search-level rate for windows no longer than its period. */
export interface ResearchRate {
  ratePer30: number;
  periodDays: number;
  query: string;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function trendFor(cur: number, prev: number, curCount: number, prevCount: number): TrendLevel | null {
  if (curCount + prevCount < 4) return null;
  if (prev <= 0) return cur > 0 && curCount >= 3 ? "RISING_FAST" : null;
  const r = cur / prev;
  if (r >= 1.5) return "RISING_FAST";
  if (r >= 1.15) return "RISING";
  if (r > 0.87) return "STABLE";
  if (r > 0.67) return "DECLINING";
  return "DECLINING_FAST";
}

function view(w: WindowStats, t: VelocityThresholds, research: ResearchRate | null): VelocityView {
  const long = PERIOD_LONG[w.period];
  let level: DemandLevel | null = null;
  let atLeast = false;
  let rate: number | null = null;
  let scope: EvidenceScope | null = null;
  let gap: GapReason | null = null;
  let summary: string;
  if (w.ratePer30 !== null && w.coveredSoldCount === 0 && w.possibleCount > 0) {
    // similar listings sold, but none is confirmed as this product: never call that "no demand"
    gap = "NOT_MEASURED_YET";
    summary = `${w.possibleCount} similar sale${w.possibleCount === 1 ? "" : "s"} seen, but none confirmed as this exact product — capture pages showing its brand and model`;
  } else if (w.ratePer30 !== null) {
    rate = w.ratePer30;
    level = levelFor(rate, t);
    scope = "product";
    summary = `${w.coveredSoldCount} matched sale${w.coveredSoldCount === 1 ? "" : "s"} on ${Math.round(w.coveredDays)} covered day${Math.round(w.coveredDays) === 1 ? "" : "s"} ≈ ${round1(rate)} per 30 days`;
  } else if (w.minimumPer30 !== null) {
    const floor = levelFor(w.minimumPer30, t);
    level = floor;
    atLeast = true;
    rate = w.minimumPer30;
    scope = "product";
    summary = `At least ${w.soldCount} matched sale${w.soldCount === 1 ? "" : "s"} in the ${long} — your captures don't cover every day, so this is a minimum`;
  } else if (research && research.periodDays >= w.days) {
    rate = research.ratePer30;
    level = levelFor(rate, t);
    scope = "search";
    summary = `≈ ${round1(rate)} per 30 days for the search “${research.query}” (eBay Product Research — may include similar items)`;
  } else if (w.coveredDays > 0) {
    gap = "NOT_MEASURED_YET";
    summary = `Only ${Math.round(w.coveredDays)} of ${w.days} days covered and no matched sales seen — capture eBay sold results to measure the ${long}`;
  } else {
    gap = w.days > 90 ? "NO_HISTORY_YET" : "NEEDS_MARKET_DATA";
    summary = w.days > 90 ? `eBay shows about 90 days of sold listings — the ${long} builds up as you capture over time` : `Capture this product's eBay sold results to measure the ${long}`;
  }

  // trend vs the equal window before
  let trend: TrendLevel | null = null;
  let trendGap: GapReason | null = null;
  let trendDetail: string;
  if (w.ratePer30 !== null && gap === null && w.previous.ratePer30 !== null) {
    trend = trendFor(w.ratePer30, w.previous.ratePer30, w.coveredSoldCount, w.previous.soldCount);
    if (trend) trendDetail = `${round1(w.ratePer30)} vs ${round1(w.previous.ratePer30)} per 30 days in the ${w.days} days before`;
    else {
      trendGap = "NOT_MEASURED_YET";
      trendDetail = "Too few sales in the two periods to tell a direction";
    }
  } else {
    trendGap = w.days > 30 ? "NO_HISTORY_YET" : "NOT_MEASURED_YET";
    trendDetail = `Needs sold results covering the ${long} and the ${w.days} days before`;
  }
  return { period: w.period, level, atLeast, ratePer30: rate === null ? null : round1(rate), soldCount: w.soldCount, coveredDays: w.coveredDays, days: w.days, scope, gap, trend, trendGap, trendDetail, summary };
}

export function salesVelocity(windows: Record<Period, WindowStats>, opts: { strongSales30?: number; research?: ResearchRate | null; historyDays: number; seasonal?: boolean }): VelocityResult {
  const t = thresholds(opts.strongSales30);
  const views = Object.fromEntries(PERIODS.map((p) => [p, view(windows[p], t, opts.research ?? null)])) as Record<Period, VelocityView>;

  // recent-weighted "selling now"
  const weights: Array<[Period, number]> = [["7d", 0.4], ["30d", 0.4], ["3m", 0.2]];
  const measured = weights.filter(([p]) => windows[p].ratePer30 !== null && views[p].gap === null && views[p].scope === "product");
  let sellingNowPer30: number | null = null;
  let sellingNowAtLeast = false;
  let scope: EvidenceScope | null = null;
  if (measured.length) {
    const w = measured.reduce((s, [, x]) => s + x, 0);
    sellingNowPer30 = round1(measured.reduce((s, [p, x]) => s + x * (windows[p].ratePer30 as number), 0) / w);
    scope = "product";
  } else if (views["30d"].atLeast && views["30d"].ratePer30 !== null) {
    sellingNowPer30 = views["30d"].ratePer30;
    sellingNowAtLeast = true;
    scope = "product";
  } else if (views["30d"].scope === "search" && views["30d"].ratePer30 !== null) {
    sellingNowPer30 = views["30d"].ratePer30;
    scope = "search";
  }

  const patterns: VelocityPattern[] = [];
  const r7 = windows["7d"].ratePer30 ?? windows["7d"].minimumPer30;
  const r90 = windows["3m"].ratePer30;
  if (r7 !== null && r90 !== null && r90 > 0 && r7 >= 2.5 * r90 && windows["7d"].soldCount >= 3) patterns.push("RECENT_SPIKE");
  const strongWindows = PERIODS.filter((p) => PERIOD_DAYS[p] >= 30 && windows[p].ratePer30 !== null && DEMAND_ORDER.indexOf(levelFor(windows[p].ratePer30!, t)) >= DEMAND_ORDER.indexOf("MODERATE"));
  if (strongWindows.length >= 2 && strongWindows.includes("3m")) patterns.push("SUSTAINED_DEMAND");
  const down = (x: TrendLevel | null) => x === "DECLINING" || x === "DECLINING_FAST";
  if (down(views["30d"].trend) && (down(views["3m"].trend) || (windows["3m"].ratePer30 !== null && windows["6m"].ratePer30 !== null && windows["3m"].ratePer30 < 0.8 * windows["6m"].ratePer30))) patterns.push("DECLINING_INTEREST");
  if (opts.seasonal) patterns.push("SEASONAL_PATTERN");
  if (opts.historyDays < 30) patterns.push("INSUFFICIENT_HISTORY");

  return { windows: views, patterns, sellingNowPer30, sellingNowLevel: sellingNowPer30 === null ? null : levelFor(sellingNowPer30, t), sellingNowAtLeast, scope };
}

export function demandText(v: Pick<VelocityView, "level" | "atLeast" | "gap">): string {
  if (!v.level) return v.gap === "NO_HISTORY_YET" ? "NO HISTORY YET" : v.gap === "NOT_MEASURED_YET" ? "NOT MEASURED YET" : "NEEDS MARKET DATA";
  return `${v.atLeast ? "AT LEAST " : ""}${DEMAND_LABELS[v.level]}`;
}

export function trendText(v: Pick<VelocityView, "trend" | "trendGap">): string {
  if (v.trend) return TREND_LABELS[v.trend];
  return v.trendGap === "NO_HISTORY_YET" ? "NO HISTORY YET" : "NOT MEASURED YET";
}
