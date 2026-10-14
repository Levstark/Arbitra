import { formatMoney } from "@/lib/domain/format";
import { SOURCE_LABELS, type DataSource } from "@/lib/domain/types";
import { DAY_MS, computeConfidence, providerReliability, round1, round2, weakestLevel, type Confidence } from "./core";
import { SIGNAL_TYPES, type ProductObservation, type Signal, type SignalSeverity, type SignalType } from "./observations";
import { CLOSING_SOON_DAYS, LISTING_LEAD_DAYS, windowClosingWithin, windowOpenedBetween } from "./seasonal";

/**
 * Deterministic Signal Engine (section 17).
 *
 * Signals come ONLY from what Arbitra actually stored: two observations of the same
 * product (metric signals), a single stored observation checked against itself or its own
 * recorded history (price anomalies), or the stored observation plus the UK retail
 * calendar (seasonal signals). Nothing is estimated or back-filled:
 *  - a metric is skipped when either value is null (null is never treated as 0);
 *  - a demo observation is never compared with a real one;
 *  - every signal says what changed, from what to what, between which dates, and why it
 *    crossed a threshold, with a confidence from `computeConfidence`.
 */

// ---------------------------------------------------------------------------
// Thresholds
// ---------------------------------------------------------------------------

/** Default thresholds. Each one is quoted in the signal's `detail` when it fires. */
export const THRESHOLDS = {
  /** COMPETITION_DROP: sellers fell by at least max(1, 20% of the previous count). */
  competitionDropPct: 20,
  competitionDropMinAbs: 1,
  /** COMPETITION_SPIKE: sellers rose by at least max(2, 25% of the previous count). */
  competitionSpikePct: 25,
  competitionSpikeMinAbs: 2,
  /** …critical when they rose by at least max(4, 50%). */
  competitionSpikeCriticalPct: 50,
  competitionSpikeCriticalMinAbs: 4,
  /** SUPPLIER_PRICE_DROP / _INCREASE: supplier price moved by at least ±5%. */
  supplierPriceChangePct: 5,
  /** …an increase of 15% or more is critical. */
  supplierPriceCriticalPct: 15,
  /** MARGIN_EXPANSION / _COMPRESSION: margin moved by at least ±3 percentage points. */
  marginChangePp: 3,
  /** …a fall of 8 pp or more (or the product turning loss-making) is critical. */
  marginCriticalPp: 8,
  /** PRICE_ANOMALY: lowest competitor price below 70% of the median in one observation… */
  anomalyLowestVsMedianRatio: 0.7,
  /** …critical below 50%. */
  anomalyLowestCriticalRatio: 0.5,
  /** PRICE_ANOMALY: market median moved by 20% or more between two observations… */
  anomalyMedianMovePct: 20,
  /** …critical at 40% or more. */
  anomalyMedianCriticalPct: 40,
  /** PRICE_ANOMALY: supplier price more than 2 standard deviations from its own history… */
  anomalySupplierSd: 2,
  /** …critical beyond 3 sd. */
  anomalySupplierCriticalSd: 3,
  /** …needs at least 4 earlier supplier prices… */
  anomalySupplierMinHistory: 4,
  /** …and a deviation of at least 5% from the historical mean (ignores penny changes on a flat history). */
  anomalySupplierMinDeviationPct: 5,
  /** MATCH_CONFIDENCE_DROP: match confidence fell by 10+ points… */
  matchDropPoints: 10,
  /** …or crossed below 75. */
  matchFloor: 75,
  /** …critical when it ends below 60. */
  matchCriticalBelow: 60,
  /** Seasonal signals only for events the product matches with relevance ≥ 40. */
  seasonalMinRelevance: 40,
  /** Without a previous observation, a research window counts as "opened" if it opened in the last 7 days. */
  seasonalLookbackDays: 7,
  /** SEASONAL_WINDOW_CLOSING: the selling window ends within 14 days. */
  seasonalClosingDays: CLOSING_SOON_DAYS,
  /** SELL_THROUGH_RISE / _DROP: eBay Product Research sell-through moved by 10+ percentage points. */
  sellThroughChangePp: 10,
  /** SEARCH_INTEREST_RISE / _DROP: Google Trends interest moved by 25%+ (and at least 5 points). */
  searchInterestChangePct: 25,
  searchInterestMinPoints: 5,
} as const satisfies Record<string, number>;

// ---------------------------------------------------------------------------
// Labels and presentation helpers (pure, safe for client components)
// ---------------------------------------------------------------------------

export const SIGNAL_LABELS: Record<SignalType, string> = {
  COMPETITION_DROP: "COMPETITION DROP",
  COMPETITION_SPIKE: "COMPETITION SPIKE",
  SUPPLIER_PRICE_DROP: "SUPPLIER PRICE DROP",
  SUPPLIER_PRICE_INCREASE: "SUPPLIER PRICE INCREASE",
  MARGIN_EXPANSION: "MARGIN EXPANSION",
  MARGIN_COMPRESSION: "MARGIN COMPRESSION",
  PRICE_ANOMALY: "PRICE ANOMALY",
  MATCH_CONFIDENCE_DROP: "MATCH CONFIDENCE DROP",
  SEASONAL_WINDOW_OPENING: "SEASONAL WINDOW OPENING",
  SEASONAL_WINDOW_CLOSING: "SEASONAL WINDOW CLOSING",
  SELL_THROUGH_RISE: "SELL-THROUGH RISE",
  SELL_THROUGH_DROP: "SELL-THROUGH DROP",
  SEARCH_INTEREST_RISE: "SEARCH INTEREST RISE",
  SEARCH_INTEREST_DROP: "SEARCH INTEREST DROP",
  STOCK_OUT: "SUPPLIER OUT OF STOCK",
  BACK_IN_STOCK: "SUPPLIER BACK IN STOCK",
};

export type SignalTone = "good" | "info" | "warn" | "bad";

const TONES: Record<SignalSeverity, SignalTone> = { positive: "good", info: "info", warning: "warn", critical: "bad" };

/** Badge tone for a severity: positive → good, info → info, warning → warn, critical → bad. */
export function signalTone(severity: SignalSeverity): SignalTone {
  return TONES[severity] ?? "info";
}

export const SIGNAL_SEVERITY_LABELS: Record<SignalSeverity, string> = { positive: "Positive", info: "Info", warning: "Warning", critical: "Critical" };

/** How a signal's before/after values are measured, for display. */
export type SignalValueKind = "count" | "money" | "percent" | "points" | "none";

export const SIGNAL_VALUE_KIND: Record<SignalType, SignalValueKind> = {
  COMPETITION_DROP: "count",
  COMPETITION_SPIKE: "count",
  SUPPLIER_PRICE_DROP: "money",
  SUPPLIER_PRICE_INCREASE: "money",
  MARGIN_EXPANSION: "percent",
  MARGIN_COMPRESSION: "percent",
  PRICE_ANOMALY: "money",
  MATCH_CONFIDENCE_DROP: "points",
  SEASONAL_WINDOW_OPENING: "none",
  SEASONAL_WINDOW_CLOSING: "none",
  SELL_THROUGH_RISE: "percent",
  SELL_THROUGH_DROP: "percent",
  SEARCH_INTEREST_RISE: "points",
  SEARCH_INTEREST_DROP: "points",
  STOCK_OUT: "none",
  BACK_IN_STOCK: "none",
};

/** What the before → after pair means for each type (price anomalies compare against a reference). */
export const SIGNAL_VALUE_LABELS: Record<SignalType, string> = {
  COMPETITION_DROP: "Sellers",
  COMPETITION_SPIKE: "Sellers",
  SUPPLIER_PRICE_DROP: "Supplier price",
  SUPPLIER_PRICE_INCREASE: "Supplier price",
  MARGIN_EXPANSION: "Margin",
  MARGIN_COMPRESSION: "Margin",
  PRICE_ANOMALY: "Reference → observed",
  MATCH_CONFIDENCE_DROP: "Match confidence",
  SEASONAL_WINDOW_OPENING: "",
  SEASONAL_WINDOW_CLOSING: "",
  SELL_THROUGH_RISE: "Sell-through",
  SELL_THROUGH_DROP: "Sell-through",
  SEARCH_INTEREST_RISE: "Search interest",
  SEARCH_INTEREST_DROP: "Search interest",
  STOCK_OUT: "",
  BACK_IN_STOCK: "",
};

const SEVERITY_RANK: Record<SignalSeverity, number> = { critical: 0, warning: 1, positive: 2, info: 3 };

export function severityRank(severity: SignalSeverity): number {
  return SEVERITY_RANK[severity] ?? 4;
}

/** Newest first, then most severe, then type order; never mutates the input. */
export function sortSignals(signals: Signal[]): Signal[] {
  return [...signals].sort(
    (a, b) =>
      (timeOf(b.detectedAt) ?? -Infinity) - (timeOf(a.detectedAt) ?? -Infinity) ||
      severityRank(a.severity) - severityRank(b.severity) ||
      SIGNAL_TYPES.indexOf(a.type) - SIGNAL_TYPES.indexOf(b.type) ||
      a.key.localeCompare(b.key),
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "4 Oct 2026" (UTC) for an ISO date or timestamp; "unknown date" when it can't be parsed. */
export function formatSignalDate(isoValue: string | null | undefined): string {
  if (typeof isoValue !== "string") return "unknown date";
  const t = /^\d{4}-\d{2}-\d{2}$/.test(isoValue) ? Date.parse(`${isoValue}T00:00:00Z`) : Date.parse(isoValue);
  if (!Number.isFinite(t)) return "unknown date";
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

export interface SeasonalSignalInput {
  eventId: string;
  name: string;
  researchStart: string;
  sellingEnd: string;
  /** 0–100 keyword relevance of the product to the event (not demand). */
  relevance: number;
}

export interface SignalContext {
  now: Date;
  /** Seasonal events the product matches (e.g. from `productSeasonality`). */
  seasonal?: SeasonalSignalInput[];
  /** Earlier observations of the same product (used for supplier-price anomalies and confidence). */
  history?: ProductObservation[];
  /** Currency for money in titles/details (observations don't carry one). Default GBP. */
  currency?: string;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const EPS = 1e-6;
const HOUR_MS = 3_600_000;

function timeOf(isoValue: string | null | undefined): number | null {
  if (typeof isoValue !== "string") return null;
  const t = Date.parse(isoValue);
  return Number.isFinite(t) ? t : null;
}

const finite = (v: number | null | undefined): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** A usable price: finite and > 0 (a zero or negative price is treated as bad data, never as a value). */
const priceOf = (v: number | null | undefined): number | null => {
  const n = finite(v);
  return n !== null && n > 0 ? n : null;
};
/** A usable count: finite and ≥ 0. */
const countOf = (v: number | null | undefined): number | null => {
  const n = finite(v);
  return n !== null && n >= 0 ? n : null;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const signed = (n: number, digits = 1) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${Math.abs(n).toFixed(digits)}`;
const signedInt = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${Math.abs(n)}`;
const pctChange = (before: number, after: number) => ((after - before) / before) * 100;
const sourceName = (s: DataSource | null | undefined) => (s ? (SOURCE_LABELS[s] ?? s) : "unknown source");

function signalKey(productId: string, type: SignalType, observedAt: string, eventId?: string | null): string {
  return `${productId}:${type}:${observedAt}${eventId ? ":" + eventId : ""}`;
}

interface ConfidenceOpts {
  curr: ProductObservation;
  now: Date;
  supportingPoints: number;
  observations: number;
  reliability: number;
  matchQuality?: number | null;
  extraReasons?: string[];
}

/** Confidence from freshness, number of observations and source reliability; demo is capped at LOW. */
function signalConfidence(o: ConfidenceOpts): Confidence {
  const currT = timeOf(o.curr.observedAt);
  const nowT = o.now instanceof Date ? o.now.getTime() : Number.NaN;
  const freshnessHours = currT !== null && Number.isFinite(nowT) ? Math.max(0, (nowT - currT) / HOUR_MS) : null;
  const c = computeConfidence({
    freshnessHours,
    supportingPoints: o.supportingPoints,
    pointsForFullSupport: 2,
    observations: o.observations,
    observationsForFull: 4,
    providerReliability: o.reliability,
    matchQuality: finite(o.matchQuality ?? null),
  });
  const reasons = [...c.reasons, ...(o.extraReasons ?? [])];
  if (o.curr.isDemo) {
    return { level: weakestLevel(c.level, "LOW"), score: Math.min(c.score, 49), reasons: [...reasons, "Demo data — never real marketplace data"] };
  }
  return { ...c, reasons };
}

interface Draft {
  type: SignalType;
  severity: SignalSeverity;
  title: string;
  detail: string;
  before: number | null;
  after: number | null;
  change: number | null;
  changePct: number | null;
  fromObservedAt: string | null;
  evidence: string[];
  confidence: Confidence;
  eventId?: string | null;
}

function finish(curr: ProductObservation, d: Draft): Signal {
  const sig: Signal = {
    type: d.type,
    severity: d.severity,
    productId: curr.productId,
    key: signalKey(curr.productId, d.type, curr.observedAt, d.eventId),
    detectedAt: curr.observedAt,
    fromObservedAt: d.fromObservedAt,
    toObservedAt: curr.observedAt,
    title: d.title,
    detail: d.detail,
    before: d.before === null ? null : round2(d.before),
    after: d.after === null ? null : round2(d.after),
    change: d.change === null || !Number.isFinite(d.change) ? null : round2(d.change),
    changePct: d.changePct === null || !Number.isFinite(d.changePct) ? null : round1(d.changePct),
    evidence: d.evidence,
    confidence: d.confidence,
    isDemo: curr.isDemo,
  };
  if (d.eventId) sig.eventId = d.eventId;
  return sig;
}

/** Earlier observations of the same product and kind (demo/real), strictly before `curr`. */
function priorHistory(curr: ProductObservation, history: ProductObservation[] | undefined): ProductObservation[] {
  const currT = timeOf(curr.observedAt);
  if (currT === null || !Array.isArray(history)) return [];
  return history.filter((h) => {
    const t = timeOf(h?.observedAt);
    return h && h.productId === curr.productId && h.isDemo === curr.isDemo && t !== null && t < currT;
  });
}

/** prev and curr are two valid, ordered observations of the same product and the same kind. */
function comparable(prev: ProductObservation | null, curr: ProductObservation): prev is ProductObservation {
  if (!prev) return false;
  if (prev.productId !== curr.productId || prev.isDemo !== curr.isDemo) return false;
  const a = timeOf(prev.observedAt);
  const b = timeOf(curr.observedAt);
  return a !== null && b !== null && a <= b;
}

// ---------------------------------------------------------------------------
// Metric detectors
// ---------------------------------------------------------------------------

interface PairCtx {
  prev: ProductObservation;
  curr: ProductObservation;
  now: Date;
  observations: number;
  currency: string;
  prevDate: string;
  currDate: string;
}

function competitionSignals(p: PairCtx): Signal[] {
  const { prev, curr } = p;
  let before = countOf(prev.uniqueSellers);
  let after = countOf(curr.uniqueSellers);
  let metric = "unique sellers";
  let fallback = false;
  if (before === null || after === null) {
    before = countOf(prev.competitorCount);
    after = countOf(curr.competitorCount);
    metric = "matched competitor listings";
    fallback = true;
  }
  if (before === null || after === null) {
    before = countOf(prev.researchSellerCount ?? null);
    after = countOf(curr.researchSellerCount ?? null);
    metric = "sellers in your eBay Product Research captures";
  }
  if (before === null || after === null) return [];
  const delta = after - before;
  const changePct = before > 0 ? pctChange(before, after) : null;
  const pctText = changePct === null ? "" : ` (${signed(changePct)}%)`;
  const fallbackNote = fallback ? " Unique seller counts were not available in both observations, so matched competitor listings were compared instead." : "";
  const evidence = [
    `${before} ${metric} on ${p.prevDate} (${sourceName(prev.dataSource)})`,
    `${after} ${metric} on ${p.currDate} (${sourceName(curr.dataSource)})`,
  ];
  const confidence = signalConfidence({
    curr,
    now: p.now,
    supportingPoints: 2,
    observations: p.observations,
    reliability: Math.min(providerReliability(prev.dataSource), providerReliability(curr.dataSource)),
    matchQuality: curr.matchConfidence,
  });
  const T = THRESHOLDS;
  const dropNeeded = Math.max(T.competitionDropMinAbs, (before * T.competitionDropPct) / 100);
  if (delta < 0 && -delta >= dropNeeded - EPS) {
    return [
      finish(curr, {
        type: "COMPETITION_DROP",
        severity: "positive",
        title: `Competition dropped: ${before} → ${after} ${metric}`,
        detail: `${metric[0].toUpperCase()}${metric.slice(1)} fell from ${before} on ${p.prevDate} to ${after} on ${p.currDate}, a drop of ${-delta}${pctText}. Threshold: a fall of at least max(${T.competitionDropMinAbs}, ${T.competitionDropPct}% of the previous count) = ${round2(dropNeeded)}.${fallbackNote} Fewer sellers can mean an opening — check that remaining listings still match your product.`,
        before,
        after,
        change: delta,
        changePct,
        fromObservedAt: prev.observedAt,
        evidence: [...evidence, `Threshold: fall ≥ ${round2(dropNeeded)}`],
        confidence,
      }),
    ];
  }
  const spikeNeeded = Math.max(T.competitionSpikeMinAbs, (before * T.competitionSpikePct) / 100);
  if (delta > 0 && delta >= spikeNeeded - EPS) {
    const criticalNeeded = Math.max(T.competitionSpikeCriticalMinAbs, (before * T.competitionSpikeCriticalPct) / 100);
    const critical = delta >= criticalNeeded - EPS;
    return [
      finish(curr, {
        type: "COMPETITION_SPIKE",
        severity: critical ? "critical" : "warning",
        title: `Competition spiked: ${before} → ${after} ${metric}`,
        detail: `${metric[0].toUpperCase()}${metric.slice(1)} rose from ${before} on ${p.prevDate} to ${after} on ${p.currDate}, an increase of ${delta}${pctText}. Threshold: a rise of at least max(${T.competitionSpikeMinAbs}, ${T.competitionSpikePct}% of the previous count) = ${round2(spikeNeeded)}${critical ? `; at least max(${T.competitionSpikeCriticalMinAbs}, ${T.competitionSpikeCriticalPct}%) is treated as critical` : ""}.${fallbackNote} More sellers usually means more price pressure.`,
        before,
        after,
        change: delta,
        changePct,
        fromObservedAt: prev.observedAt,
        evidence: [...evidence, `Threshold: rise ≥ ${round2(spikeNeeded)}`],
        confidence,
      }),
    ];
  }
  return [];
}

function supplierSignals(p: PairCtx): Signal[] {
  const { prev, curr } = p;
  const before = priceOf(prev.supplierPrice);
  const after = priceOf(curr.supplierPrice);
  if (before === null || after === null) return [];
  const pct = pctChange(before, after);
  const T = THRESHOLDS;
  const money = (n: number) => formatMoney(n, p.currency);
  const prevSrc = prev.supplierPriceSource ?? prev.dataSource;
  const currSrc = curr.supplierPriceSource ?? curr.dataSource;
  const evidence = [`Supplier price ${money(before)} on ${p.prevDate} (${sourceName(prevSrc)})`, `Supplier price ${money(after)} on ${p.currDate} (${sourceName(currSrc)})`];
  const confidence = signalConfidence({
    curr,
    now: p.now,
    supportingPoints: 2,
    observations: p.observations,
    reliability: Math.min(providerReliability(prevSrc), providerReliability(currSrc)),
  });
  if (pct <= -T.supplierPriceChangePct + EPS) {
    return [
      finish(curr, {
        type: "SUPPLIER_PRICE_DROP",
        severity: "positive",
        title: `Supplier price dropped ${signed(pct)}%: ${money(before)} → ${money(after)}`,
        detail: `The supplier price fell from ${money(before)} on ${p.prevDate} to ${money(after)} on ${p.currDate} (${signed(pct)}%). Threshold: a change of ${T.supplierPriceChangePct}% or more. A lower cost improves margin at the same selling price — confirm the offer is the same item and condition.`,
        before,
        after,
        change: after - before,
        changePct: pct,
        fromObservedAt: prev.observedAt,
        evidence: [...evidence, `Threshold: −${T.supplierPriceChangePct}%`],
        confidence,
      }),
    ];
  }
  if (pct >= T.supplierPriceChangePct - EPS) {
    const critical = pct >= T.supplierPriceCriticalPct - EPS;
    return [
      finish(curr, {
        type: "SUPPLIER_PRICE_INCREASE",
        severity: critical ? "critical" : "warning",
        title: `Supplier price rose ${signed(pct)}%: ${money(before)} → ${money(after)}`,
        detail: `The supplier price rose from ${money(before)} on ${p.prevDate} to ${money(after)} on ${p.currDate} (${signed(pct)}%). Threshold: a change of ${T.supplierPriceChangePct}% or more${critical ? `; ${T.supplierPriceCriticalPct}% or more is treated as critical` : ""}. Re-check your price floor before listing.`,
        before,
        after,
        change: after - before,
        changePct: pct,
        fromObservedAt: prev.observedAt,
        evidence: [...evidence, `Threshold: +${T.supplierPriceChangePct}%`],
        confidence,
      }),
    ];
  }
  return [];
}

function marginSignals(p: PairCtx): Signal[] {
  const { prev, curr } = p;
  const before = finite(prev.marginPct);
  const after = finite(curr.marginPct);
  if (before === null || after === null) return [];
  const delta = after - before;
  const T = THRESHOLDS;
  const pc = (n: number) => `${n.toFixed(1)}%`;
  const evidence = [`Estimated margin ${pc(before)} on ${p.prevDate}`, `Estimated margin ${pc(after)} on ${p.currDate}`];
  const reliability = Math.min(
    providerReliability(prev.dataSource),
    providerReliability(curr.dataSource),
    providerReliability(prev.supplierPriceSource ?? prev.dataSource),
    providerReliability(curr.supplierPriceSource ?? curr.dataSource),
  );
  const confidence = signalConfidence({ curr, now: p.now, supportingPoints: 2, observations: p.observations, reliability, matchQuality: curr.matchConfidence });
  if (delta >= T.marginChangePp - EPS) {
    return [
      finish(curr, {
        type: "MARGIN_EXPANSION",
        severity: "positive",
        title: `Margin expanded ${signed(delta)} pp: ${pc(before)} → ${pc(after)}`,
        detail: `The estimated margin rose from ${pc(before)} on ${p.prevDate} to ${pc(after)} on ${p.currDate} (${signed(delta)} percentage points). Threshold: a change of ${T.marginChangePp} percentage points or more.`,
        before,
        after,
        change: delta,
        changePct: null,
        fromObservedAt: prev.observedAt,
        evidence: [...evidence, `Threshold: +${T.marginChangePp} pp`],
        confidence,
      }),
    ];
  }
  if (delta <= -T.marginChangePp + EPS) {
    const turnedLoss = after < 0 && before >= 0;
    const critical = delta <= -T.marginCriticalPp + EPS || turnedLoss;
    return [
      finish(curr, {
        type: "MARGIN_COMPRESSION",
        severity: critical ? "critical" : "warning",
        title: `Margin compressed ${signed(delta)} pp: ${pc(before)} → ${pc(after)}`,
        detail: `The estimated margin fell from ${pc(before)} on ${p.prevDate} to ${pc(after)} on ${p.currDate} (${signed(delta)} percentage points). Threshold: a change of ${T.marginChangePp} percentage points or more${critical ? (turnedLoss ? "; the product is now loss-making at the market price, which is critical" : `; a fall of ${T.marginCriticalPp} points or more is critical`) : ""}.`,
        before,
        after,
        change: delta,
        changePct: null,
        fromObservedAt: prev.observedAt,
        evidence: [...evidence, `Threshold: −${T.marginChangePp} pp`],
        confidence,
      }),
    ];
  }
  return [];
}

function matchSignals(p: PairCtx): Signal[] {
  const { prev, curr } = p;
  const before = finite(prev.matchConfidence);
  const after = finite(curr.matchConfidence);
  if (before === null || after === null) return [];
  const fell = before - after;
  const T = THRESHOLDS;
  const bigDrop = fell > 0 && fell >= T.matchDropPoints - EPS;
  const crossed = before >= T.matchFloor && after < T.matchFloor;
  if (!bigDrop && !crossed) return [];
  const critical = after < T.matchCriticalBelow;
  const why = [bigDrop ? `fell by ${round1(fell)} points (threshold ${T.matchDropPoints})` : null, crossed ? `crossed below ${T.matchFloor}` : null].filter(Boolean).join(" and ");
  return [
    finish(curr, {
      type: "MATCH_CONFIDENCE_DROP",
      severity: critical ? "critical" : "warning",
      title: `Match confidence fell: ${round1(before)} → ${round1(after)}`,
      detail: `Product-match confidence went from ${round1(before)} on ${p.prevDate} to ${round1(after)} on ${p.currDate} — it ${why}.${critical ? ` Below ${T.matchCriticalBelow} the competitor set may not be the same product, which is critical.` : ""} Market prices and seller counts from this observation are less trustworthy; review the matched listings.`,
      before,
      after,
      change: after - before,
      changePct: before > 0 ? pctChange(before, after) : null,
      fromObservedAt: prev.observedAt,
      evidence: [`Match confidence ${round1(before)} on ${p.prevDate}`, `Match confidence ${round1(after)} on ${p.currDate}`, `Thresholds: fall ≥ ${T.matchDropPoints} points or crossing below ${T.matchFloor}`],
      confidence: signalConfidence({
        curr,
        now: p.now,
        supportingPoints: 2,
        observations: p.observations,
        reliability: Math.min(providerReliability(prev.dataSource), providerReliability(curr.dataSource)),
      }),
    }),
  ];
}

interface AnomalyCandidate {
  severity: SignalSeverity;
  title: string;
  sentence: string;
  before: number;
  after: number;
  changePct: number;
  fromObservedAt: string | null;
  evidence: string[];
  reliability: number;
  points: number;
}

function anomalySignal(prev: ProductObservation | null, curr: ProductObservation, history: ProductObservation[], now: Date, observations: number, currency: string): Signal[] {
  const T = THRESHOLDS;
  const money = (n: number) => formatMoney(n, currency);
  const currDate = formatSignalDate(curr.observedAt);
  const marketRel = providerReliability(curr.dataSource);
  const cands: AnomalyCandidate[] = [];

  // A — within the current observation: lowest competitor price far below the median.
  const lowest = priceOf(curr.marketLowestPrice);
  const median = priceOf(curr.marketMedianPrice);
  if (lowest !== null && median !== null) {
    const ratio = lowest / median;
    if (ratio < T.anomalyLowestVsMedianRatio - 1e-9) {
      const pct = (ratio - 1) * 100;
      cands.push({
        severity: ratio < T.anomalyLowestCriticalRatio - 1e-9 ? "critical" : "warning",
        title: `Price anomaly: lowest market price ${Math.round(-pct)}% below the median`,
        sentence: `On ${currDate} the lowest matched competitor price (${money(lowest)}) was ${Math.round(ratio * 100)}% of the market median (${money(median)}) — below the ${Math.round(T.anomalyLowestVsMedianRatio * 100)}% threshold${ratio < T.anomalyLowestCriticalRatio ? ` and under ${Math.round(T.anomalyLowestCriticalRatio * 100)}%, which is critical` : ""}. This can be a pricing error, a mispriced or clearance listing, a counterfeit, or a different item — check it before acting.`,
        before: median,
        after: lowest,
        changePct: pct,
        fromObservedAt: curr.observedAt,
        evidence: [`Lowest ${money(lowest)} vs median ${money(median)} on ${currDate} (${sourceName(curr.dataSource)})`, `Threshold: lowest < ${Math.round(T.anomalyLowestVsMedianRatio * 100)}% of median`],
        reliability: marketRel,
        points: 1,
      });
    }
  }

  // B — between two observations: the market median moved sharply.
  if (prev) {
    const bm = priceOf(prev.marketMedianPrice);
    const am = priceOf(curr.marketMedianPrice);
    if (bm !== null && am !== null) {
      const pct = pctChange(bm, am);
      if (Math.abs(pct) >= T.anomalyMedianMovePct - EPS) {
        const prevDate = formatSignalDate(prev.observedAt);
        cands.push({
          severity: Math.abs(pct) >= T.anomalyMedianCriticalPct - EPS ? "critical" : "warning",
          title: `Price anomaly: market median moved ${signed(pct, 0)}% between observations`,
          sentence: `The market median moved from ${money(bm)} on ${prevDate} to ${money(am)} on ${currDate} (${signed(pct)}%) — at or above the ${T.anomalyMedianMovePct}% threshold${Math.abs(pct) >= T.anomalyMedianCriticalPct ? ` and the ${T.anomalyMedianCriticalPct}% critical level` : ""}. A sudden move can mean the competitor set changed, a price war, or a data issue.`,
          before: bm,
          after: am,
          changePct: pct,
          fromObservedAt: prev.observedAt,
          evidence: [`Median ${money(bm)} on ${prevDate}`, `Median ${money(am)} on ${currDate}`, `Threshold: ±${T.anomalyMedianMovePct}%`],
          reliability: Math.min(providerReliability(prev.dataSource), marketRel),
          points: 2,
        });
      }
    }
  }

  // C — against its own recorded history: supplier price far from its usual level.
  const sp = priceOf(curr.supplierPrice);
  const pts = history.map((h) => ({ h, v: priceOf(h.supplierPrice) })).filter((x): x is { h: ProductObservation; v: number } => x.v !== null);
  if (sp !== null && pts.length >= T.anomalySupplierMinHistory) {
    const values = pts.map((x) => x.v);
    const m = values.reduce((a, b) => a + b, 0) / values.length;
    const sd = Math.sqrt(values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1));
    const devPct = ((sp - m) / m) * 100;
    const material = Math.abs(devPct) >= T.anomalySupplierMinDeviationPct - EPS;
    const z = sd > 0 ? (sp - m) / sd : null;
    const beyond = z === null ? Math.abs(sp - m) > EPS : Math.abs(z) > T.anomalySupplierSd;
    if (material && beyond) {
      const critical = z === null ? Math.abs(devPct) >= T.supplierPriceCriticalPct - EPS : Math.abs(z) > T.anomalySupplierCriticalSd;
      const zText = z === null ? "its previously constant price" : `${Math.abs(z).toFixed(1)} standard deviations from its history`;
      const first = pts.reduce((a, b) => ((timeOf(a.h.observedAt) ?? 0) <= (timeOf(b.h.observedAt) ?? 0) ? a : b));
      const currSrc = curr.supplierPriceSource ?? curr.dataSource;
      cands.push({
        severity: critical ? "critical" : "warning",
        title: z === null ? `Price anomaly: supplier price ${signed(devPct, 0)}% off a flat history` : `Price anomaly: supplier price ${Math.abs(z).toFixed(1)} sd from its history`,
        sentence: `The supplier price on ${currDate} (${money(sp)}) is ${zText}: mean ${money(m)}${z === null ? "" : `, standard deviation ${money(sd)}`} over ${plural(values.length, "earlier observation")} since ${formatSignalDate(first.h.observedAt)} (${signed(devPct)}%). Threshold: more than ${T.anomalySupplierSd} sd and at least ${T.anomalySupplierMinDeviationPct}% from the mean, with ${T.anomalySupplierMinHistory}+ history points. Check for a temporary deal, a different variant, or a pricing error.`,
        before: m,
        after: sp,
        changePct: devPct,
        fromObservedAt: first.h.observedAt,
        evidence: [`Supplier price ${money(sp)} on ${currDate} (${sourceName(currSrc)})`, `History: ${values.map((v) => money(v)).join(", ")}`, `Mean ${money(m)}, sd ${money(sd)}`],
        reliability: Math.min(providerReliability(currSrc), ...pts.map((x) => providerReliability(x.h.supplierPriceSource ?? x.h.dataSource))),
        points: values.length + 1,
      });
    }
  }

  if (!cands.length) return [];
  const primary = cands.reduce((a, b) => (Math.abs(b.changePct) > Math.abs(a.changePct) ? b : a));
  const severity = cands.some((c) => c.severity === "critical") ? "critical" : "warning";
  const extra = cands.length > 1 ? `${plural(cands.length, "anomaly check")} fired. ` : "";
  return [
    finish(curr, {
      type: "PRICE_ANOMALY",
      severity,
      title: primary.title,
      detail: `${extra}${[primary, ...cands.filter((c) => c !== primary)].map((c) => c.sentence).join(" ")} Before → after shows the reference value and the observed value.`,
      before: primary.before,
      after: primary.after,
      change: primary.after - primary.before,
      changePct: primary.changePct,
      fromObservedAt: primary.fromObservedAt,
      evidence: cands.flatMap((c) => c.evidence),
      confidence: signalConfidence({
        curr,
        now,
        supportingPoints: Math.max(...cands.map((c) => c.points)),
        observations,
        reliability: Math.min(...cands.map((c) => c.reliability)),
        matchQuality: curr.matchConfidence,
      }),
    }),
  ];
}

// ---------------------------------------------------------------------------
// Seasonal detectors
// ---------------------------------------------------------------------------

const dayNumber = (isoDate: string) => Math.round(Date.parse(`${isoDate}T00:00:00Z`) / DAY_MS);

function seasonalSignals(prev: ProductObservation | null, curr: ProductObservation, ctx: SignalContext, observations: number): Signal[] {
  const T = THRESHOLDS;
  const nowT = ctx.now instanceof Date ? ctx.now.getTime() : Number.NaN;
  const currT = timeOf(curr.observedAt);
  if (!Number.isFinite(nowT) || currT === null || !Array.isArray(ctx.seasonal)) return [];

  // one entry per event (highest relevance), relevant ones only
  const byEvent = new Map<string, SeasonalSignalInput>();
  for (const e of ctx.seasonal) {
    if (!e || typeof e.eventId !== "string" || !e.eventId) continue;
    const rel = finite(e.relevance);
    if (rel === null || rel < T.seasonalMinRelevance) continue;
    const seen = byEvent.get(e.eventId);
    if (!seen || rel > seen.relevance) byEvent.set(e.eventId, e);
  }
  if (!byEvent.size) return [];

  const prevT = prev && prev.productId === curr.productId ? timeOf(prev.observedAt) : null;
  const prevUsed = prev && prevT !== null && prevT <= currT ? prev : null;
  const from = new Date(prevUsed && prevT !== null ? prevT : nowT - T.seasonalLookbackDays * DAY_MS);
  const to = new Date(currT);
  const today = Math.floor(nowT / DAY_MS);
  const currDate = formatSignalDate(curr.observedAt);
  const calendarNote = "Calendar timing from the UK retail calendar — not a demand or sales figure.";
  const out: Signal[] = [];

  for (const e of [...byEvent.values()].sort((a, b) => a.eventId.localeCompare(b.eventId))) {
    const relText = `relevance ${Math.round(e.relevance)}/100 (keyword match, not demand)`;
    const confidence = (extra: string) =>
      signalConfidence({
        curr,
        now: ctx.now,
        supportingPoints: 1,
        observations,
        reliability: curr.isDemo ? providerReliability("demo") : providerReliability("observed"),
        matchQuality: e.relevance,
        extraReasons: [extra, `Product matches ${e.name} with ${relText}`],
      });

    if (typeof e.researchStart === "string" && windowOpenedBetween({ researchStart: e.researchStart }, from, to)) {
      const opened = formatSignalDate(e.researchStart);
      const span = prevUsed ? `between your observations on ${formatSignalDate(prevUsed.observedAt)} and ${currDate}` : `in the ${T.seasonalLookbackDays} days before your observation on ${currDate} (no earlier observation recorded)`;
      out.push(
        finish(curr, {
          type: "SEASONAL_WINDOW_OPENING",
          severity: "info",
          title: `${e.name} research window opened (${opened})`,
          detail: `The ${e.name} research window opened on ${opened}, ${span}. This product matches the event with ${relText}. Now is the time to source and prepare listings. ${calendarNote}`,
          before: null,
          after: null,
          change: null,
          changePct: null,
          fromObservedAt: prevUsed ? prevUsed.observedAt : null,
          evidence: [`${e.name} research window opens ${e.researchStart}`, `Product relevance ${Math.round(e.relevance)}/100`, prevUsed ? `Observations ${prevUsed.observedAt} → ${curr.observedAt}` : `Look-back ${T.seasonalLookbackDays} days before ${curr.observedAt}`],
          confidence: confidence("Research window date from the UK retail calendar"),
          eventId: e.eventId,
        }),
      );
    }

    if (typeof e.sellingEnd === "string" && windowClosingWithin({ sellingEnd: e.sellingEnd }, ctx.now, T.seasonalClosingDays)) {
      const left = dayNumber(e.sellingEnd) - today;
      const ends = formatSignalDate(e.sellingEnd);
      const leftText = left === 0 ? "today" : `in ${plural(left, "day")}`;
      const lateNote = left < LISTING_LEAD_DAYS ? ` That is less than a typical ~${LISTING_LEAD_DAYS}-day sourcing and listing lead time, so new listings may miss it.` : ` Allow ~${LISTING_LEAD_DAYS} days to source and list.`;
      out.push(
        finish(curr, {
          type: "SEASONAL_WINDOW_CLOSING",
          severity: "warning",
          title: `${e.name} selling window closes ${leftText} (${ends})`,
          detail: `The ${e.name} selling window ends on ${ends} — ${leftText}, within the ${T.seasonalClosingDays}-day closing threshold.${lateNote} This product matches the event with ${relText}. ${calendarNote}`,
          before: null,
          after: null,
          change: null,
          changePct: null,
          fromObservedAt: null,
          evidence: [`${e.name} selling window ends ${formatSignalDate(e.sellingEnd)}`, `${plural(left, "day")} left on ${formatSignalDate(ctx.now.toISOString())}`, `Product relevance ${Math.round(e.relevance)}/100`],
          confidence: confidence("Selling window end date from the UK retail calendar"),
          eventId: e.eventId,
        }),
      );
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Imported evidence (Product Research, Google Trends, supplier captures)
// ---------------------------------------------------------------------------

function importedEvidenceSignals(p: PairCtx): Signal[] {
  const { prev, curr } = p;
  const out: Signal[] = [];
  const T = THRESHOLDS;
  const conf = (reliability: number, note: string) => signalConfidence({ curr, now: p.now, supportingPoints: 2, observations: p.observations, reliability, extraReasons: [note] });

  const stB = finite(prev.sellThroughPct ?? null);
  const stA = finite(curr.sellThroughPct ?? null);
  if (stB !== null && stA !== null && Math.abs(stA - stB) >= T.sellThroughChangePp - EPS) {
    const up = stA > stB;
    out.push(
      finish(curr, {
        type: up ? "SELL_THROUGH_RISE" : "SELL_THROUGH_DROP",
        severity: up ? "positive" : "warning",
        title: `Sell-through ${up ? "rose" : "fell"}: ${round1(stB)}% → ${round1(stA)}%`,
        detail: `Your eBay Product Research captures show sell-through moving from ${round1(stB)}% (${p.prevDate}) to ${round1(stA)}% (${p.currDate}), ${signed(stA - stB)} pts. Threshold: ${T.sellThroughChangePp} pts. These are values you supplied from Seller Hub Product Research.`,
        before: stB,
        after: stA,
        change: stA - stB,
        changePct: null,
        fromObservedAt: prev.observedAt,
        evidence: [`Sell-through ${round1(stB)}% on ${p.prevDate} (eBay Product Research, user supplied)`, `Sell-through ${round1(stA)}% on ${p.currDate} (eBay Product Research, user supplied)`],
        confidence: conf(providerReliability("ebay_product_research"), "Based on two Product Research captures"),
      }),
    );
  }

  const siB = finite(prev.searchInterest ?? null);
  const siA = finite(curr.searchInterest ?? null);
  if (siB !== null && siA !== null && siB > 0) {
    const pct = pctChange(siB, siA);
    if (Math.abs(pct) >= T.searchInterestChangePct - EPS && Math.abs(siA - siB) >= T.searchInterestMinPoints) {
      const up = siA > siB;
      out.push(
        finish(curr, {
          type: up ? "SEARCH_INTEREST_RISE" : "SEARCH_INTEREST_DROP",
          severity: up ? "positive" : "warning",
          title: `Search interest ${up ? "rose" : "fell"} ${signed(pct, 0)}% (Google Trends)`,
          detail: `Google Trends interest moved from ${siB} to ${siA} between ${p.prevDate} and ${p.currDate}. Search interest is relative and is not sales — treat it as one signal only.`,
          before: siB,
          after: siA,
          change: siA - siB,
          changePct: pct,
          fromObservedAt: prev.observedAt,
          evidence: [`Search interest ${siB} → ${siA} (Google Trends, user supplied)`, `Threshold: ${T.searchInterestChangePct}% and ${T.searchInterestMinPoints} points`],
          confidence: conf(providerReliability("google_trends"), "Search interest, not sales"),
        }),
      );
    }
  }

  const sB = prev.stockStatus ?? null;
  const sA = curr.stockStatus ?? null;
  if (sB && sA && sB !== sA && (sA === "out_of_stock" || (sB === "out_of_stock" && (sA === "in_stock" || sA === "low_stock")))) {
    const out_ = sA === "out_of_stock";
    out.push(
      finish(curr, {
        type: out_ ? "STOCK_OUT" : "BACK_IN_STOCK",
        severity: out_ ? "critical" : "positive",
        title: out_ ? "Supplier now out of stock" : "Supplier back in stock",
        detail: out_ ? `Your supplier capture on ${p.currDate} shows the item out of stock (it was ${sB.replace(/_/g, " ")} on ${p.prevDate}). Pause or check listings before you sell what you can't buy.` : `Your supplier capture on ${p.currDate} shows the item ${sA.replace(/_/g, " ")} again (out of stock on ${p.prevDate}).`,
        before: null,
        after: null,
        change: null,
        changePct: null,
        fromObservedAt: prev.observedAt,
        evidence: [`Stock ${sB} on ${p.prevDate}`, `Stock ${sA} on ${p.currDate} (supplier observation)`],
        confidence: conf(providerReliability("supplier_observation"), "From your supplier captures"),
      }),
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Signals for the newest observation of a product.
 *  - Metric signals (competition, supplier price, margin, match confidence, median move)
 *    need `prev`: the previous stored observation of the SAME product and the SAME kind
 *    (a demo observation is never compared with a real one → no metric signals at all).
 *  - PRICE_ANOMALY also checks the current observation on its own (lowest vs median) and
 *    against `ctx.history` (supplier price vs its own recorded history, ≥ 4 points).
 *  - Seasonal signals use `ctx.seasonal` and the calendar.
 * Returned in SIGNAL_TYPES order; keys are stable for the same observation.
 */
export function detectSignals(prev: ProductObservation | null, curr: ProductObservation, ctx: SignalContext): Signal[] {
  if (!curr || typeof curr.productId !== "string") return [];
  const currency = ctx.currency ?? "GBP";
  const history = priorHistory(curr, ctx.history);
  const pair = comparable(prev, curr) ? prev : null;
  const observations = Math.max(pair ? 2 : 1, history.length + 1);
  const metricsAllowed = !prev || (prev.isDemo === curr.isDemo && prev.productId === curr.productId);

  const out: Signal[] = [];
  if (metricsAllowed) {
    if (pair) {
      const p: PairCtx = { prev: pair, curr, now: ctx.now, observations, currency, prevDate: formatSignalDate(pair.observedAt), currDate: formatSignalDate(curr.observedAt) };
      out.push(...competitionSignals(p), ...supplierSignals(p), ...marginSignals(p), ...matchSignals(p), ...importedEvidenceSignals(p));
    }
    out.push(...anomalySignal(pair, curr, history, ctx.now, observations, currency));
  }
  out.push(...seasonalSignals(prev, curr, ctx, observations));
  return out.sort((a, b) => SIGNAL_TYPES.indexOf(a.type) - SIGNAL_TYPES.indexOf(b.type) || a.key.localeCompare(b.key));
}

/**
 * Signals across a product's stored history (pass observations of ONE product, oldest →
 * newest; they are re-sorted defensively). Each observation is compared with the nearest
 * earlier observation of the same kind (demo with demo, real with real); the first one is
 * checked on its own (within-observation price anomaly only). Seasonal signals are
 * evaluated for the latest observation only. Duplicate keys are dropped.
 */
export function detectSignalsAcrossHistory(observations: ProductObservation[], ctx: SignalContext): Signal[] {
  if (!Array.isArray(observations) || !observations.length) return [];
  const sorted = observations
    .map((o, i) => ({ o, i, t: o ? timeOf(o.observedAt) : null }))
    .filter((x): x is { o: ProductObservation; i: number; t: number } => x.t !== null && typeof x.o.productId === "string")
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .map((x) => x.o);
  const out: Signal[] = [];
  const seen = new Set<string>();
  sorted.forEach((curr, idx) => {
    const earlier = sorted.slice(0, idx).filter((o) => o.productId === curr.productId && o.isDemo === curr.isDemo);
    const prev = earlier.length ? earlier[earlier.length - 1] : null;
    const isLatest = idx === sorted.length - 1;
    for (const s of detectSignals(prev, curr, { now: ctx.now, currency: ctx.currency, history: earlier, seasonal: isLatest ? ctx.seasonal : undefined })) {
      if (seen.has(s.key)) continue;
      seen.add(s.key);
      out.push(s);
    }
  });
  return out;
}

/** Plain-English one-liner for the change in a signal (e.g. "8 → 5 (−3)"), or null when it has no values. */
export function describeSignalChange(s: Pick<Signal, "type" | "before" | "after" | "change"> & { changePct?: number | null }, currency = "GBP"): string | null {
  const kind = SIGNAL_VALUE_KIND[s.type];
  const before = finite(s.before);
  const after = finite(s.after);
  if (kind === "none" || before === null || after === null) return null;
  const change = finite(s.change);
  switch (kind) {
    case "count":
      return `${before} → ${after}${change === null ? "" : ` (${signedInt(Math.round(change))})`}`;
    case "money": {
      const pct = finite(s.changePct ?? null);
      return `${formatMoney(before, currency)} → ${formatMoney(after, currency)}${pct === null ? "" : ` (${signed(pct)}%)`}`;
    }
    case "percent":
      return `${before.toFixed(1)}% → ${after.toFixed(1)}%${change === null ? "" : ` (${signed(change)} pp)`}`;
    case "points":
      return `${round1(before)} → ${round1(after)}${change === null ? "" : ` (${signed(change)} pts)`}`;
    default:
      return null;
  }
}
