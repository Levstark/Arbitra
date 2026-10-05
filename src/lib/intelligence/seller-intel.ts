import type { DataSource } from "@/lib/domain/types";
import {
  DAY_MS,
  HISTORICAL_SALES_UNAVAILABLE,
  clamp01,
  computeConfidence,
  hhi,
  insufficient,
  logScale,
  mean,
  median,
  providerReliability,
  round1,
  round2,
  weakestLevel,
  type Confidence,
  type ConfidenceLevel,
  type ExplainedScore,
  type Reason,
} from "./core";

/**
 * Seller Intelligence (section 4) and Seller Product Performance (section 5).
 *
 * Pure and provider-independent. Inputs mirror what Arbitra can legitimately hold about a
 * seller: public Browse API data (profile, listings, eBay's lifetime sold counter) plus
 * Arbitra's OWN observations over time (listing snapshots, seller observations) and real
 * sold history only where the user has it (Marketplace Insights or a CSV import).
 *
 * Rules:
 *  - Everything describes what Arbitra has SEEN ("seen in your research"), never the
 *    seller's full eBay catalogue or totals.
 *  - Missing evidence → `null` / "insufficient data", never 0.
 *  - Change over time is "observed by Arbitra since <first observation>" — history is never
 *    back-filled or invented.
 *  - Product performance labels follow the strength of the evidence (real sold history,
 *    observed counter deltas, or estimated lifetime averages) and never rank on price.
 */

// ---------------------------------------------------------------------------
// Inputs (supplied by the DB service)
// ---------------------------------------------------------------------------

export interface SellerProfileInput {
  /** sellers.id (uuid) — an opaque key, safe to use in URLs. */
  sellerKey: string;
  username: string;
  marketplace: string;
  feedbackScore: number | null;
  feedbackPercentage: number | null;
  topRated: boolean | null;
  accountType: string | null;
  isDemo: boolean;
  source: DataSource;
}

/** One of Arbitra's own snapshots of a listing (listing_snapshots). */
export interface SellerSnapshotInput {
  capturedAt: string;
  price: number | null;
  /** eBay's lifetime sold counter at capture time (null = not reported). */
  soldCounter: number | null;
}

/** Real per-period sold history (sales_observations from ebay_insights / csv_import only). */
export interface SellerSoldHistoryInput {
  source: "ebay_insights" | "csv_import";
  sold30: number | null;
  sold90: number | null;
  lastSoldAt: string | null;
}

/** The user's researched product this listing matched (product_listing_matches, excluded role omitted). */
export interface SellerMatchedProductInput {
  productId: string;
  title: string;
  role: "competitor" | "similar";
  matchScore: number;
  /** Competitor median TOTAL price (item + postage) from the product's latest analysis. */
  marketMedian: number | null;
  /** Competitor lowest TOTAL price from the product's latest analysis. */
  marketLowest: number | null;
}

export interface SellerListingInput {
  listingId: string;
  title: string;
  categoryName: string | null;
  price: number | null;
  /** Postage; 0 = free postage; null = unknown. */
  shipping: number | null;
  currency: string;
  condition: string | null;
  brand: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  active: boolean;
  itemCreationDate: string | null;
  /** eBay's lifetime counter, may be null. */
  lifetimeSoldQuantity: number | null;
  source: DataSource;
  snapshots: SellerSnapshotInput[];
  soldHistory: SellerSoldHistoryInput | null;
  matchedProduct: SellerMatchedProductInput | null;
}

/** One seller-level observation recorded by Arbitra (e.g. each seller research run / scan). */
export interface SellerObservationInput {
  observedAt: string;
  feedbackScore: number | null;
  activeListingsSeen: number;
  /** Marketplace listing ids seen in this observation (same ids as SellerListingInput.listingId). */
  listingIds: string[];
}

export interface BuildSellerDossierInput {
  profile: SellerProfileInput;
  listings: SellerListingInput[];
  observations: SellerObservationInput[];
  now: Date;
  /** Optional: how many products the user has researched, for "share of your research". */
  researchedProductCount?: number | null;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Listings first seen within this long of Arbitra's first look belong to the baseline, not "additions". */
export const BASELINE_TOLERANCE_HOURS = 12;
/** A listing last seen this long before the latest observation (and absent from it) counts as removed. */
export const MISSED_TOLERANCE_HOURS = 6;
/** Seller price within ±3% of the market median = "market". */
export const POSITION_BAND = 0.03;
/** "At or below the market lowest" allows 2% headroom. */
export const LOWEST_TOLERANCE = 0.02;
export const ADDITION_WINDOWS = [7, 30] as const;
export const RECENT_DAYS = 30;
export const MAX_PERFORMANCE_ENTRIES = 5;
export const MAX_COMPARED_SELLERS = 6;

export const PERFORMANCE_LABELS = {
  realBest: "BEST OBSERVED PRODUCTS",
  realWeakest: "WEAKEST OBSERVED PRODUCTS",
  observedBest: "STRONGEST OBSERVED LISTINGS",
  observedWeakest: "WEAKEST OBSERVED LISTINGS",
  emerging: "EMERGING LISTINGS",
  declining: "DECLINING LISTINGS",
  estimatedNote: "ESTIMATED — lifetime counter ÷ listing age",
  insufficient: `${HISTORICAL_SALES_UNAVAILABLE} — not enough observed evidence to rank this seller's listings`,
} as const;

const HOUR_MS = 3_600_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NON_BRANDS = new Set(["unbranded", "does not apply", "n/a", "na", "generic", "no brand", "none", "unknown"]);

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const fin = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n);

function time(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

/** "4 Oct 2026" (UTC) or "—" for a missing/invalid date. */
export function formatObservedDate(iso: string | null | undefined): string {
  const t = time(iso);
  if (t === null) return "—";
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Provenance line used everywhere change-over-time is shown. */
export function observedSinceLabel(iso: string | null | undefined): string {
  return time(iso) === null ? "Not yet observed by Arbitra" : `Observed by Arbitra since ${formatObservedDate(iso)}`;
}

/** 12345 → "12,345" (locale-independent so output is deterministic). */
export function groupThousands(n: number): string {
  const r = Math.round(n);
  const s = Math.abs(r).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return r < 0 ? `-${s}` : s;
}

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const pct0 = (share: number) => `${Math.round(share * 100)}%`;

function agoText(days: number): string {
  const d = Math.max(0, Math.round(days));
  if (d === 0) return "today";
  return d === 1 ? "1 day ago" : `${d} days ago`;
}

function daysText(days: number): string {
  const d = days >= 10 ? Math.round(days) : round1(days);
  return `${d} day${d === 1 ? "" : "s"}`;
}

/** Item + postage, the same basis as Arbitra's market figures (unknown postage counted as 0 there too). */
function totalPrice(l: Pick<SellerListingInput, "price" | "shipping">): number | null {
  if (!fin(l.price)) return null;
  return round2(l.price + (fin(l.shipping) ? l.shipping : 0));
}

function rateText(rate: number): string {
  if (rate >= 10) return `${Math.round(rate)}`;
  if (rate >= 1) return `${round1(rate)}`;
  return `${round2(rate)}`;
}

function sourceName(s: SellerSoldHistoryInput["source"]): string {
  return s === "ebay_insights" ? "eBay Insights" : "CSV import";
}

const byListingId = (a: { listingId: string }, b: { listingId: string }) => (a.listingId < b.listingId ? -1 : a.listingId > b.listingId ? 1 : 0);

// ---------------------------------------------------------------------------
// Per-listing evidence (shared by the dossier and product performance)
// ---------------------------------------------------------------------------

interface PricePoint {
  t: number;
  p: number;
}
interface CounterPoint {
  t: number;
  c: number;
}

interface PriceHistory {
  points: number;
  cuts: number;
  rises: number;
  cuts30: number;
}

function priceHistory(l: SellerListingInput, nowMs: number): PriceHistory | null {
  const pts: PricePoint[] = [];
  for (const s of l.snapshots) {
    const t = time(s.capturedAt);
    if (t !== null && fin(s.price)) pts.push({ t, p: s.price });
  }
  if (pts.length < 2) return null;
  pts.sort((a, b) => a.t - b.t);
  let cuts = 0;
  let rises = 0;
  let cuts30 = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = pts[i].p - pts[i - 1].p;
    if (d < -0.005) {
      cuts++;
      if (pts[i].t >= nowMs - RECENT_DAYS * DAY_MS) cuts30++;
    } else if (d > 0.005) rises++;
  }
  return { points: pts.length, cuts, rises, cuts30 };
}

interface CounterHistory {
  points: number;
  spanDays: number;
  delta: number;
  ratePerDay: number;
  halves: { earlierRate: number; laterRate: number } | null;
}

/** Changes in eBay's lifetime sold counter between Arbitra's own snapshots (≥2 snapshots, ≥1 day apart). */
function counterHistory(l: SellerListingInput): CounterHistory | null {
  const pts: CounterPoint[] = [];
  for (const s of l.snapshots) {
    const t = time(s.capturedAt);
    if (t !== null && fin(s.soldCounter) && s.soldCounter >= 0) pts.push({ t, c: s.soldCounter });
  }
  if (pts.length < 2) return null;
  pts.sort((a, b) => a.t - b.t);
  // A counter that goes down was reset (e.g. relisted) — the deltas can't be trusted.
  for (let i = 1; i < pts.length; i++) if (pts[i].c < pts[i - 1].c) return null;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const spanDays = (last.t - first.t) / DAY_MS;
  if (spanDays < 1) return null;
  const delta = last.c - first.c;
  let halves: CounterHistory["halves"] = null;
  if (pts.length >= 3) {
    const target = first.t + (last.t - first.t) / 2;
    let m = 1;
    for (let i = 2; i < pts.length - 1; i++) if (Math.abs(pts[i].t - target) < Math.abs(pts[m].t - target)) m = i;
    const d1 = (pts[m].t - first.t) / DAY_MS;
    const d2 = (last.t - pts[m].t) / DAY_MS;
    if (d1 >= 0.5 && d2 >= 0.5) halves = { earlierRate: (pts[m].c - first.c) / d1, laterRate: (last.c - pts[m].c) / d2 };
  }
  return { points: pts.length, spanDays, delta, ratePerDay: delta / spanDays, halves };
}

interface RealEvidence {
  ratePerDay: number;
  sold30: number | null;
  sold90: number | null;
  /** sold/day over the last 30 days and over the 60 days before, when both windows are known. */
  recentRate: number | null;
  priorRate: number | null;
  lastSoldAt: string | null;
  sourceLabel: string;
  source: SellerSoldHistoryInput["source"];
}

function realEvidence(l: SellerListingInput): RealEvidence | null {
  const h = l.soldHistory;
  if (!h) return null;
  const s30 = fin(h.sold30) && h.sold30 >= 0 ? h.sold30 : null;
  const s90 = fin(h.sold90) && h.sold90 >= 0 ? h.sold90 : null;
  if (s30 === null && s90 === null) return null;
  const ratePerDay = s30 !== null ? s30 / 30 : (s90 as number) / 90;
  const both = s30 !== null && s90 !== null && s90 >= s30;
  return {
    ratePerDay,
    sold30: s30,
    sold90: s90,
    recentRate: both ? (s30 as number) / 30 : null,
    priorRate: both ? ((s90 as number) - (s30 as number)) / 60 : null,
    lastSoldAt: time(h.lastSoldAt) === null ? null : h.lastSoldAt,
    sourceLabel: sourceName(h.source),
    source: h.source,
  };
}

interface EstimatedEvidence {
  ratePerDay: number;
  lifetime: number;
  ageDays: number;
}

/** eBay's lifetime counter ÷ listing age (needs eBay's item creation date; never Arbitra's first-seen date). */
function estimatedEvidence(l: SellerListingInput, nowMs: number): EstimatedEvidence | null {
  let lifetime = fin(l.lifetimeSoldQuantity) && l.lifetimeSoldQuantity >= 0 ? l.lifetimeSoldQuantity : null;
  if (lifetime === null) {
    const latest = [...l.snapshots]
      .filter((s) => time(s.capturedAt) !== null && fin(s.soldCounter) && s.soldCounter >= 0)
      .sort((a, b) => (time(b.capturedAt) as number) - (time(a.capturedAt) as number))[0];
    lifetime = latest && fin(latest.soldCounter) ? latest.soldCounter : null;
  }
  const created = time(l.itemCreationDate);
  if (lifetime === null || created === null) return null;
  const ageDays = (nowMs - created) / DAY_MS;
  if (ageDays < 1) return null;
  return { ratePerDay: lifetime / ageDays, lifetime, ageDays };
}

/** Latest moment Arbitra holds data for this listing. */
function listingLatestMs(l: SellerListingInput): number | null {
  const ts = [time(l.lastSeenAt), ...l.snapshots.map((s) => time(s.capturedAt))].filter((t): t is number => t !== null);
  return ts.length ? Math.max(...ts) : null;
}

// ---------------------------------------------------------------------------
// Dossier types
// ---------------------------------------------------------------------------

export type PricePosition = "discount" | "market" | "premium";
export type ConcentrationLabel = "focused" | "moderate" | "diversified";
export type DiversityLabel = "narrow" | "moderate" | "wide";

export interface SellerMatchedProduct {
  productId: string;
  title: string;
  /** "competitor" if any of the seller's listings matched as a close competitor. */
  role: "competitor" | "similar";
  /** Best match score (0–100) among the seller's listings for this product. */
  matchScore: number;
  listingCount: number;
  /** Median total price (item + postage) of the seller's listings for this product. */
  sellerPrice: number | null;
  marketMedian: number | null;
  marketLowest: number | null;
  /** sellerPrice ÷ marketMedian − 1 (e.g. −0.12 = 12% below). */
  vsMarketMedian: number | null;
  position: PricePosition | null;
  /** Priced within 2% of (or below) the market lowest. */
  atOrBelowLowest: boolean | null;
}

export interface SellerCategoryShare {
  name: string;
  count: number;
  /** 0–1 share of categorised listings. */
  share: number;
}

export interface SellerDossier {
  sellerKey: string;
  identity: { username: string; marketplace: string; sellerKey: string; accountType: string | null; source: DataSource };
  isDemo: boolean;
  /** Primary currency of the listings seen (null when none). */
  currency: string | null;
  provenance: { firstObservedAt: string | null; lastObservedAt: string | null; observationCount: number; label: string };
  feedback: { score: number | null; percentage: number | null; topRated: boolean | null };
  activeResearchedListings: {
    count: number;
    /** All listings Arbitra has seen for this seller, including ended ones. */
    totalSeen: number;
    label: string;
  };
  /** Which listings the profile metrics describe: currently active ones, or (if none are active) all seen. */
  basis: { kind: "active" | "all_seen"; listingCount: number; note: string | null };
  matchedProducts: SellerMatchedProduct[];
  categories: SellerCategoryShare[];
  uncategorisedListings: number;
  categoryConcentration: { hhi: number; label: ConcentrationLabel; topCategory: string; topShare: number; text: string } | null;
  productDiversity: {
    listingsSeen: number;
    distinctCategories: number;
    distinctBrands: number;
    unbrandedListings: number;
    distinctMatchedProducts: number;
    label: DiversityLabel | null;
    text: string;
  };
  priceSummary: { count: number; min: number; median: number; max: number } | null;
  pricePositioning: {
    /** Median of (seller price ÷ market median) across matched products. */
    ratio: number;
    /** (ratio − 1) × 100, rounded to 1 dp. */
    pct: number;
    label: PricePosition;
    productsCompared: number;
    text: string;
  } | null;
  shippingStrategy: {
    freeShare: number;
    freeCount: number;
    knownCount: number;
    unknownCount: number;
    medianPaidPostage: number | null;
    text: string;
  } | null;
  observedActivity: {
    label: string;
    trackingSince: string | null;
    trackingDays: number | null;
    /** False until Arbitra has looked at this seller more than once. */
    changeTracking: boolean;
    additions7: number | null;
    additions30: number | null;
    removals7: number | null;
    removals30: number | null;
    removalsTotal: number | null;
    /** Listings whose eBay creation date is within 30 days (null when no creation dates are known). */
    createdOnEbay30: number | null;
    priceChanges: { total: number; cuts: number; rises: number; cuts30: number; listingsWithCuts: number; listingsWithHistory: number } | null;
    notes: string[];
  };
  productOverlap: {
    matchedProductCount: number;
    competitorProductCount: number;
    similarProductCount: number;
    matchedListingCount: number;
    basisListingCount: number;
    shareOfSellerListings: number | null;
    researchedProductCount: number | null;
    shareOfResearch: number | null;
    /** True when the overlap is with listings that are currently active. */
    current: boolean;
    label: string;
  };
  sellerStrength: ExplainedScore;
  pricingAggressiveness: ExplainedScore;
  threatScore: ExplainedScore;
  behaviourOverTime: {
    label: string;
    observationCount: number;
    firstObservedAt: string | null;
    lastObservedAt: string | null;
    spanDays: number | null;
    points: Array<{ observedAt: string; feedbackScore: number | null; activeListingsSeen: number }>;
    feedbackGrowth: { from: number; to: number; change: number; days: number; perDay: number | null } | null;
    listingsSeen: { first: number; latest: number; min: number; max: number; change: number } | null;
    summary: string[];
  };
  confidence: Confidence;
  /** Short plain-English summary lines. */
  summary: string[];
}

// ---------------------------------------------------------------------------
// Dossier
// ---------------------------------------------------------------------------

function positionFor(ratio: number): PricePosition {
  if (ratio < 1 - POSITION_BAND) return "discount";
  if (ratio > 1 + POSITION_BAND) return "premium";
  return "market";
}

export function positioningText(ratio: number, products: number): string {
  const p = Math.round(Math.abs(ratio - 1) * 100);
  const across = `across ${plural(products, "matched product")}`;
  const pos = positionFor(ratio);
  if (pos === "discount") return `Typically ${p}% below the market median ${across}`;
  if (pos === "premium") return `Typically ${p}% above the market median ${across}`;
  return `Priced in line with the market median ${across}`;
}

function buildMatchedProducts(listings: SellerListingInput[]): SellerMatchedProduct[] {
  const groups = new Map<string, SellerListingInput[]>();
  for (const l of [...listings].sort(byListingId)) {
    if (!l.matchedProduct) continue;
    const g = groups.get(l.matchedProduct.productId) ?? [];
    g.push(l);
    groups.set(l.matchedProduct.productId, g);
  }
  const out: SellerMatchedProduct[] = [];
  for (const [productId, ls] of groups) {
    const mps = ls.map((l) => l.matchedProduct as SellerMatchedProductInput);
    const totals = ls.map(totalPrice).filter(fin);
    const sellerPrice = totals.length ? round2(median(totals) as number) : null;
    const mm = mps.find((m) => fin(m.marketMedian) && m.marketMedian > 0)?.marketMedian ?? null;
    const ml = mps.find((m) => fin(m.marketLowest) && m.marketLowest > 0)?.marketLowest ?? null;
    const ratio = sellerPrice !== null && mm !== null ? sellerPrice / mm : null;
    const scores = mps.map((m) => m.matchScore).filter(fin);
    out.push({
      productId,
      title: mps[0].title,
      role: mps.some((m) => m.role === "competitor") ? "competitor" : "similar",
      matchScore: scores.length ? Math.round(Math.max(...scores)) : 0,
      listingCount: ls.length,
      sellerPrice,
      marketMedian: mm,
      marketLowest: ml,
      vsMarketMedian: ratio === null ? null : round2(ratio - 1),
      position: ratio === null ? null : positionFor(ratio),
      atOrBelowLowest: sellerPrice !== null && ml !== null ? sellerPrice <= ml * (1 + LOWEST_TOLERANCE) : null,
    });
  }
  return out.sort((a, b) => (a.role === b.role ? 0 : a.role === "competitor" ? -1 : 1) || b.matchScore - a.matchScore || a.title.localeCompare(b.title));
}

function scoreFrom(parts: Array<{ w: number; v: number }>): number | null {
  const tw = parts.reduce((s, p) => s + p.w, 0);
  if (tw <= 0) return null;
  const v = parts.reduce((s, p) => s + p.w * p.v, 0) / tw;
  return Number.isFinite(v) ? Math.round(clamp01(v) * 100) : null;
}

export function buildSellerDossier(input: BuildSellerDossierInput): SellerDossier {
  const { profile, listings, now } = input;
  const nowMs = now.getTime();
  const isDemo = profile.isDemo || profile.source === "demo" || listings.some((l) => l.source === "demo");

  // ---- observations & tracking window
  const obs = input.observations
    .filter((o) => time(o.observedAt) !== null)
    .sort((a, b) => (time(a.observedAt) as number) - (time(b.observedAt) as number));
  const latestObs = obs.length ? obs[obs.length - 1] : null;
  const latestObsMs = latestObs ? (time(latestObs.observedAt) as number) : null;

  const firstTimes = [...obs.map((o) => time(o.observedAt)), ...listings.map((l) => time(l.firstSeenAt))].filter((t): t is number => t !== null);
  const lastTimes = [...obs.map((o) => time(o.observedAt)), ...listings.map(listingLatestMs)].filter((t): t is number => t !== null);
  const firstObservedMs = firstTimes.length ? Math.min(...firstTimes) : null;
  const lastObservedMs = lastTimes.length ? Math.max(...lastTimes) : null;
  const firstObservedAt = firstObservedMs === null ? null : new Date(firstObservedMs).toISOString();
  const lastObservedAt = lastObservedMs === null ? null : new Date(lastObservedMs).toISOString();
  const provenanceLabel = observedSinceLabel(firstObservedAt);
  const freshnessHours = lastObservedMs === null ? null : Math.max(0, (nowMs - lastObservedMs) / HOUR_MS);

  // ---- current vs removed
  const latestIds = new Set(latestObs?.listingIds ?? []);
  const missedLatest = (l: SellerListingInput) => {
    if (latestObsMs === null) return false;
    const ls = time(l.lastSeenAt);
    return ls !== null && ls < latestObsMs - MISSED_TOLERANCE_HOURS * HOUR_MS && !latestIds.has(l.listingId);
  };
  const removed = listings.filter((l) => !l.active || missedLatest(l));
  const removedIds = new Set(removed.map((l) => l.listingId));
  const current = listings.filter((l) => !removedIds.has(l.listingId));
  const basisKind: "active" | "all_seen" = current.length || !listings.length ? "active" : "all_seen";
  const basis = basisKind === "active" ? current : listings;
  const basisNote =
    basisKind === "all_seen" ? "None of this seller's listings are currently active in your research — figures describe listings seen previously." : null;

  // ---- reliability
  const profileRel = isDemo ? providerReliability("demo") : providerReliability(profile.source);
  const listingRel = mean(listings.map((l) => providerReliability(l.source)));
  const dataRel = isDemo ? providerReliability("demo") : listingRel === null ? profileRel : Math.min(profileRel, listingRel);

  // ---- currency
  const currencyCounts = new Map<string, number>();
  for (const l of listings) currencyCounts.set(l.currency, (currencyCounts.get(l.currency) ?? 0) + 1);
  const currency = [...currencyCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;

  // ---- categories
  const catCounts = new Map<string, number>();
  let uncategorised = 0;
  for (const l of basis) {
    const c = l.categoryName?.trim();
    if (c) catCounts.set(c, (catCounts.get(c) ?? 0) + 1);
    else uncategorised++;
  }
  const categorisedTotal = [...catCounts.values()].reduce((a, b) => a + b, 0);
  const categories: SellerCategoryShare[] = [...catCounts.entries()]
    .map(([name, count]) => ({ name, count, share: round2(count / categorisedTotal) }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  let categoryConcentration: SellerDossier["categoryConcentration"] = null;
  const catHhi = hhi([...catCounts.values()]);
  if (categorisedTotal >= 2 && catHhi !== null) {
    const label: ConcentrationLabel = catHhi >= 0.5 ? "focused" : catHhi >= 0.25 ? "moderate" : "diversified";
    const top = categories[0];
    const topShare = top.count / categorisedTotal;
    categoryConcentration = {
      hhi: round2(catHhi),
      label,
      topCategory: top.name,
      topShare: round2(topShare),
      text:
        label === "focused"
          ? `Focused: ${pct0(topShare)} of listings seen are in ${top.name}`
          : label === "moderate"
            ? `Moderately concentrated across ${plural(categories.length, "category", "categories")} (largest: ${top.name}, ${pct0(topShare)})`
            : `Diversified across ${plural(categories.length, "category", "categories")} (largest: ${top.name}, ${pct0(topShare)})`,
    };
  }

  // ---- matched products & diversity
  const matchedProducts = buildMatchedProducts(basis);
  const brands = new Set<string>();
  let unbranded = 0;
  for (const l of basis) {
    const b = l.brand?.trim().toLowerCase();
    if (!b) continue;
    if (NON_BRANDS.has(b)) unbranded++;
    else brands.add(b);
  }
  const diversityLabel: DiversityLabel | null =
    basis.length < 3 ? null : catCounts.size >= 6 || (catCounts.size >= 4 && brands.size >= 6) ? "wide" : catCounts.size >= 3 ? "moderate" : "narrow";
  const productDiversity: SellerDossier["productDiversity"] = {
    listingsSeen: basis.length,
    distinctCategories: catCounts.size,
    distinctBrands: brands.size,
    unbrandedListings: unbranded,
    distinctMatchedProducts: matchedProducts.length,
    label: diversityLabel,
    text:
      diversityLabel === null
        ? "Too few listings seen to judge product range"
        : `${diversityLabel === "wide" ? "Wide" : diversityLabel === "moderate" ? "Moderate" : "Narrow"} range in your research: ${plural(catCounts.size, "category", "categories")}, ${plural(brands.size, "brand")}${unbranded ? `, ${unbranded} unbranded` : ""}`,
  };

  // ---- price summary & positioning
  const totals = basis.map(totalPrice).filter(fin);
  const priceSummary = totals.length
    ? { count: totals.length, min: Math.min(...totals), median: round2(median(totals) as number), max: Math.max(...totals) }
    : null;
  const ratios = matchedProducts.filter((m) => m.sellerPrice !== null && m.marketMedian !== null).map((m) => (m.sellerPrice as number) / (m.marketMedian as number));
  const posRatio = median(ratios);
  const pricePositioning: SellerDossier["pricePositioning"] =
    posRatio === null || !Number.isFinite(posRatio)
      ? null
      : { ratio: round2(posRatio), pct: round1((posRatio - 1) * 100), label: positionFor(posRatio), productsCompared: ratios.length, text: positioningText(posRatio, ratios.length) };

  // ---- postage
  const known = basis.filter((l) => fin(l.shipping));
  const free = known.filter((l) => (l.shipping as number) <= 0);
  const paid = known.filter((l) => (l.shipping as number) > 0).map((l) => l.shipping as number);
  let shippingStrategy: SellerDossier["shippingStrategy"] = null;
  if (known.length) {
    const share = free.length / known.length;
    const medPaid = paid.length ? round2(median(paid) as number) : null;
    shippingStrategy = {
      freeShare: round2(share),
      freeCount: free.length,
      knownCount: known.length,
      unknownCount: basis.length - known.length,
      medianPaidPostage: medPaid,
      text:
        share >= 0.8
          ? `Free postage on ${pct0(share)} of listings with known postage`
          : share >= 0.5
            ? `Mostly free postage (${pct0(share)} of listings with known postage)`
            : share > 0
              ? `Mixed postage: ${pct0(share)} free, the rest charged`
              : "Charges postage on every listing with known postage",
    };
  }

  // ---- observed activity
  const baselineCutoff = firstObservedMs === null ? null : firstObservedMs + BASELINE_TOLERANCE_HOURS * HOUR_MS;
  // Additions/removals are only meaningful once Arbitra has looked at the seller's listings at least
  // twice (seller research observations). Listings seen in product searches alone cover only part of a
  // seller's range, so they can't prove that nothing new was listed.
  const changeTracking = baselineCutoff !== null && obs.length >= 2;
  const trackingDays = firstObservedMs === null ? null : round1(Math.max(0, (nowMs - firstObservedMs) / DAY_MS));
  const additionsWithin = (days: number) =>
    listings.filter((l) => {
      const f = time(l.firstSeenAt);
      return f !== null && baselineCutoff !== null && f > baselineCutoff && f >= nowMs - days * DAY_MS;
    }).length;
  const removalsWithin = (days: number) =>
    removed.filter((l) => {
      const s = time(l.lastSeenAt);
      return s !== null && s >= nowMs - days * DAY_MS;
    }).length;
  const withCreation = listings.filter((l) => time(l.itemCreationDate) !== null);
  const createdOnEbay30 = withCreation.length ? withCreation.filter((l) => (time(l.itemCreationDate) as number) >= nowMs - RECENT_DAYS * DAY_MS).length : null;

  const histories = listings.map((l) => priceHistory(l, nowMs)).filter((h): h is PriceHistory => h !== null);
  const priceChanges = histories.length
    ? {
        total: histories.reduce((s, h) => s + h.cuts + h.rises, 0),
        cuts: histories.reduce((s, h) => s + h.cuts, 0),
        rises: histories.reduce((s, h) => s + h.rises, 0),
        cuts30: histories.reduce((s, h) => s + h.cuts30, 0),
        listingsWithCuts: histories.filter((h) => h.cuts > 0).length,
        listingsWithHistory: histories.length,
      }
    : null;
  const activityNotes: string[] = [];
  if (!listings.length) activityNotes.push("No listings from this seller have been seen in your research yet.");
  else if (!changeTracking) activityNotes.push("Arbitra has only looked at this seller once — additions and removals appear after the next observation.");
  if (changeTracking && trackingDays !== null && trackingDays < 30)
    activityNotes.push(`Tracking covers only ${daysText(trackingDays)} — the 30-day figures cover that shorter period.`);
  if (!priceChanges && listings.length) activityNotes.push("No repeated price snapshots yet, so price changes can't be counted.");
  activityNotes.push("Additions and removals count only listings seen in your research, not the seller's whole eBay catalogue.");

  const observedActivity: SellerDossier["observedActivity"] = {
    label: provenanceLabel,
    trackingSince: firstObservedAt,
    trackingDays,
    changeTracking,
    additions7: changeTracking ? additionsWithin(7) : null,
    additions30: changeTracking ? additionsWithin(30) : null,
    removals7: changeTracking ? removalsWithin(7) : null,
    removals30: changeTracking ? removalsWithin(30) : null,
    removalsTotal: changeTracking ? removed.length : null,
    createdOnEbay30,
    priceChanges,
    notes: activityNotes,
  };

  // ---- overlap
  const competitorProducts = matchedProducts.filter((m) => m.role === "competitor").length;
  const similarProducts = matchedProducts.length - competitorProducts;
  const matchedListings = basis.filter((l) => l.matchedProduct);
  const researched = fin(input.researchedProductCount) && input.researchedProductCount > 0 ? Math.round(input.researchedProductCount) : null;
  const overlapCurrent = basisKind === "active" && matchedProducts.length > 0;
  const productOverlap: SellerDossier["productOverlap"] = {
    matchedProductCount: matchedProducts.length,
    competitorProductCount: competitorProducts,
    similarProductCount: similarProducts,
    matchedListingCount: matchedListings.length,
    basisListingCount: basis.length,
    shareOfSellerListings: basis.length ? round2(matchedListings.length / basis.length) : null,
    researchedProductCount: researched,
    shareOfResearch: researched !== null ? round2(Math.min(1, matchedProducts.length / researched)) : null,
    current: overlapCurrent,
    label: matchedProducts.length
      ? `${basisKind === "active" ? "Competes" : "Previously competed"} on ${matchedProducts.length} of your researched products${researched !== null ? ` (of ${researched})` : ""}`
      : "No overlap with your research",
  };

  // ---- seller strength
  const sellerStrength = strengthScore(profile, current.length, freshnessHours, profileRel);

  // ---- pricing aggressiveness
  const pricingAggressiveness = aggressivenessScore(matchedListings, pricePositioning, priceChanges, freshnessHours, dataRel);

  // ---- threat
  const threatScore = threatScoreFor({
    overlapCurrent,
    competitorProducts,
    similarProducts,
    matchedListings,
    strength: sellerStrength,
    aggressiveness: pricingAggressiveness,
    freshnessHours,
    dataRel,
    researched,
  });

  // ---- behaviour over time
  const behaviourOverTime = behaviourFor(obs, provenanceLabel);

  // ---- confidence
  let confidence: Confidence = listings.length
    ? computeConfidence({
        supportingPoints: listings.length,
        pointsForFullSupport: 10,
        observations: obs.length,
        observationsForFull: 4,
        freshnessHours,
        providerReliability: dataRel,
      })
    : insufficient("No listings from this seller have been seen in your research yet");
  if (isDemo) confidence = { ...confidence, reasons: ["Demo data — not real seller data", ...confidence.reasons] };

  // ---- summary
  const activeLabel = `${plural(current.length, "active listing")} seen in your research`;
  const summary: string[] = [];
  summary.push(
    `${profile.username}: ${activeLabel}${categories.length ? ` across ${plural(categories.length, "category", "categories")}` : ""}${categoryConcentration ? ` (${categoryConcentration.label})` : ""}.`,
  );
  if (pricePositioning) summary.push(`${pricePositioning.text}.`);
  if (shippingStrategy) summary.push(`${shippingStrategy.text}.`);
  summary.push(`${productOverlap.label}.`);

  return {
    sellerKey: profile.sellerKey,
    identity: { username: profile.username, marketplace: profile.marketplace, sellerKey: profile.sellerKey, accountType: profile.accountType, source: profile.source },
    isDemo,
    currency,
    provenance: { firstObservedAt, lastObservedAt, observationCount: obs.length, label: provenanceLabel },
    feedback: {
      score: fin(profile.feedbackScore) ? profile.feedbackScore : null,
      percentage: fin(profile.feedbackPercentage) ? profile.feedbackPercentage : null,
      topRated: profile.topRated,
    },
    activeResearchedListings: { count: current.length, totalSeen: listings.length, label: activeLabel },
    basis: { kind: basisKind, listingCount: basis.length, note: basisNote },
    matchedProducts,
    categories,
    uncategorisedListings: uncategorised,
    categoryConcentration,
    productDiversity,
    priceSummary,
    pricePositioning,
    shippingStrategy,
    observedActivity,
    productOverlap,
    sellerStrength,
    pricingAggressiveness,
    threatScore,
    behaviourOverTime,
    confidence,
    summary,
  };
}

function strengthScore(profile: SellerProfileInput, activeSeen: number, freshnessHours: number | null, rel: number): ExplainedScore {
  const base = { key: "seller_strength", label: "Seller strength", direction: "higher-better" as const };
  const fb = fin(profile.feedbackScore) && profile.feedbackScore >= 0 ? profile.feedbackScore : null;
  const fp = fin(profile.feedbackPercentage) ? profile.feedbackPercentage : null;
  if (fb === null && fp === null) {
    return {
      ...base,
      score: null,
      summary: "Not enough public seller data to judge strength (feedback unavailable).",
      reasons: [{ label: "Feedback", detail: "Feedback score and percentage are unavailable", impact: "neutral" }],
      confidence: insufficient("Feedback score and percentage are unavailable"),
    };
  }
  const parts: Array<{ w: number; v: number }> = [];
  const reasons: Reason[] = [];
  const src = profile.isDemo ? "demo" : profile.source;
  if (fb !== null) {
    parts.push({ w: 0.4, v: logScale(fb, 50_000) });
    reasons.push({
      label: "Feedback score",
      detail: `${groupThousands(fb)} feedback (log-scaled; 50,000+ scores full marks)`,
      impact: fb >= 1000 ? "positive" : fb >= 100 ? "neutral" : "negative",
      weight: 0.4,
      source: src,
    });
  } else reasons.push({ label: "Feedback score", detail: "Unavailable — not scored", impact: "neutral" });
  if (fp !== null) {
    parts.push({ w: 0.3, v: clamp01((fp - 96) / 4) });
    reasons.push({
      label: "Positive feedback",
      detail: `${round1(fp)}% positive (96% or below scores zero, 100% full marks)`,
      impact: fp >= 99 ? "positive" : fp >= 98 ? "neutral" : "negative",
      weight: 0.3,
      source: src,
    });
  } else reasons.push({ label: "Positive feedback", detail: "Unavailable — not scored", impact: "neutral" });
  if (profile.topRated !== null) {
    parts.push({ w: 0.15, v: profile.topRated ? 1 : 0 });
    reasons.push({ label: "Top Rated", detail: profile.topRated ? "eBay Top Rated seller" : "Not a Top Rated seller", impact: profile.topRated ? "positive" : "neutral", weight: 0.15, source: src });
  }
  parts.push({ w: 0.15, v: logScale(activeSeen, 200) });
  reasons.push({
    label: "Listing breadth",
    detail: `${plural(activeSeen, "active listing")} seen in your research (a lower bound — not the seller's full catalogue)`,
    impact: activeSeen >= 20 ? "positive" : "neutral",
    weight: 0.15,
    source: "observed",
  });
  const score = scoreFrom(parts) as number;
  const confidence = computeConfidence({ supportingPoints: parts.length, pointsForFullSupport: 4, freshnessHours, providerReliability: rel });
  const summary =
    score >= 70 ? "Well-established seller with a strong public track record." : score >= 45 ? "Established seller with a reasonable track record." : "Limited public track record so far.";
  return { ...base, score, summary, reasons, confidence };
}

function aggressivenessScore(
  matchedListings: SellerListingInput[],
  positioning: SellerDossier["pricePositioning"],
  priceChanges: SellerDossier["observedActivity"]["priceChanges"],
  freshnessHours: number | null,
  rel: number,
): ExplainedScore {
  const base = { key: "pricing_aggressiveness", label: "Pricing aggressiveness", direction: "lower-better" as const };
  const withLowest = matchedListings.filter((l) => totalPrice(l) !== null && fin(l.matchedProduct?.marketLowest) && (l.matchedProduct?.marketLowest as number) > 0);
  if (!withLowest.length && !positioning) {
    return {
      ...base,
      score: null,
      summary: "No matched market prices to compare this seller against.",
      reasons: [{ label: "Market comparison", detail: "None of this seller's listings matched a researched product with market prices", impact: "neutral" }],
      confidence: insufficient("No matched market prices"),
    };
  }
  const parts: Array<{ w: number; v: number }> = [];
  const reasons: Reason[] = [];
  if (withLowest.length) {
    const at = withLowest.filter((l) => (totalPrice(l) as number) <= (l.matchedProduct?.marketLowest as number) * (1 + LOWEST_TOLERANCE)).length;
    const share = at / withLowest.length;
    parts.push({ w: 0.45, v: share });
    reasons.push({
      label: "At the market low",
      detail: `${at} of ${plural(withLowest.length, "matched listing")} priced at or within 2% of the lowest market price`,
      impact: share >= 0.5 ? "negative" : share > 0 ? "neutral" : "positive",
      weight: 0.45,
    });
  }
  if (positioning) {
    const depth = clamp01((1 - positioning.ratio) / 0.2);
    parts.push({ w: 0.35, v: depth });
    reasons.push({
      label: "Discount vs median",
      detail: `${positioning.text} (20% or more below scores full marks)`,
      impact: positioning.label === "discount" ? "negative" : positioning.label === "premium" ? "positive" : "neutral",
      weight: 0.35,
    });
  }
  if (priceChanges && priceChanges.listingsWithHistory > 0) {
    const share = priceChanges.listingsWithCuts / priceChanges.listingsWithHistory;
    parts.push({ w: 0.2, v: clamp01(share / 0.5) });
    reasons.push({
      label: "Observed price cuts",
      detail: `${plural(priceChanges.cuts, "price cut")} on ${priceChanges.listingsWithCuts} of ${plural(priceChanges.listingsWithHistory, "listing")} with repeated snapshots (observed by Arbitra)`,
      impact: share >= 0.25 ? "negative" : "neutral",
      weight: 0.2,
      source: "observed",
    });
  } else reasons.push({ label: "Observed price cuts", detail: "No repeated price snapshots yet — not scored", impact: "neutral" });
  const score = scoreFrom(parts) as number;
  const matchScores = matchedListings.map((l) => l.matchedProduct?.matchScore).filter(fin);
  const confidence = computeConfidence({
    supportingPoints: Math.max(withLowest.length, positioning?.productsCompared ?? 0),
    pointsForFullSupport: 5,
    matchQuality: mean(matchScores),
    freshnessHours,
    providerReliability: rel,
  });
  const summary =
    score >= 65
      ? "Aggressive pricing: regularly at or near the market low."
      : score >= 35
        ? "Competitive pricing, but not consistently at the market low."
        : "Not price-aggressive: usually priced at or above the market.";
  return { ...base, score, summary, reasons, confidence };
}

function threatScoreFor(a: {
  overlapCurrent: boolean;
  competitorProducts: number;
  similarProducts: number;
  matchedListings: SellerListingInput[];
  strength: ExplainedScore;
  aggressiveness: ExplainedScore;
  freshnessHours: number | null;
  dataRel: number;
  researched: number | null;
}): ExplainedScore {
  const base = { key: "seller_threat", label: "Threat to your products", direction: "lower-better" as const };
  if (!a.overlapCurrent) {
    const detail =
      a.competitorProducts + a.similarProducts > 0
        ? "This seller's listings that matched your products are no longer active"
        : "None of this seller's listings matched a product you've researched";
    return {
      ...base,
      score: null,
      summary: "No overlap with your research — no threat score.",
      reasons: [{ label: "Overlap", detail, impact: "neutral" }],
      confidence: insufficient("No overlap with your researched products"),
    };
  }
  const units = a.competitorProducts + 0.5 * a.similarProducts;
  const overlap = clamp01(units / 3);
  const reasons: Reason[] = [
    {
      label: "Overlap with your research",
      detail: `Competes closely on ${plural(a.competitorProducts, "product")} and loosely on ${a.similarProducts}${a.researched !== null ? ` (of ${a.researched} researched)` : ""}; 3+ close overlaps score full marks`,
      impact: overlap >= 0.66 ? "negative" : "neutral",
      weight: 1 / 3,
    },
  ];
  const factors = [overlap];
  let missing = 0;
  if (a.strength.score !== null) {
    factors.push(Math.max(0.1, a.strength.score / 100));
    reasons.push({ label: "Seller strength", detail: `${a.strength.score}/100 — ${a.strength.summary}`, impact: a.strength.score >= 60 ? "negative" : "neutral", weight: 1 / 3 });
  } else {
    missing++;
    reasons.push({ label: "Seller strength", detail: "Unavailable — left out of the threat score", impact: "neutral" });
  }
  if (a.aggressiveness.score !== null) {
    factors.push(Math.max(0.1, a.aggressiveness.score / 100));
    reasons.push({
      label: "Pricing aggressiveness",
      detail: `${a.aggressiveness.score}/100 — ${a.aggressiveness.summary}`,
      impact: a.aggressiveness.score >= 50 ? "negative" : "positive",
      weight: 1 / 3,
    });
  } else {
    missing++;
    reasons.push({ label: "Pricing aggressiveness", detail: "No matched market prices — left out of the threat score", impact: "neutral" });
  }
  // Geometric mean keeps the multiplicative "strength × overlap × aggressiveness" shape on a 0–100 scale.
  const g = Math.pow(factors.reduce((p, f) => p * f, 1), 1 / factors.length);
  const score = Math.round(clamp01(g) * 100);
  const matchScores = a.matchedListings.map((l) => l.matchedProduct?.matchScore).filter(fin);
  const confidence = computeConfidence({
    supportingPoints: a.matchedListings.length,
    pointsForFullSupport: 5,
    matchQuality: mean(matchScores),
    freshnessHours: a.freshnessHours,
    providerReliability: a.dataRel,
    conflictingSignals: missing,
  });
  const summary =
    score >= 70
      ? "High threat: a strong, price-aggressive seller on several of your products."
      : score >= 45
        ? "Moderate threat on the products you share."
        : "Low threat: limited overlap, strength or price pressure.";
  return { ...base, score, summary, reasons, confidence };
}

function behaviourFor(obs: SellerObservationInput[], label: string): SellerDossier["behaviourOverTime"] {
  const points = obs.map((o) => ({
    observedAt: o.observedAt,
    feedbackScore: fin(o.feedbackScore) ? o.feedbackScore : null,
    activeListingsSeen: fin(o.activeListingsSeen) ? Math.max(0, Math.round(o.activeListingsSeen)) : 0,
  }));
  const first = points[0] ?? null;
  const last = points.length ? points[points.length - 1] : null;
  const spanDays = first && last && points.length >= 2 ? round1(((time(last.observedAt) as number) - (time(first.observedAt) as number)) / DAY_MS) : null;
  const fbPts = points.filter((p) => p.feedbackScore !== null);
  let feedbackGrowth: SellerDossier["behaviourOverTime"]["feedbackGrowth"] = null;
  if (fbPts.length >= 2) {
    const a = fbPts[0];
    const b = fbPts[fbPts.length - 1];
    const days = ((time(b.observedAt) as number) - (time(a.observedAt) as number)) / DAY_MS;
    const change = (b.feedbackScore as number) - (a.feedbackScore as number);
    feedbackGrowth = { from: a.feedbackScore as number, to: b.feedbackScore as number, change, days: round1(days), perDay: days >= 1 ? round1(change / days) : null };
  }
  let listingsSeen: SellerDossier["behaviourOverTime"]["listingsSeen"] = null;
  if (first && last) {
    const counts = points.map((p) => p.activeListingsSeen);
    listingsSeen = { first: first.activeListingsSeen, latest: last.activeListingsSeen, min: Math.min(...counts), max: Math.max(...counts), change: last.activeListingsSeen - first.activeListingsSeen };
  }
  const summary: string[] = [];
  if (!points.length) summary.push("No seller-level observations recorded yet.");
  else if (points.length === 1)
    summary.push(`One observation so far (${formatObservedDate(points[0].observedAt)}) — trends appear after Arbitra observes this seller again.`);
  else {
    if (feedbackGrowth) {
      const verb = feedbackGrowth.change >= 0 ? "grew by" : "fell by";
      summary.push(
        `Feedback ${verb} ${groupThousands(Math.abs(feedbackGrowth.change))}${feedbackGrowth.perDay !== null ? ` (≈${feedbackGrowth.perDay}/day)` : ""} between ${formatObservedDate(fbPts[0].observedAt)} and ${formatObservedDate(fbPts[fbPts.length - 1].observedAt)}. Buyers leave feedback on only some orders, so this is not a sales figure.`,
      );
    } else summary.push("Feedback wasn't available in enough observations to show growth.");
    if (listingsSeen) summary.push(`Listings seen per observation: ${listingsSeen.first} → ${listingsSeen.latest} (range ${listingsSeen.min}–${listingsSeen.max}).`);
  }
  return {
    label,
    observationCount: points.length,
    firstObservedAt: first?.observedAt ?? null,
    lastObservedAt: last?.observedAt ?? null,
    spanDays,
    points,
    feedbackGrowth,
    listingsSeen,
    summary,
  };
}

// ---------------------------------------------------------------------------
// Comparison
// ---------------------------------------------------------------------------

export type ComparisonFormat = "count" | "percent" | "score" | "money" | "text";

export interface ComparisonCell {
  value: number | null;
  /** Ready-to-show text ("—" when missing). Money cells are formatted by the UI with its currency. */
  display: string;
}

export interface ComparisonRow {
  key: string;
  label: string;
  hint: string | null;
  format: ComparisonFormat;
  /** How the leader is picked; null = no meaningful leader for this row. */
  leaderRule: "highest" | "lowest" | null;
  leaderLabel: string | null;
  /** Aligned with `SellerComparison.sellers`. */
  cells: ComparisonCell[];
  /** Indices of the leading seller(s); empty when not meaningful (fewer than two values, or all tied). */
  leaders: number[];
}

export interface PairOverlap {
  a: string;
  b: string;
  aName: string;
  bName: string;
  sharedProducts: Array<{ productId: string; title: string }>;
  sharedCategories: string[];
  /** |shared categories| ÷ |all categories of both| (null when neither has categories). */
  categoryJaccard: number | null;
}

export interface SellerComparison {
  sellers: Array<{ sellerKey: string; username: string; marketplace: string; isDemo: boolean; confidence: Confidence }>;
  rows: ComparisonRow[];
  overlaps: PairOverlap[];
  summaries: Array<{ sellerKey: string; username: string; text: string; leads: string[]; missing: string[] }>;
  isDemo: boolean;
  /** Weakest dossier confidence. */
  confidenceLevel: ConfidenceLevel;
  notes: string[];
  truncated: boolean;
}

const dash = "—";
const cell = (value: number | null, display: (v: number) => string): ComparisonCell => (value === null || !Number.isFinite(value) ? { value: null, display: dash } : { value, display: display(value) });

function leadersOf(cells: ComparisonCell[], rule: "highest" | "lowest" | null): number[] {
  if (!rule) return [];
  const vals = cells.map((c, i) => ({ v: c.value, i })).filter((x): x is { v: number; i: number } => x.v !== null);
  if (vals.length < 2) return [];
  const best = rule === "highest" ? Math.max(...vals.map((x) => x.v)) : Math.min(...vals.map((x) => x.v));
  const leaders = vals.filter((x) => Math.abs(x.v - best) < 1e-9).map((x) => x.i);
  return leaders.length === vals.length ? [] : leaders;
}

export function compareSellers(dossiers: SellerDossier[]): SellerComparison {
  const notes: string[] = [];
  const truncated = dossiers.length > MAX_COMPARED_SELLERS;
  const ds = dossiers.slice(0, MAX_COMPARED_SELLERS);
  if (truncated) notes.push(`Only the first ${MAX_COMPARED_SELLERS} sellers are compared.`);
  if (ds.length < 2) notes.push("Add at least two sellers to compare.");

  const posDisplay = (v: number) => {
    const p = Math.round(Math.abs(v));
    return Math.abs(v) < POSITION_BAND * 100 ? "At market" : v < 0 ? `${p}% below market` : `${p}% above market`;
  };

  const defs: Array<Omit<ComparisonRow, "leaders">> = [
    {
      key: "feedback",
      label: "Feedback score",
      hint: null,
      format: "count",
      leaderRule: "highest",
      leaderLabel: "Most feedback",
      cells: ds.map((d) => cell(d.feedback.score, groupThousands)),
    },
    {
      key: "feedback_pct",
      label: "Positive feedback",
      hint: null,
      format: "percent",
      leaderRule: "highest",
      leaderLabel: "Highest positive feedback",
      cells: ds.map((d) => cell(d.feedback.percentage, (v) => `${round1(v)}%`)),
    },
    {
      key: "listings_seen",
      label: "Active listings seen",
      hint: "In your research — not the seller's full catalogue",
      format: "count",
      leaderRule: "highest",
      leaderLabel: "Most listings seen",
      cells: ds.map((d) => cell(d.activeResearchedListings.count, (v) => `${v}`)),
    },
    {
      key: "categories",
      label: "Categories",
      hint: "Distinct categories among listings seen",
      format: "count",
      leaderRule: null,
      leaderLabel: null,
      cells: ds.map((d) => {
        const n = d.categories.length;
        const c = cell(n > 0 ? n : null, (v) => `${v}`);
        return d.categoryConcentration && c.value !== null ? { ...c, display: `${c.display} (${d.categoryConcentration.label})` } : c;
      }),
    },
    {
      key: "median_price",
      label: "Median listing price",
      hint: "Item + postage, listings seen",
      format: "money",
      leaderRule: null,
      leaderLabel: null,
      cells: ds.map((d) => cell(d.priceSummary?.median ?? null, (v) => `${round2(v)}`)),
    },
    {
      key: "positioning",
      label: "Price vs market",
      hint: "Median across matched products",
      format: "text",
      leaderRule: "lowest",
      leaderLabel: "Cheapest vs market",
      cells: ds.map((d) => cell(d.pricePositioning?.pct ?? null, posDisplay)),
    },
    {
      key: "free_postage",
      label: "Free postage",
      hint: "Share of listings with known postage",
      format: "percent",
      leaderRule: "highest",
      leaderLabel: "Most free postage",
      cells: ds.map((d) => cell(d.shippingStrategy ? Math.round(d.shippingStrategy.freeShare * 100) : null, (v) => `${v}%`)),
    },
    {
      key: "strength",
      label: "Seller strength",
      hint: null,
      format: "score",
      leaderRule: "highest",
      leaderLabel: "Strongest",
      cells: ds.map((d) => cell(d.sellerStrength.score, (v) => `${v}/100`)),
    },
    {
      key: "aggressiveness",
      label: "Pricing aggressiveness",
      hint: null,
      format: "score",
      leaderRule: "highest",
      leaderLabel: "Most price-aggressive",
      cells: ds.map((d) => cell(d.pricingAggressiveness.score, (v) => `${v}/100`)),
    },
    {
      key: "threat",
      label: "Threat to your products",
      hint: null,
      format: "score",
      leaderRule: "highest",
      leaderLabel: "Biggest threat",
      cells: ds.map((d) => cell(d.threatScore.score, (v) => `${v}/100`)),
    },
    {
      key: "additions_30d",
      label: "New listings (30 days)",
      hint: "Observed by Arbitra",
      format: "count",
      leaderRule: "highest",
      leaderLabel: "Most new listings",
      cells: ds.map((d) => cell(d.observedActivity.additions30, (v) => `${v}`)),
    },
  ];
  const rows: ComparisonRow[] = defs.map((r) => ({ ...r, leaders: leadersOf(r.cells, r.leaderRule) }));

  const overlaps: PairOverlap[] = [];
  for (let i = 0; i < ds.length; i++) {
    for (let j = i + 1; j < ds.length; j++) {
      const a = ds[i];
      const b = ds[j];
      const bProducts = new Set(b.matchedProducts.map((m) => m.productId));
      const sharedProducts = a.matchedProducts.filter((m) => bProducts.has(m.productId)).map((m) => ({ productId: m.productId, title: m.title }));
      const aCats = new Set(a.categories.map((c) => c.name));
      const bCats = new Set(b.categories.map((c) => c.name));
      const sharedCategories = [...aCats].filter((c) => bCats.has(c)).sort((x, y) => x.localeCompare(y));
      const union = new Set([...aCats, ...bCats]).size;
      overlaps.push({
        a: a.sellerKey,
        b: b.sellerKey,
        aName: a.identity.username,
        bName: b.identity.username,
        sharedProducts,
        sharedCategories,
        categoryJaccard: union ? round2(sharedCategories.length / union) : null,
      });
    }
  }

  const summaries = ds.map((d, i) => {
    const leads = rows.filter((r) => r.leaders.includes(i) && r.leaderLabel).map((r) => r.leaderLabel as string);
    const missing: string[] = [];
    if (d.feedback.score === null) missing.push("feedback score");
    if (d.feedback.percentage === null) missing.push("positive feedback");
    if (!d.pricePositioning) missing.push("market price comparison");
    if (!d.shippingStrategy) missing.push("postage");
    const parts: string[] = [];
    parts.push(leads.length ? `${leads.join(", ")}.` : "Doesn't lead on any compared metric.");
    if (d.pricePositioning) parts.push(`${d.pricePositioning.text}.`);
    parts.push(d.threatScore.score === null ? "No overlap with your research." : `Threat ${d.threatScore.score}/100 on ${plural(d.productOverlap.matchedProductCount, "shared product")}.`);
    if (missing.length) parts.push(`Unavailable: ${missing.join(", ")}.`);
    return { sellerKey: d.sellerKey, username: d.identity.username, text: parts.join(" "), leads, missing };
  });

  if (ds.some((d) => d.activeResearchedListings.count === 0)) notes.push("Some sellers have no active listings in your research, so their figures are limited.");
  notes.push("All figures describe listings seen in your research and Arbitra's own observations — not the sellers' full eBay activity.");

  return {
    sellers: ds.map((d) => ({ sellerKey: d.sellerKey, username: d.identity.username, marketplace: d.identity.marketplace, isDemo: d.isDemo, confidence: d.confidence })),
    rows,
    overlaps,
    summaries,
    isDemo: ds.some((d) => d.isDemo),
    confidenceLevel: ds.length ? weakestLevel(...ds.map((d) => d.confidence.level)) : "INSUFFICIENT_DATA",
    notes,
    truncated,
  };
}

// ---------------------------------------------------------------------------
// Seller product performance (section 5)
// ---------------------------------------------------------------------------

export type EvidenceKind = "REAL" | "OBSERVED" | "ESTIMATED";
export type PerformanceMode = "real" | "observed" | "estimated" | "insufficient";

export interface PerformanceEntry {
  listingId: string;
  title: string;
  categoryName: string | null;
  price: number | null;
  shipping: number | null;
  currency: string;
  active: boolean;
  matchedProductTitle: string | null;
  evidence: EvidenceKind;
  isDemo: boolean;
  /** Units sold per day on the evidence used (null when the entry rests on non-rate signals such as "no longer active"). */
  ratePerDay: number | null;
  /** One-line headline of the evidence, e.g. "0.27 sold/day · 8 sold in the last 30 days (eBay Insights)". */
  metric: string;
  /** Every signal supporting the entry's placement. */
  signals: string[];
}

export interface SellerPerformance {
  mode: PerformanceMode;
  /** Evidence kind of the ranked lists (null when insufficient). */
  evidence: EvidenceKind | null;
  labels: { best: string; weakest: string; emerging: string; declining: string };
  best: PerformanceEntry[];
  weakest: PerformanceEntry[];
  emerging: PerformanceEntry[];
  declining: PerformanceEntry[];
  /** Set when there's nothing to rank (HISTORICAL SALES DATA UNAVAILABLE …). */
  message: string | null;
  notes: string[];
  rankedCount: number;
  /** Active listings not in the ranking (weaker or no sales evidence). */
  notRankedCount: number;
  listingsConsidered: number;
  confidence: Confidence;
  isDemo: boolean;
}

interface ListingEvidence {
  l: SellerListingInput;
  real: RealEvidence | null;
  observed: CounterHistory | null;
  estimated: EstimatedEvidence | null;
  prices: PriceHistory | null;
}

function baseEntry(l: SellerListingInput): Omit<PerformanceEntry, "evidence" | "ratePerDay" | "metric" | "signals"> {
  return {
    listingId: l.listingId,
    title: l.title,
    categoryName: l.categoryName,
    price: fin(l.price) ? l.price : null,
    shipping: fin(l.shipping) ? l.shipping : null,
    currency: l.currency,
    active: l.active,
    matchedProductTitle: l.matchedProduct?.title ?? null,
    isDemo: l.source === "demo",
  };
}

function realSignals(r: RealEvidence): string[] {
  const s: string[] = [];
  if (r.sold30 !== null) s.push(`${r.sold30} sold in the last 30 days (${r.sourceLabel})`);
  if (r.sold90 !== null) s.push(`${r.sold90} sold in the last 90 days (${r.sourceLabel})`);
  if (r.lastSoldAt) s.push(`Last sold ${formatObservedDate(r.lastSoldAt)}`);
  return s;
}

function rankedEntry(e: ListingEvidence, kind: EvidenceKind): PerformanceEntry {
  const b = baseEntry(e.l);
  if (kind === "REAL") {
    const r = e.real as RealEvidence;
    const headline = r.sold30 !== null ? `${r.sold30} sold in the last 30 days` : `${r.sold90} sold in the last 90 days`;
    return { ...b, evidence: "REAL", ratePerDay: round2(r.ratePerDay), metric: `${rateText(r.ratePerDay)} sold/day · ${headline} (${r.sourceLabel})`, signals: realSignals(r) };
  }
  if (kind === "OBSERVED") {
    const o = e.observed as CounterHistory;
    return {
      ...b,
      evidence: "OBSERVED",
      ratePerDay: round2(o.ratePerDay),
      metric: `${rateText(o.ratePerDay)} sold/day · counter +${o.delta} over ${daysText(o.spanDays)} (observed by Arbitra)`,
      signals: [`eBay's sold counter rose by ${o.delta} over ${daysText(o.spanDays)} across ${o.points} snapshots (observed by Arbitra)`],
    };
  }
  const est = e.estimated as EstimatedEvidence;
  return {
    ...b,
    evidence: "ESTIMATED",
    ratePerDay: round2(est.ratePerDay),
    metric: `≈${rateText(est.ratePerDay)} sold/day · ${est.lifetime} lifetime sold ÷ ${daysText(est.ageDays)} listed (estimated)`,
    signals: [`${est.lifetime} sold since it was listed ${agoText(est.ageDays)} (eBay lifetime counter)`, PERFORMANCE_LABELS.estimatedNote],
  };
}

const evidenceFor = (e: ListingEvidence, kind: EvidenceKind) => (kind === "REAL" ? e.real : kind === "OBSERVED" ? e.observed : e.estimated);
const rateFor = (e: ListingEvidence, kind: EvidenceKind) => (evidenceFor(e, kind) as { ratePerDay: number }).ratePerDay;

export function sellerProductPerformance(listings: SellerListingInput[], now: Date): SellerPerformance {
  const nowMs = now.getTime();
  const isDemo = listings.some((l) => l.source === "demo");
  const ev: ListingEvidence[] = [...listings].sort(byListingId).map((l) => ({
    l,
    real: realEvidence(l),
    observed: counterHistory(l),
    estimated: estimatedEvidence(l, nowMs),
    prices: priceHistory(l, nowMs),
  }));
  const active = ev.filter((e) => e.l.active);

  // Rank within ONE evidence tier so listings are compared like for like.
  const tiers: Array<{ kind: EvidenceKind; mode: PerformanceMode; members: ListingEvidence[] }> = [
    { kind: "REAL", mode: "real", members: active.filter((e) => e.real) },
    { kind: "OBSERVED", mode: "observed", members: active.filter((e) => e.observed) },
    { kind: "ESTIMATED", mode: "estimated", members: active.filter((e) => e.estimated) },
  ];
  const tier = tiers.find((t) => t.members.length >= 2) ?? tiers.find((t) => t.members.length >= 1) ?? null;

  if (!tier) {
    return {
      mode: "insufficient",
      evidence: null,
      labels: { best: PERFORMANCE_LABELS.observedBest, weakest: PERFORMANCE_LABELS.observedWeakest, emerging: PERFORMANCE_LABELS.emerging, declining: PERFORMANCE_LABELS.declining },
      best: [],
      weakest: [],
      emerging: [],
      declining: [],
      message: PERFORMANCE_LABELS.insufficient,
      notes: [
        listings.length
          ? "No real sold history, no repeated sold-counter snapshots and no lifetime counter with a listing date for this seller's active listings."
          : "No listings from this seller have been seen in your research yet.",
        "Connect eBay Marketplace Insights, import sold data as CSV, or let Arbitra observe these listings over time.",
      ],
      rankedCount: 0,
      notRankedCount: active.length,
      listingsConsidered: listings.length,
      confidence: insufficient("No sales evidence for this seller's listings"),
      isDemo,
    };
  }

  const kind = tier.kind;
  const ranked = [...tier.members].sort((a, b) => rateFor(b, kind) - rateFor(a, kind) || byListingId(a.l, b.l));
  const bestCount = Math.min(MAX_PERFORMANCE_ENTRIES, Math.ceil(ranked.length / 2));
  const weakestCount = Math.min(MAX_PERFORMANCE_ENTRIES, ranked.length - bestCount);
  const best = ranked.slice(0, bestCount).map((e) => rankedEntry(e, kind));
  const weakest = ranked
    .slice(ranked.length - weakestCount)
    .reverse()
    .map((e) => rankedEntry(e, kind));

  // ---- emerging: recently first seen / recently created, with positive counter growth
  const firstSeen = listings.map((l) => time(l.firstSeenAt)).filter((t): t is number => t !== null);
  const baselineCutoff = firstSeen.length ? Math.min(...firstSeen) + BASELINE_TOLERANCE_HOURS * HOUR_MS : null;
  const recentCut = nowMs - RECENT_DAYS * DAY_MS;

  const declining: Array<{ entry: PerformanceEntry; weight: number }> = [];
  for (const e of ev) {
    const signals: string[] = [];
    let entryKind: EvidenceKind = "OBSERVED";
    let rate: number | null = null;
    let weight = 0;
    if (e.real && e.real.priorRate !== null && e.real.recentRate !== null && e.real.priorRate > 0 && e.real.recentRate < 0.5 * e.real.priorRate) {
      signals.push(
        `Sales slowed: ${rateText(e.real.recentRate)}/day in the last 30 days vs ${rateText(e.real.priorRate)}/day in the 60 days before (${e.real.sourceLabel})`,
      );
      entryKind = "REAL";
      rate = round2(e.real.recentRate);
      weight += 2;
    } else if (e.observed?.halves && e.observed.halves.earlierRate > 0 && e.observed.halves.laterRate < 0.5 * e.observed.halves.earlierRate) {
      signals.push(
        `Sold-counter growth slowed: ${rateText(e.observed.halves.laterRate)}/day recently vs ${rateText(e.observed.halves.earlierRate)}/day earlier (observed by Arbitra)`,
      );
      rate = round2(e.observed.halves.laterRate);
      weight += 2;
    }
    if (!e.l.active) {
      signals.push(`No longer active — last seen ${formatObservedDate(e.l.lastSeenAt)} (it may have ended, sold out or been removed)`);
      weight += 1;
    }
    if (e.prices && e.prices.cuts >= 2 && e.observed && e.observed.delta === 0) {
      signals.push(`${e.prices.cuts} price cuts with no sold-counter growth over ${daysText(e.observed.spanDays)} (observed by Arbitra)`);
      weight += 2;
    }
    if (!signals.length) continue;
    const b = baseEntry(e.l);
    declining.push({ entry: { ...b, evidence: entryKind, ratePerDay: rate, metric: signals[0], signals }, weight });
  }
  declining.sort((a, b) => b.weight - a.weight || b.entry.signals.length - a.entry.signals.length || byListingId(a.entry, b.entry));
  const decliningIds = new Set(declining.map((d) => d.entry.listingId));

  const emerging: PerformanceEntry[] = [];
  for (const e of active) {
    if (decliningIds.has(e.l.listingId)) continue;
    const f = time(e.l.firstSeenAt);
    const created = time(e.l.itemCreationDate);
    const newlySeen = f !== null && baselineCutoff !== null && f > baselineCutoff && f >= recentCut;
    const newlyCreated = created !== null && created >= recentCut && created <= nowMs;
    if (!newlySeen && !newlyCreated) continue;
    const signals: string[] = [];
    if (newlySeen) signals.push(`First seen by Arbitra ${agoText((nowMs - (f as number)) / DAY_MS)}`);
    if (newlyCreated) signals.push(`Listed on eBay ${agoText((nowMs - (created as number)) / DAY_MS)} (eBay creation date)`);
    let entryKind: EvidenceKind | null = null;
    let rate: number | null = null;
    let headline = "";
    if (e.real && e.real.sold30 !== null && e.real.sold30 > 0) {
      entryKind = "REAL";
      rate = round2(e.real.sold30 / 30);
      headline = `${e.real.sold30} sold in the last 30 days (${e.real.sourceLabel})`;
    } else if (e.observed && e.observed.delta > 0) {
      entryKind = "OBSERVED";
      rate = round2(e.observed.ratePerDay);
      headline = `Sold counter +${e.observed.delta} over ${daysText(e.observed.spanDays)} (observed by Arbitra)`;
    } else if (newlyCreated && e.estimated && e.estimated.lifetime > 0) {
      entryKind = "ESTIMATED";
      rate = round2(e.estimated.ratePerDay);
      headline = `${e.estimated.lifetime} sold since it was listed ${agoText(e.estimated.ageDays)} (eBay lifetime counter)`;
    }
    if (!entryKind) continue;
    signals.push(headline);
    if (entryKind === "ESTIMATED") signals.push(PERFORMANCE_LABELS.estimatedNote);
    emerging.push({ ...baseEntry(e.l), evidence: entryKind, ratePerDay: rate, metric: headline, signals });
  }
  emerging.sort((a, b) => (b.ratePerDay ?? -1) - (a.ratePerDay ?? -1) || byListingId(a, b));

  // ---- notes & confidence
  const notes: string[] = [];
  if (kind === "REAL") {
    const srcs = [...new Set(ranked.map((e) => (e.real as RealEvidence).sourceLabel))].join(" / ");
    notes.push(`Ranked on real sold history (${srcs}) for ${plural(ranked.length, "listing")}.`);
  } else if (kind === "OBSERVED") {
    notes.push("Ranked on changes in eBay's sold counter between Arbitra's own snapshots — not full sales history.");
  } else {
    notes.push(PERFORMANCE_LABELS.estimatedNote);
    notes.push("Lifetime averages hide recent changes — treat this ranking with caution.");
  }
  if (ranked.length === 1) notes.push("Only one listing has this kind of sales evidence, so there is nothing to compare it with yet.");
  const notRanked = active.length - ranked.length;
  if (notRanked > 0) notes.push(`${plural(notRanked, "active listing")} with weaker or no sales evidence ${notRanked === 1 ? "is" : "are"} not mixed into this ranking.`);
  notes.push("Rankings use sales evidence only — never price.");

  const rel = isDemo
    ? providerReliability("demo")
    : kind === "REAL"
      ? (mean(ranked.map((e) => providerReliability((e.real as RealEvidence).source))) ?? 0)
      : kind === "OBSERVED"
        ? providerReliability("observed")
        : providerReliability("estimated");
  const latest = ranked.map((e) => listingLatestMs(e.l)).filter((t): t is number => t !== null);
  const freshnessHours = latest.length ? Math.max(0, (nowMs - Math.max(...latest)) / HOUR_MS) : null;
  const observedPoints = kind === "OBSERVED" ? median(ranked.map((e) => (e.observed as CounterHistory).points)) : null;
  let confidence = computeConfidence({
    supportingPoints: ranked.length,
    pointsForFullSupport: 8,
    freshnessHours,
    providerReliability: rel,
    ...(observedPoints !== null ? { observations: observedPoints } : {}),
  });
  if (kind === "ESTIMATED") confidence = { ...confidence, reasons: [...confidence.reasons, "Estimated from eBay's lifetime counter ÷ listing age"] };
  if (isDemo) confidence = { ...confidence, reasons: ["Demo data — not real sales", ...confidence.reasons] };

  const real = kind === "REAL";
  return {
    mode: tier.mode,
    evidence: kind,
    labels: {
      best: real ? PERFORMANCE_LABELS.realBest : PERFORMANCE_LABELS.observedBest,
      weakest: real ? PERFORMANCE_LABELS.realWeakest : PERFORMANCE_LABELS.observedWeakest,
      emerging: PERFORMANCE_LABELS.emerging,
      declining: PERFORMANCE_LABELS.declining,
    },
    best,
    weakest,
    emerging: emerging.slice(0, MAX_PERFORMANCE_ENTRIES),
    declining: declining.slice(0, MAX_PERFORMANCE_ENTRIES).map((d) => d.entry),
    message: null,
    notes,
    rankedCount: ranked.length,
    notRankedCount: notRanked,
    listingsConsidered: listings.length,
    confidence,
    isDemo,
  };
}
