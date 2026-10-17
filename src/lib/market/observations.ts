import { DAY_MS } from "@/lib/intelligence/core";
import { EBAY_SOLD_LOOKBACK_DAYS, isSameProduct, type ActiveListing, type MarketRow, type MarketSnapshot, type QualityCode, type QualityIssue, type SoldEvent } from "./types";

/**
 * MarketObservation — turns stored result rows into trustworthy evidence.
 *
 * Validates every row (currency, price, dates), drops duplicate captures, pagination and
 * sponsored duplicates, and produces deduplicated SOLD EVENTS (dated sales) and ACTIVE
 * LISTINGS. Nothing is ever silently accepted: every dropped or downgraded row is counted in
 * a quality issue. It also works out which days a set of sold-results pages actually COVERS,
 * so rates are only ever computed over days Arbitra has really seen.
 */

const DAY = DAY_MS;
/** Sold dates further back than this are not used for windows (eBay shows ~90 days; history builds up). */
export const MAX_EVENT_AGE_DAYS = 400;

const dayKey = (iso: string) => iso.slice(0, 10);
const startOfDay = (t: number) => Math.floor(t / DAY) * DAY;

export interface CleanResult {
  snapshots: MarketSnapshot[];
  rows: MarketRow[];
  soldEvents: SoldEvent[];
  active: ActiveListing[];
  issues: QualityIssue[];
}

function rowSignature(rows: MarketRow[]): string {
  return rows
    .map((r) => `${r.itemId ?? r.title}|${r.price ?? ""}|${r.status}|${r.endedAt ? dayKey(r.endedAt) : ""}`)
    .sort()
    .join("~");
}

/**
 * Validate and deduplicate. `currency` is the marketplace currency (GBP for eBay UK): rows in
 * another currency are excluded from prices (they are a different marketplace or a converted price).
 */
export function cleanObservations(snapshotsIn: MarketSnapshot[], rowsIn: MarketRow[], opts: { now: Date; currency?: string }): CleanResult {
  const currency = opts.currency ?? "GBP";
  const now = opts.now.getTime();
  const counts = new Map<QualityCode, number>();
  const bump = (c: QualityCode, n = 1) => counts.set(c, (counts.get(c) ?? 0) + n);

  // 1. duplicate captures: same kind + query + page, same day, same rows → keep the first
  const byId = new Map(snapshotsIn.map((s) => [s.id, s]));
  const rowsBySnap = new Map<string, MarketRow[]>();
  for (const r of rowsIn) {
    if (!byId.has(r.snapshotId)) continue;
    const list = rowsBySnap.get(r.snapshotId) ?? [];
    list.push(r);
    rowsBySnap.set(r.snapshotId, list);
  }
  const seenCapture = new Set<string>();
  const snapshots: MarketSnapshot[] = [];
  for (const s of [...snapshotsIn].sort((a, b) => a.capturedAt.localeCompare(b.capturedAt))) {
    const captured = Date.parse(s.capturedAt);
    if (!Number.isFinite(captured) || captured > now) { bump("FUTURE_DATE"); continue; }
    const sig = `${s.kind}|${(s.query ?? "").toLowerCase()}|${s.pageNumber ?? 1}|${dayKey(s.capturedAt)}|${rowSignature(rowsBySnap.get(s.id) ?? [])}`;
    if (seenCapture.has(sig)) {
      bump("DUPLICATE_SNAPSHOT");
      continue;
    }
    seenCapture.add(sig);
    snapshots.push(s);
  }
  const kept = new Set(snapshots.map((s) => s.id));

  // 2. row validation
  const rows: MarketRow[] = [];
  for (const r0 of rowsIn) {
    if (!kept.has(r0.snapshotId)) continue;
    const r = { ...r0 };
    const observedAt = Date.parse(r.observedAt);
    if (!Number.isFinite(observedAt) || observedAt > now) { bump("FUTURE_DATE"); continue; }
    if (r.currency && r.currency !== currency) {
      bump("NON_GBP");
      r.price = null;
      r.postage = null;
    }
    if (r.price !== null && (!Number.isFinite(r.price) || r.price <= 0 || r.price > 100_000)) {
      bump("MALFORMED_PRICE");
      r.price = null;
    }
    if (r.postage !== null && (!Number.isFinite(r.postage) || r.postage < 0 || r.postage > 1_000)) r.postage = null;
    if (r.endedAt) {
      const t = Date.parse(r.endedAt);
      const observed = Date.parse(r.observedAt);
      if (!Number.isFinite(t) || t > (Number.isFinite(observed) ? observed : now) + DAY) {
        bump("FUTURE_DATE");
        r.endedAt = null;
      } else if (now - t > MAX_EVENT_AGE_DAYS * DAY) {
        bump("STALE_DATE");
        r.endedAt = null;
      }
    }
    if (r.status === "sold" && r.bestOffer === "accepted" && r.price !== null) {
      // the page shows the listing price, not what the buyer actually paid
      bump("BEST_OFFER_PRICE");
      r.price = null;
    }
    rows.push(r);
  }

  // 3. sold events: one per item + sold day + price (pagination, re-captures and sponsored copies collapse)
  const events = new Map<string, SoldEvent>();
  for (const r of [...rows].sort((a, b) => a.observedAt.localeCompare(b.observedAt))) {
    if (r.status !== "sold" || !r.endedAt) continue;
    const id = r.itemId ?? `${r.title.toLowerCase()}|${(r.seller ?? "").toLowerCase()}`;
    const key = `${id}|${dayKey(r.endedAt)}|${r.price ?? (r.bestOffer === "accepted" ? "offer" : "")}`;
    const existing = events.get(key);
    if (existing) {
      bump("DUPLICATE_ROW");
      // keep the strongest identity seen for the same sale
      if (rank(r.matchClass) > rank(existing.matchClass)) existing.matchClass = r.matchClass;
      continue;
    }
    events.set(key, {
      key,
      itemId: r.itemId,
      endedAt: r.endedAt,
      price: r.price,
      postage: r.postage,
      // a buyer-paid total only when the postage was shown (unknown postage is NOT free)
      total: r.price !== null && r.postage !== null ? Math.round((r.price + r.postage) * 100) / 100 : null,
      bestOffer: r.bestOffer,
      seller: r.seller,
      matchClass: r.matchClass,
      firstSeenAt: r.observedAt,
    });
  }

  // 4. active listings: latest sighting per item
  const active = new Map<string, ActiveListing>();
  const seenInSnapshot = new Set<string>();
  for (const r of [...rows].sort((a, b) => b.observedAt.localeCompare(a.observedAt))) {
    if (r.status !== "active") continue;
    const key = r.itemId ?? `${r.title.toLowerCase()}|${(r.seller ?? "").toLowerCase()}|${r.price ?? ""}`;
    const snapKey = `${r.snapshotId}|${key}`;
    if (seenInSnapshot.has(snapKey)) {
      bump("DUPLICATE_ROW"); // sponsored + organic copy of the same listing on one page
      continue;
    }
    seenInSnapshot.add(snapKey);
    if (active.has(key)) continue; // older sighting of the same listing
    active.set(key, { key, itemId: r.itemId, title: r.title, price: r.price, postage: r.postage, total: r.price !== null && r.postage !== null ? Math.round((r.price + r.postage) * 100) / 100 : null, seller: r.seller, promoted: r.promoted, matchClass: r.matchClass, lastSeenAt: r.observedAt, quantitySold: r.quantitySold });
  }

  const notSame = rows.filter((r) => !isSameProduct(r.matchClass)).length;
  if (notSame) bump("NOT_SAME_PRODUCT", notSame);

  const DETAIL: Record<QualityCode, (n: number) => string> = {
    NON_GBP: (n) => `${n} row${n === 1 ? "" : "s"} in another currency — prices left out`,
    MALFORMED_PRICE: (n) => `${n} unreadable price${n === 1 ? "" : "s"} left out`,
    FUTURE_DATE: (n) => `${n} invalid or future capture/sold date${n === 1 ? " was" : "s were"} excluded`,
    STALE_DATE: (n) => `${n} sold date${n === 1 ? " is" : "s are"} over ${MAX_EVENT_AGE_DAYS} days old — not used`,
    DUPLICATE_ROW: (n) => `${n} duplicate result${n === 1 ? "" : "s"} (pages, re-captures or sponsored copies) counted once`,
    DUPLICATE_SNAPSHOT: (n) => `${n} identical capture${n === 1 ? "" : "s"} ignored`,
    BEST_OFFER_PRICE: (n) => `${n} Best Offer sale${n === 1 ? "" : "s"} — counted as a sale, price left out (the accepted offer isn't shown)`,
    OUTLIER_PRICE: (n) => `${n} outlier price${n === 1 ? "" : "s"} left out of the typical price`,
    NOT_SAME_PRODUCT: (n) => `${n} result${n === 1 ? " isn't" : "s aren't"} the same product (possible/weak match or different) — not counted`,
  };
  const issues = [...counts.entries()].map(([code, count]) => ({ code, count, detail: DETAIL[code](count) }));
  return { snapshots, rows, soldEvents: [...events.values()].sort((a, b) => b.endedAt.localeCompare(a.endedAt)), active: [...active.values()], issues };
}

const ORDER = ["NONE", "WEAK", "POSSIBLE", "STRONG", "EXACT"];
const rank = (c: string) => ORDER.indexOf(c);

// ---------------------------------------------------------------------------
// Coverage — which sold-dates a set of captures really saw
// ---------------------------------------------------------------------------

export interface Interval {
  from: number;
  to: number;
}

export interface Coverage {
  /** Merged day intervals (ms) that sold-results captures saw completely. */
  intervals: Interval[];
  /** Captures whose rows weren't contiguous by date (e.g. "Best Match" order): their sales are a minimum only. */
  sampleSnapshots: number;
}

/**
 * A sold-results page covers:
 *  - every day eBay shows (~90 days) when the page lists ALL results ("12 results" and 12 rows), or
 *  - the days from its oldest to its newest (or capture) date when its rows are in date order,
 *  - nothing measurable when the rows are in another order and more results exist (a sample).
 */
export function soldCoverage(snapshots: MarketSnapshot[], rows: MarketRow[]): Coverage {
  const intervals: Interval[] = [];
  let sampleSnapshots = 0;
  for (const s of snapshots) {
    if (s.kind !== "sold" && s.kind !== "completed") continue;
    // An empty page or unrelated query does not establish this product's history.
    if (!rows.some((r) => r.snapshotId === s.id && isSameProduct(r.matchClass) && r.endedAt)) continue;
    const dated = rows.filter((r) => r.snapshotId === s.id && r.endedAt && (r.status === "sold" || r.status === "unsold")).map((r) => Date.parse(r.endedAt!));
    const captured = Date.parse(s.capturedAt);
    const complete = s.totalResults !== null && s.totalResults <= s.rowsOnPage && (s.pageNumber ?? 1) === 1;
    if (complete) {
      intervals.push({ from: startOfDay(captured - EBAY_SOLD_LOOKBACK_DAYS * DAY), to: captured });
      continue;
    }
    if (dated.length < 2) {
      if (dated.length) sampleSnapshots++;
      continue;
    }
    const ordered = s.sortedByRecent === true || dated.every((t, i) => i === 0 || t <= dated[i - 1] + DAY);
    if (!ordered) {
      sampleSnapshots++;
      continue;
    }
    const oldest = Math.min(...dated);
    const newest = (s.pageNumber ?? 1) === 1 ? captured : Math.max(...dated);
    intervals.push({ from: startOfDay(oldest), to: newest });
  }
  return { intervals: mergeIntervals(intervals), sampleSnapshots };
}

export function mergeIntervals(list: Interval[]): Interval[] {
  const sorted = [...list].filter((i) => i.to >= i.from).sort((a, b) => a.from - b.from);
  const out: Interval[] = [];
  for (const i of sorted) {
    const last = out[out.length - 1];
    if (last && i.from <= last.to + DAY) last.to = Math.max(last.to, i.to);
    else out.push({ ...i });
  }
  return out;
}

/** Days of [from, to] covered by the intervals. */
export function coveredDays(intervals: Interval[], from: number, to: number): number {
  let ms = 0;
  for (const i of intervals) {
    const a = Math.max(i.from, from);
    const b = Math.min(i.to, to);
    if (b > a) ms += b - a;
  }
  return Math.round((ms / DAY) * 10) / 10;
}

export function isCovered(intervals: Interval[], t: number): boolean {
  return intervals.some((i) => t >= i.from && t <= i.to + DAY);
}
