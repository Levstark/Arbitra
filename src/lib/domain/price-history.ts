/**
 * Source price history built ONLY from our own observations (every analysis /
 * re-scan saves a snapshot). We never claim Amazon history we didn't collect.
 */

export interface PricePoint {
  capturedAt: string;
  price: number;
  source?: string;
}

export interface PriceHistoryStats {
  points: PricePoint[];
  observations: number;
  firstObservedAt: string | null;
  avg7d: number | null;
  avg30d: number | null;
  min30d: number | null;
  max30d: number | null;
  /** Coefficient of variation over the last 30 days, in %. */
  volatilityPct: number | null;
  /** % change between the latest price and the price ~7 days ago. */
  change7dPct: number | null;
  latest: number | null;
  previous: number | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function priceHistoryStats(points: PricePoint[], now: Date = new Date()): PriceHistoryStats {
  const sorted = [...points].filter((p) => Number.isFinite(p.price)).sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
  const since = (days: number) => sorted.filter((p) => now.getTime() - new Date(p.capturedAt).getTime() <= days * 86_400_000);
  const avg = (xs: PricePoint[]) => (xs.length ? round2(xs.reduce((s, p) => s + p.price, 0) / xs.length) : null);
  const last30 = since(30);
  let volatility: number | null = null;
  if (last30.length >= 3) {
    const mean = last30.reduce((s, p) => s + p.price, 0) / last30.length;
    const sd = Math.sqrt(last30.reduce((s, p) => s + (p.price - mean) ** 2, 0) / last30.length);
    volatility = mean > 0 ? round2((sd / mean) * 100) : null;
  }
  const latest = sorted.at(-1) ?? null;
  let change7: number | null = null;
  if (latest && sorted.length >= 2) {
    const cutoff = new Date(latest.capturedAt).getTime() - 7 * 86_400_000;
    const base = [...sorted].reverse().find((p) => new Date(p.capturedAt).getTime() <= cutoff) ?? sorted[0];
    if (base !== latest && base.price > 0) change7 = round2(((latest.price - base.price) / base.price) * 100);
  }
  return {
    points: sorted,
    observations: sorted.length,
    firstObservedAt: sorted[0]?.capturedAt ?? null,
    avg7d: avg(since(7)),
    avg30d: avg(last30),
    min30d: last30.length ? Math.min(...last30.map((p) => p.price)) : null,
    max30d: last30.length ? Math.max(...last30.map((p) => p.price)) : null,
    volatilityPct: volatility,
    change7dPct: change7,
    latest: latest?.price ?? null,
    previous: sorted.length >= 2 ? sorted[sorted.length - 2].price : null,
  };
}
