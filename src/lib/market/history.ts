import { DAY_MS } from "@/lib/intelligence/core";
import { coveredDays, isCovered, type Coverage } from "./observations";
import { PERIOD_DAYS, PERIODS, isSameProduct, type Period, type SoldEvent } from "./types";

/**
 * HistoricalSnapshot — sold activity per time window (7D / 30D / 3M / 6M / 1Y).
 *
 * A window is MEASURED only when sold-results captures cover at least half of its days; the
 * rate is then the sales seen on covered days, scaled per 30 days. When coverage is thinner,
 * the sales Arbitra did see are a MINIMUM ("at least"), never an estimate of the rest. The
 * equal-length window before it is kept for trend comparisons.
 */

export type CoverageStatus = "FULL" | "PARTIAL" | "MINIMUM" | "NONE";

export interface WindowStats {
  period: Period;
  days: number;
  from: number;
  to: number;
  /** Same-product sales dated inside the window (all captures). */
  soldCount: number;
  /** Same-product sales on covered days. */
  coveredSoldCount: number;
  /** POSSIBLE-match sales in the window — similar listings not confirmed as this product. */
  possibleCount: number;
  coveredDays: number;
  coverageShare: number;
  coverage: CoverageStatus;
  /** Measured sales per 30 days (only when at least half the window is covered). */
  ratePer30: number | null;
  /** A floor when coverage is thin: sales seen ÷ window × 30. */
  minimumPer30: number | null;
  /** Same figures for the equal-length window just before (trend). */
  previous: { soldCount: number; coveredDays: number; coverageShare: number; ratePer30: number | null };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function stats(events: SoldEvent[], coverage: Coverage, from: number, to: number) {
  const days = (to - from) / DAY_MS;
  const inWindow = events.filter((e) => {
    const t = Date.parse(e.endedAt);
    return t >= from && t <= to;
  });
  const covered = coveredDays(coverage.intervals, from, to);
  const coveredEvents = inWindow.filter((e) => isCovered(coverage.intervals, Date.parse(e.endedAt)));
  const share = days > 0 ? Math.min(1, covered / days) : 0;
  const ratePer30 = share >= 0.5 && covered > 0 ? round1((coveredEvents.length / covered) * 30) : null;
  return { soldCount: inWindow.length, coveredSoldCount: coveredEvents.length, coveredDays: covered, coverageShare: Math.round(share * 100) / 100, ratePer30 };
}

export function windowStats(eventsAll: SoldEvent[], coverage: Coverage, now: Date, period: Period): WindowStats {
  const events = eventsAll.filter((e) => isSameProduct(e.matchClass));
  const possible = eventsAll.filter((e) => e.matchClass === "POSSIBLE");
  const days = PERIOD_DAYS[period];
  const to = now.getTime();
  const from = to - days * DAY_MS;
  const cur = stats(events, coverage, from, to);
  const prev = stats(events, coverage, from - days * DAY_MS, from);
  const possibleCount = stats(possible, coverage, from, to).soldCount;
  const status: CoverageStatus = cur.ratePer30 !== null ? (cur.coverageShare >= 0.85 ? "FULL" : "PARTIAL") : cur.soldCount > 0 ? "MINIMUM" : "NONE";
  return {
    period,
    days,
    from,
    to,
    soldCount: cur.soldCount,
    coveredSoldCount: cur.coveredSoldCount,
    possibleCount,
    coveredDays: cur.coveredDays,
    coverageShare: cur.coverageShare,
    coverage: status,
    ratePer30: cur.ratePer30,
    minimumPer30: status === "MINIMUM" ? round1((cur.soldCount / days) * 30) : null,
    previous: { soldCount: prev.soldCount, coveredDays: prev.coveredDays, coverageShare: prev.coverageShare, ratePer30: prev.ratePer30 },
  };
}

export function allWindows(events: SoldEvent[], coverage: Coverage, now: Date): Record<Period, WindowStats> {
  return Object.fromEntries(PERIODS.map((p) => [p, windowStats(events, coverage, now, p)])) as Record<Period, WindowStats>;
}

/** Same-product sales per calendar month (YYYY-MM) — seasonality input. */
export function monthlyCounts(events: SoldEvent[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of events) {
    if (!isSameProduct(e.matchClass)) continue;
    const k = e.endedAt.slice(0, 7);
    out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

/** Total days in the last `days` that any capture covered. */
export function historyDepthDays(coverage: Coverage, now: Date, days = 365): number {
  return coveredDays(coverage.intervals, now.getTime() - days * DAY_MS, now.getTime());
}
