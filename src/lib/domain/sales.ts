import {
  SALES_WINDOWS,
  sourced,
  unavailable,
  type DataSource,
  type ListingSales,
  type SalesSummary,
  type SalesWindow,
  type Sourced,
} from "./types";

/**
 * Sales aggregation, velocity and trend.
 * Demand is always computed from *matched* listings only, and each figure keeps
 * its source so the UI can say "actual" vs "estimated".
 */

const SOURCE_RANK: Record<DataSource, number> = {
  // lower = weaker evidence; the aggregate carries the weakest source used
  unavailable: 0,
  demo: 1,
  estimated: 2,
  cached: 3,
  observed: 4,
  csv_import: 5,
  seller_hub: 6,
  ebay_product_research: 5,
  supplier_observation: 5,
  google_trends: 3,
  browser_observed: 4,
  user: 5,
  keepa: 6,
  amazon_api: 6,
  ebay_api: 7,
  ebay_insights: 8,
};

const round1 = (n: number) => Math.round(n * 10) / 10;

export function daysBetween(fromIso: string, to: Date = new Date()): number {
  return Math.max(0, (to.getTime() - new Date(fromIso).getTime()) / 86_400_000);
}

export function summarizeSales(rows: ListingSales[], now: Date = new Date()): SalesSummary {
  const withData = rows.filter((r) => r.method !== "none" && Object.keys(r.windows).length > 0);
  const notes: string[] = [];
  const empty = Object.fromEntries(SALES_WINDOWS.map((w) => [w, unavailable<number>("No sold data for matched listings")])) as Record<
    SalesWindow,
    Sourced<number>
  >;

  if (!withData.length) {
    notes.push("Historical sold data is unavailable from the connected data provider. Active competitor analysis is still available.");
    return {
      windows: empty,
      lastSoldAt: unavailable(),
      daysSinceLastSale: unavailable(),
      averageDailySales: unavailable(),
      isEstimated: false,
      source: "unavailable",
      confidence: 0,
      listingsWithData: 0,
      method: "none",
      notes,
    };
  }

  const weakest = withData.reduce((a, b) => (SOURCE_RANK[b.source] < SOURCE_RANK[a.source] ? b : a)).source;
  const methods = new Set(withData.map((r) => r.method));
  const method = methods.size === 1 ? withData[0].method : "mixed";
  const isEstimated = withData.some((r) => r.source === "estimated" || r.method === "lifetime_average");
  const confidence = withData.reduce((s, r) => s + r.confidence, 0) / withData.length;

  if (withData.length < rows.length) {
    notes.push(`${withData.length} of ${rows.length} matched listings have sales data; totals cover those listings only.`);
  }
  if (methods.has("lifetime_average")) {
    notes.push("Some figures are estimates: lifetime sold quantity ÷ listing age. They show average pace, not recent activity.");
  }
  if (methods.has("snapshot_delta")) {
    notes.push("Some figures come from our own repeated observations of listing sold counts.");
  }

  const windows = {} as Record<SalesWindow, Sourced<number>>;
  for (const w of SALES_WINDOWS) {
    const contributing = withData.filter((r) => r.windows[w] !== undefined && r.windows[w] !== null);
    if (!contributing.length) {
      windows[w] = unavailable(`No data for the last ${w} day${w === 1 ? "" : "s"}`);
      continue;
    }
    const total = contributing.reduce((s, r) => s + (r.windows[w] ?? 0), 0);
    const est = contributing.some((r) => r.method === "lifetime_average" || r.source === "estimated");
    windows[w] = sourced(round1(total), est ? "estimated" : weakest, {
      confidence: round1(contributing.reduce((s, r) => s + r.confidence, 0) / contributing.length * 10) / 10,
      note: contributing.length < withData.length ? `${contributing.length} listing(s) with data for this window` : undefined,
    });
  }

  // Only sources that report actual sale times (Insights API, CSV imports) carry a last-sale date,
  // and the date keeps the source of the record it came from.
  const latest = withData
    .filter((r) => !!r.lastSoldAt)
    .sort((a, b) => (a.lastSoldAt! < b.lastSoldAt! ? 1 : -1))[0];
  const lastSoldAt = latest?.lastSoldAt ?? null;
  const lastSoldSource = latest?.source ?? weakest;
  const daysSince = lastSoldAt ? round1(daysBetween(lastSoldAt, now)) : null;

  const s30 = windows[30].value;
  const avg = s30 !== null ? round1(s30 / 30) : null;

  return {
    windows,
    lastSoldAt: sourced(lastSoldAt, lastSoldSource),
    daysSinceLastSale: sourced(daysSince, lastSoldSource),
    averageDailySales: sourced(avg, isEstimated ? "estimated" : weakest, isEstimated ? { confidence } : {}),
    isEstimated,
    source: isEstimated ? "estimated" : weakest,
    confidence: Math.round(confidence * 100) / 100,
    listingsWithData: withData.length,
    method,
    notes,
  };
}

export type TrendCode = "RAPIDLY_INCREASING" | "GROWING" | "STABLE" | "DECLINING" | "LOW_ACTIVITY";

export const TREND_META: Record<TrendCode, { label: string; icon: string; tone: "good" | "neutral" | "warn" | "bad" }> = {
  RAPIDLY_INCREASING: { label: "Rapidly increasing", icon: "🔥", tone: "good" },
  GROWING: { label: "Growing", icon: "↗", tone: "good" },
  STABLE: { label: "Stable", icon: "→", tone: "neutral" },
  DECLINING: { label: "Declining", icon: "↘", tone: "warn" },
  LOW_ACTIVITY: { label: "Low activity", icon: "❄", tone: "bad" },
};

export function salesTrend(summary: SalesSummary): { code: TrendCode | null; reason: string } {
  const s7 = summary.windows[7].value;
  const s30 = summary.windows[30].value;
  if (s30 === null) return { code: null, reason: "Trend unavailable — no sold data" };
  if (summary.method === "lifetime_average") {
    return { code: null, reason: "Trend unavailable — figures are lifetime averages, not recent observations" };
  }
  if (s30 <= 1 && (s7 ?? 0) === 0) return { code: "LOW_ACTIVITY", reason: `${s30} sale(s) in 30 days` };
  if (s7 === null) return { code: null, reason: "Trend unavailable — no 7-day data" };
  const rate7 = s7 / 7;
  const rate30 = s30 / 30;
  if (rate30 === 0) return { code: s7 > 0 ? "RAPIDLY_INCREASING" : "LOW_ACTIVITY", reason: "No sales before this week" };
  const accel = rate7 / rate30;
  const pct = Math.round((accel - 1) * 100);
  if (accel >= 1.6 && s7 >= 3) return { code: "RAPIDLY_INCREASING", reason: `7-day pace is ${pct}% above the 30-day pace` };
  if (accel >= 1.15) return { code: "GROWING", reason: `7-day pace is ${pct}% above the 30-day pace` };
  if (accel >= 0.85) return { code: "STABLE", reason: "7-day pace is in line with the 30-day pace" };
  return { code: "DECLINING", reason: `7-day pace is ${Math.abs(pct)}% below the 30-day pace` };
}

/**
 * Build per-window sales for one listing from two or more of our own snapshots
 * of its lifetime sold quantity (eBay `estimatedSoldQuantity`).
 * Only windows fully covered by the snapshot history are reported.
 */
export function salesFromSnapshots(
  listingId: string,
  snapshots: Array<{ capturedAt: string; soldQuantity: number | null }>,
  now: Date = new Date(),
): ListingSales | null {
  const snaps = snapshots
    .filter((s) => s.soldQuantity !== null && s.soldQuantity !== undefined)
    .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt)) as Array<{ capturedAt: string; soldQuantity: number }>;
  if (snaps.length < 2) return null;
  const latest = snaps[snaps.length - 1];
  const coveredDays = daysBetween(snaps[0].capturedAt, new Date(latest.capturedAt));
  if (coveredDays < 0.9) return null;
  const windows: Partial<Record<SalesWindow, number>> = {};
  for (const w of SALES_WINDOWS) {
    if (w > coveredDays + 0.5) continue;
    const cutoff = new Date(new Date(latest.capturedAt).getTime() - w * 86_400_000).toISOString();
    // the latest snapshot at or before the cutoff (fall back to the earliest)
    const base = [...snaps].reverse().find((s) => s.capturedAt <= cutoff) ?? snaps[0];
    windows[w] = Math.max(0, latest.soldQuantity - base.soldQuantity);
  }
  // We only know the sold counter rose *between* two of our snapshots, not when a sale happened,
  // so no last-sale timestamp is reported (never invent one); the note says when we saw it rise.
  let increaseSeen: { from: string; to: string } | null = null;
  for (let i = snaps.length - 1; i > 0; i--) {
    if (snaps[i].soldQuantity > snaps[i - 1].soldQuantity) {
      increaseSeen = { from: snaps[i - 1].capturedAt, to: snaps[i].capturedAt };
      break;
    }
  }
  void now;
  const fmt = (d: string) => d.slice(0, 10);
  return {
    listingId,
    windows,
    lastSoldAt: null,
    source: "observed",
    confidence: coveredDays >= 7 ? 0.85 : 0.65,
    method: "snapshot_delta",
    note:
      `Based on ${snaps.length} of our own observations over ${Math.round(coveredDays)} day(s)` +
      (increaseSeen ? `; sold count last rose between ${fmt(increaseSeen.from)} and ${fmt(increaseSeen.to)}` : ""),
  };
}

/**
 * Estimate from a single observation: lifetime sold ÷ listing age. Clearly an
 * estimate — it says nothing about whether sales are recent.
 */
export function salesFromLifetimeAverage(
  listingId: string,
  lifetimeSold: number | null,
  itemCreationDate: string | null,
  now: Date = new Date(),
): ListingSales | null {
  if (lifetimeSold === null || lifetimeSold === undefined || !itemCreationDate) return null;
  const ageDays = Math.max(1, daysBetween(itemCreationDate, now));
  const rate = lifetimeSold / ageDays;
  const windows: Partial<Record<SalesWindow, number>> = {};
  for (const w of SALES_WINDOWS) {
    if (w <= ageDays) windows[w] = round1(rate * w);
  }
  return {
    listingId,
    windows,
    lastSoldAt: null,
    source: "estimated",
    confidence: ageDays >= 30 ? 0.35 : 0.25,
    method: "lifetime_average",
    note: `${lifetimeSold} sold over ${Math.round(ageDays)} days since listing (average pace, not recent activity)`,
  };
}
