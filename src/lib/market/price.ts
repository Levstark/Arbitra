import { DAY_MS } from "@/lib/intelligence/core";
import { isSameProduct, type ActiveListing, type SoldEvent, CURRENT_ACTIVE_MAX_DAYS } from "./types";

/**
 * PriceIntelligence — what this product actually sells for.
 *
 * Uses same-product (EXACT / STRONG) SOLD prices inside the window; falls back to asking prices
 * of matching active listings, clearly labelled. Median is preferred (robust to outliers);
 * outliers are removed with Tukey fences (or a 3× rule for small samples) and counted. Best
 * Offer sales carry no trusted price and are excluded from prices (but still counted as sales).
 * Postage is kept separate and also folded into a buyer-paid total.
 */

export interface PriceIntel {
  basis: "sold" | "asking" | "none";
  /** Prices used (after outliers). */
  n: number;
  outliers: number;
  median: number | null;
  mean: number | null;
  low: number | null;
  high: number | null;
  q1: number | null;
  q3: number | null;
  /** Buyer-paid totals (price + postage) — only from rows that SHOWED their postage; null when too few did. */
  medianTotal: number | null;
  /** Rows (after outliers) whose postage was shown — unknown postage is never treated as free. */
  postageShown: number;
  medianPostage: number | null;
  freePostagePct: number | null;
  /** Coefficient of variation of the used prices (0.1 = ±10%). */
  volatility: number | null;
  stability: "STABLE" | "VARIABLE" | "VOLATILE" | null;
  /** Median of the last 30 days vs the 30–90 days before. */
  trendPct: number | null;
  trend: "RISING" | "FALLING" | "STABLE" | null;
  /** The band most sales/listings sit in (q1–q3, rounded). */
  band: { low: number; high: number } | null;
  bestOfferExcluded: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function quantile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return r2(sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo));
}

export function removeOutliers(values: number[]): { kept: number[]; outliers: number } {
  const s = [...values].sort((a, b) => a - b);
  if (s.length < 3) return { kept: s, outliers: 0 };
  let kept: number[];
  if (s.length >= 5) {
    const q1 = quantile(s, 0.25) as number;
    const q3 = quantile(s, 0.75) as number;
    const iqr = q3 - q1;
    const lo = q1 - 1.5 * iqr;
    const hi = q3 + 1.5 * iqr;
    kept = s.filter((v) => v >= lo && v <= hi);
  } else {
    const med = quantile(s, 0.5) as number;
    kept = s.filter((v) => v <= med * 3 && v >= med / 3);
  }
  return { kept, outliers: s.length - kept.length };
}

function summarise(values: number[]) {
  const { kept, outliers } = removeOutliers(values);
  if (!kept.length) return null;
  const mean = kept.reduce((a, b) => a + b, 0) / kept.length;
  const sd = Math.sqrt(kept.reduce((a, b) => a + (b - mean) ** 2, 0) / kept.length);
  return { kept, outliers, median: quantile(kept, 0.5), mean: r2(mean), low: kept[0], high: kept[kept.length - 1], q1: quantile(kept, 0.25), q3: quantile(kept, 0.75), cv: mean > 0 ? Math.round((sd / mean) * 1000) / 1000 : null };
}

const roundBand = (v: number, up: boolean) => {
  const step = v >= 50 ? 1 : 0.5;
  return r2((up ? Math.ceil(v / step) : Math.floor(v / step)) * step);
};

export function priceIntelligence(eventsAll: SoldEvent[], activeAll: ActiveListing[], now: Date, days: number): PriceIntel {
  const to = now.getTime();
  const from = to - days * DAY_MS;
  const events = eventsAll.filter((e) => isSameProduct(e.matchClass) && Date.parse(e.endedAt) >= from && Date.parse(e.endedAt) <= to);
  const bestOfferExcluded = events.filter((e) => e.price === null && e.bestOffer === "accepted").length;
  const sold = events.filter((e) => e.price !== null);
  // asking prices describe the CURRENT market: only listings seen recently
  const active = activeAll.filter((a) => isSameProduct(a.matchClass) && a.price !== null && to - Date.parse(a.lastSeenAt) <= CURRENT_ACTIVE_MAX_DAYS * DAY_MS);
  const basis: PriceIntel["basis"] = sold.length ? "sold" : active.length ? "asking" : "none";
  const prices = basis === "sold" ? sold.map((e) => e.price as number) : basis === "asking" ? active.map((a) => a.price as number) : [];
  const s = summarise(prices);
  const empty: PriceIntel = { basis: "none", n: 0, outliers: 0, median: null, mean: null, low: null, high: null, q1: null, q3: null, medianTotal: null, postageShown: 0, medianPostage: null, freePostagePct: null, volatility: null, stability: null, trendPct: null, trend: null, band: null, bestOfferExcluded };
  if (!s) return { ...empty, basis: basis === "none" ? "none" : basis };
  const keptSet = new Set(s.kept);
  const source = basis === "sold" ? sold.filter((e) => keptSet.has(e.price as number)) : active.filter((a) => keptSet.has(a.price as number));
  const postages = source.map((x) => x.postage).filter((p): p is number => p !== null);
  const withPostage = source.filter((x) => x.postage !== null);
  const totals = withPostage.map((x) => (x.price as number) + (x.postage as number)).sort((a, b) => a - b);
  // a buyer-paid median needs postage shown on at least half the rows it summarises
  const totalsUsable = withPostage.length > 0 && withPostage.length * 2 >= source.length;
  let trendPct: number | null = null;
  if (basis === "sold") {
    const recent = sold.filter((e) => Date.parse(e.endedAt) >= to - 30 * DAY_MS).map((e) => e.price as number).sort((a, b) => a - b);
    const before = eventsAll.filter((e) => isSameProduct(e.matchClass) && e.price !== null && Date.parse(e.endedAt) < to - 30 * DAY_MS && Date.parse(e.endedAt) >= to - 90 * DAY_MS).map((e) => e.price as number).sort((a, b) => a - b);
    if (recent.length >= 3 && before.length >= 3) {
      const a = quantile(recent, 0.5) as number;
      const b = quantile(before, 0.5) as number;
      trendPct = b > 0 ? Math.round(((a - b) / b) * 1000) / 10 : null;
    }
  }
  const stability = s.cv === null || s.kept.length < 3 ? null : s.cv <= 0.1 ? "STABLE" : s.cv <= 0.25 ? "VARIABLE" : "VOLATILE";
  return {
    basis,
    n: s.kept.length,
    outliers: s.outliers,
    median: s.median,
    mean: s.mean,
    low: s.low,
    high: s.high,
    q1: s.q1,
    q3: s.q3,
    medianTotal: totalsUsable ? quantile(totals, 0.5) : null,
    postageShown: withPostage.length,
    medianPostage: postages.length ? quantile([...postages].sort((a, b) => a - b), 0.5) : null,
    freePostagePct: postages.length ? Math.round((postages.filter((p) => p === 0).length / postages.length) * 100) : null,
    volatility: s.cv,
    stability,
    trendPct,
    trend: trendPct === null ? null : trendPct >= 5 ? "RISING" : trendPct <= -5 ? "FALLING" : "STABLE",
    band: s.q1 !== null && s.q3 !== null && s.kept.length >= 4 ? { low: roundBand(s.q1, false), high: roundBand(s.q3, true) } : null,
    bestOfferExcluded,
  };
}
