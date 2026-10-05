import { CONFIDENCE_LABELS, CONFIDENCE_ORDER, DAY_MS, atLeast, type ConfidenceLevel } from "./core";
import type { Signal, SignalType } from "./observations";
import { SEASONAL_EVENT_IDS, ukSeasonalCalendar } from "./seasonal";
import { SIGNAL_LABELS, formatSignalDate, severityRank } from "./signals";

/**
 * Market Pulse (section 6) — a deterministic summary of the user's OWN researched products.
 *
 * Pure: it only groups products Arbitra has analysed, using their stored scores and the
 * signals detected from stored observations. It makes no market-wide claims: "emerging"
 * means new to the user's research, not new to the market. Missing values never pass a
 * filter that is set on them (they are hidden, never treated as 0).
 */

export type PulseSection = "EMERGING" | "HIGH_OPPORTUNITY" | "MOMENTUM" | "COMPETITION_COOLING" | "MARGIN_EXPANSION" | "WATCH" | "THREAT";

export const PULSE_SECTIONS: PulseSection[] = ["EMERGING", "HIGH_OPPORTUNITY", "MOMENTUM", "COMPETITION_COOLING", "MARGIN_EXPANSION", "WATCH", "THREAT"];

export interface PulseItem {
  productId: string;
  title: string;
  imageUrl: string | null;
  category: string | null;
  marketplace: string;
  isDemo: boolean;
  observedAt: string;
  firstObservedAt: string;
  observations: number;
  supplierPrice: number | null;
  marginPct: number | null;
  uniqueSellers: number | null;
  opportunity: number | null;
  confidenceLevel: ConfidenceLevel;
  /** SELL / INVESTIGATE / AVOID / HIGH_RISK / INSUFFICIENT_DATA */
  classification: string | null;
  momentum: number | null;
  /** Recent signals for this product. */
  signals: Signal[];
  seasonalEventIds: string[];
  watched: boolean;
  historicalSalesUnavailable: boolean;
  /** Provenance badges behind this item (e.g. EBAY_PRODUCT_RESEARCH, DEMO_DATA) — never hidden. */
  evidenceBadges?: string[];
  /** eBay Product Research sell-through (user supplied), when imported. */
  sellThroughPct?: number | null;
}

export interface PulseFilters {
  category?: string;
  minSupplierCost?: number;
  maxSupplierCost?: number;
  marketplace?: string;
  minMargin?: number;
  /** Max unique sellers. */
  maxCompetition?: number;
  minConfidence?: ConfidenceLevel;
  minOpportunity?: number;
  /** Seasonal event id. */
  season?: string;
  /** Freshness: newest observation at most this many days old. */
  maxAgeDays?: number;
}

export interface PulseEntry {
  item: PulseItem;
  reason: string;
}

export interface MarketPulse {
  sections: Record<PulseSection, PulseEntry[]>;
  /** Entries per section before the cap was applied. */
  sectionTotals: Record<PulseSection, number>;
  /** Researched products supplied. */
  total: number;
  /** Products left after filters. */
  shown: number;
  /** Number of filters that are set. */
  activeFilterCount: number;
  /** Filter options, from ALL items (so options don't disappear while filtering). */
  categories: string[];
  marketplaces: string[];
  seasons: string[];
  generatedAt: string;
}

/** Section rules (also quoted in the UI). */
export const PULSE_RULES = {
  emergingDays: 14,
  emergingMinOpportunity: 55,
  highOpportunityMin: 70,
  highOpportunityMinConfidence: "MEDIUM" as ConfidenceLevel,
  momentumMin: 60,
  momentumMinObservations: 2,
  recentSignalDays: 30,
  sectionCap: 12,
} as const;

export const PULSE_SECTION_META: Record<PulseSection, { title: string; description: string; empty: string }> = {
  EMERGING: {
    title: "Emerging in your research",
    description: `First researched in the last ${PULSE_RULES.emergingDays} days with a positive signal or an opportunity score of ${PULSE_RULES.emergingMinOpportunity}+. “Emerging” means new to your research — not a claim about the market.`,
    empty: `Products you first analyse appear here for ${PULSE_RULES.emergingDays} days once they show a positive signal or an opportunity score of ${PULSE_RULES.emergingMinOpportunity} or more.`,
  },
  HIGH_OPPORTUNITY: {
    title: "High opportunity",
    description: `Opportunity ${PULSE_RULES.highOpportunityMin}+ with at least ${CONFIDENCE_LABELS[PULSE_RULES.highOpportunityMinConfidence]} confidence, excluding AVOID and HIGH RISK classifications.`,
    empty: `A product appears here when it scores ${PULSE_RULES.highOpportunityMin}+ opportunity with at least ${CONFIDENCE_LABELS[PULSE_RULES.highOpportunityMinConfidence]} confidence.`,
  },
  MOMENTUM: {
    title: "Momentum",
    description: `Momentum score ${PULSE_RULES.momentumMin}+, built from at least ${PULSE_RULES.momentumMinObservations} observations of the same product.`,
    empty: `Momentum needs at least ${PULSE_RULES.momentumMinObservations} observations of a product — re-analyse products over time to build history.`,
  },
  COMPETITION_COOLING: {
    title: "Competition cooling",
    description: `A COMPETITION DROP signal in the last ${PULSE_RULES.recentSignalDays} days: fewer sellers than the previous observation.`,
    empty: `A product appears here when a re-analysis records fewer sellers than before (within ${PULSE_RULES.recentSignalDays} days).`,
  },
  MARGIN_EXPANSION: {
    title: "Margin expansion",
    description: `A MARGIN EXPANSION or SUPPLIER PRICE DROP signal in the last ${PULSE_RULES.recentSignalDays} days.`,
    empty: `A product appears here when a re-analysis records a wider margin or a cheaper supplier price (within ${PULSE_RULES.recentSignalDays} days).`,
  },
  WATCH: {
    title: "Watch",
    description: "Products you watch, products classified INVESTIGATE, and products whose seasonal research window has just opened.",
    empty: "Watch a product, or analyse one classified INVESTIGATE, and it will appear here.",
  },
  THREAT: {
    title: "Threats",
    description: `Adverse signals in the last ${PULSE_RULES.recentSignalDays} days (competition spike, margin compression, price anomaly, match confidence drop, seasonal window closing) or an AVOID / HIGH RISK classification.`,
    empty: `No adverse signals in the last ${PULSE_RULES.recentSignalDays} days and no AVOID or HIGH RISK products — nothing needs attention.`,
  },
};

const POSITIVE_TYPES: SignalType[] = ["COMPETITION_DROP", "SUPPLIER_PRICE_DROP", "MARGIN_EXPANSION", "SELL_THROUGH_RISE", "SEARCH_INTEREST_RISE", "BACK_IN_STOCK"];
const MARGIN_TYPES: SignalType[] = ["MARGIN_EXPANSION", "SUPPLIER_PRICE_DROP"];
const THREAT_TYPES: SignalType[] = ["COMPETITION_SPIKE", "MARGIN_COMPRESSION", "PRICE_ANOMALY", "MATCH_CONFIDENCE_DROP", "SEASONAL_WINDOW_CLOSING", "SELL_THROUGH_DROP", "SEARCH_INTEREST_DROP", "STOCK_OUT"];
const BAD_CLASSIFICATIONS = new Set(["AVOID", "HIGH_RISK"]);

export const CLASSIFICATION_LABELS: Record<string, string> = {
  SELL: "SELL",
  INVESTIGATE: "INVESTIGATE",
  AVOID: "AVOID",
  HIGH_RISK: "HIGH RISK",
  INSUFFICIENT_DATA: "INSUFFICIENT DATA",
};

export function classificationLabel(code: string | null | undefined): string {
  if (!code) return "INSUFFICIENT DATA";
  return CLASSIFICATION_LABELS[code] ?? code.replace(/_/g, " ");
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function timeOf(isoValue: string | null | undefined): number | null {
  if (typeof isoValue !== "string") return null;
  const t = Date.parse(isoValue);
  return Number.isFinite(t) ? t : null;
}

const validNow = (now: Date): number | null => (now instanceof Date && Number.isFinite(now.getTime()) ? now.getTime() : null);

/** Whole days since `isoValue` (negative = in the future), or null. */
function ageDays(isoValue: string, nowT: number | null): number | null {
  const t = timeOf(isoValue);
  return t === null || nowT === null ? null : (nowT - t) / DAY_MS;
}

function agoText(days: number): string {
  const d = Math.max(0, Math.floor(days));
  return d === 0 ? "today" : `${d} day${d === 1 ? "" : "s"} ago`;
}

const norm = (s: string) => s.trim().toLowerCase();

/** Signals for this item detected within the recent window (a day of clock skew allowed). */
function recentSignals(item: PulseItem, nowT: number | null): Signal[] {
  if (!Array.isArray(item.signals)) return [];
  return item.signals.filter((s) => {
    if (!s || (s.productId && s.productId !== item.productId)) return false;
    const age = ageDays(s.detectedAt, nowT);
    return age !== null && age >= -1 && age <= PULSE_RULES.recentSignalDays;
  });
}

const newestFirst = (a: Signal, b: Signal) => (timeOf(b.detectedAt) ?? 0) - (timeOf(a.detectedAt) ?? 0);

function summariseSignals(signals: Signal[], max = 2): string {
  const sorted = [...signals].sort((a, b) => severityRank(a.severity) - severityRank(b.severity) || newestFirst(a, b));
  const shown = sorted.slice(0, max).map((s) => `${s.title} (${formatSignalDate(s.detectedAt)})`);
  const more = sorted.length - shown.length;
  return `${shown.join("; ")}${more > 0 ? `; and ${more} more` : ""}`;
}

type Cmp = (a: PulseEntry, b: PulseEntry) => number;
/** Nulls last for a "higher first" numeric comparison. */
const desc = (get: (i: PulseItem) => number | null): Cmp => (a, b) => {
  const x = get(a.item);
  const y = get(b.item);
  if (x === null && y === null) return 0;
  if (x === null) return 1;
  if (y === null) return -1;
  return y - x;
};
const chain = (...cmps: Cmp[]): Cmp => (a, b) => {
  for (const c of cmps) {
    const r = c(a, b);
    if (r) return r;
  }
  return a.item.title.localeCompare(b.item.title) || a.item.productId.localeCompare(b.item.productId);
};
const confidenceRank = (i: PulseItem) => CONFIDENCE_ORDER.indexOf(i.confidenceLevel);

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

type Params = Record<string, string | string[] | undefined>;

function strParam(v: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(v) ? v[0] : v;
  if (typeof raw !== "string") return undefined;
  const t = raw.trim();
  if (!t || t.length > 200) return undefined;
  if (["all", "any"].includes(t.toLowerCase())) return undefined;
  return t;
}

function numParam(v: string | string[] | undefined, min: number, max: number, minExclusive = false): number | undefined {
  const s = strParam(v);
  if (s === undefined) return undefined;
  const cleaned = s.replace(/^[£$€]/, "").replace(/%$/, "").replace(/,/g, "").trim();
  if (!/^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(cleaned)) return undefined;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n > max || (minExclusive ? n <= min : n < min)) return undefined;
  return n;
}

function confidenceParam(v: string | string[] | undefined): ConfidenceLevel | undefined {
  const s = strParam(v);
  if (s === undefined) return undefined;
  const up = s.toUpperCase().replace(/[\s-]+/g, "_");
  return (CONFIDENCE_ORDER as string[]).includes(up) ? (up as ConfidenceLevel) : undefined;
}

/** Parse URL search params into filters. Tolerant: invalid or empty values are ignored. */
export function parsePulseFilters(sp: Params): PulseFilters {
  const p: Params = sp && typeof sp === "object" ? sp : {};
  const f: PulseFilters = {};
  const category = strParam(p.category);
  if (category) f.category = category;
  const marketplace = strParam(p.marketplace);
  if (marketplace) f.marketplace = marketplace;
  const minCost = numParam(p.minSupplierCost, 0, 1e7);
  const maxCost = numParam(p.maxSupplierCost, 0, 1e7);
  if (minCost !== undefined && maxCost !== undefined && minCost > maxCost) {
    // swapped by mistake — keep the user's intent
    f.minSupplierCost = maxCost;
    f.maxSupplierCost = minCost;
  } else {
    if (minCost !== undefined) f.minSupplierCost = minCost;
    if (maxCost !== undefined) f.maxSupplierCost = maxCost;
  }
  const minMargin = numParam(p.minMargin, -1000, 1000);
  if (minMargin !== undefined) f.minMargin = minMargin;
  const maxCompetition = numParam(p.maxCompetition, 0, 1e6);
  if (maxCompetition !== undefined) f.maxCompetition = maxCompetition;
  const minConfidence = confidenceParam(p.minConfidence);
  if (minConfidence) f.minConfidence = minConfidence;
  const minOpportunity = numParam(p.minOpportunity, 0, 100);
  if (minOpportunity !== undefined) f.minOpportunity = minOpportunity;
  const season = strParam(p.season)?.toLowerCase();
  if (season && SEASONAL_EVENT_IDS.includes(season)) f.season = season;
  const maxAgeDays = numParam(p.maxAgeDays, 0, 3650, true);
  if (maxAgeDays !== undefined) f.maxAgeDays = maxAgeDays;
  return f;
}

/** Number of filters that are set. */
export function activeFilterCount(f: PulseFilters): number {
  return Object.values(f ?? {}).filter((v) => v !== undefined && v !== null && v !== "").length;
}

/** Filters as URL search params (for links). */
export function pulseFiltersToSearchParams(f: PulseFilters): URLSearchParams {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(f ?? {})) if (v !== undefined && v !== null && v !== "") out.set(k, String(v));
  return out;
}

/**
 * Apply filters. An item with a null value FAILS a filter on that value only when the
 * filter is set (missing data is hidden, never treated as 0).
 */
export function filterPulseItems(items: PulseItem[], f: PulseFilters, now: Date): PulseItem[] {
  if (!Array.isArray(items)) return [];
  const filters = f ?? {};
  const nowT = validNow(now);
  return items.filter((item) => {
    if (!item) return false;
    if (filters.category !== undefined && (item.category === null || norm(item.category) !== norm(filters.category))) return false;
    if (filters.marketplace !== undefined && (typeof item.marketplace !== "string" || norm(item.marketplace) !== norm(filters.marketplace))) return false;
    const cost = finite(item.supplierPrice);
    if (filters.minSupplierCost !== undefined && (cost === null || cost < filters.minSupplierCost)) return false;
    if (filters.maxSupplierCost !== undefined && (cost === null || cost > filters.maxSupplierCost)) return false;
    const margin = finite(item.marginPct);
    if (filters.minMargin !== undefined && (margin === null || margin < filters.minMargin)) return false;
    const sellers = finite(item.uniqueSellers);
    if (filters.maxCompetition !== undefined && (sellers === null || sellers > filters.maxCompetition)) return false;
    if (filters.minConfidence !== undefined && !atLeast(item.confidenceLevel ?? "INSUFFICIENT_DATA", filters.minConfidence)) return false;
    const opp = finite(item.opportunity);
    if (filters.minOpportunity !== undefined && (opp === null || opp < filters.minOpportunity)) return false;
    if (filters.season !== undefined && !(Array.isArray(item.seasonalEventIds) && item.seasonalEventIds.includes(filters.season))) return false;
    if (filters.maxAgeDays !== undefined) {
      const age = ageDays(item.observedAt, nowT);
      if (age === null || age > filters.maxAgeDays) return false;
    }
    return true;
  });
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

function emptySections<T>(make: () => T): Record<PulseSection, T> {
  return Object.fromEntries(PULSE_SECTIONS.map((s) => [s, make()])) as Record<PulseSection, T>;
}

interface Evaluated {
  item: PulseItem;
  recent: Signal[];
}

function emergingReason(e: Evaluated, nowT: number | null): string | null {
  const age = ageDays(e.item.firstObservedAt, nowT);
  if (age === null || age < -1 || age > PULSE_RULES.emergingDays) return null;
  const positives = e.recent.filter((s) => POSITIVE_TYPES.includes(s.type) || s.severity === "positive");
  const opp = finite(e.item.opportunity);
  const strongOpp = opp !== null && opp >= PULSE_RULES.emergingMinOpportunity;
  if (!positives.length && !strongOpp) return null;
  const parts = [`New to your research — first observed ${agoText(age)} (${formatSignalDate(e.item.firstObservedAt)})`];
  if (positives.length) parts.push([...new Set(positives.map((s) => `${SIGNAL_LABELS[s.type]} signal`))].join(", "));
  if (opp !== null) parts.push(`opportunity ${Math.round(opp)}/100`);
  return parts.join("; ");
}

function highOpportunityReason(e: Evaluated): string | null {
  const opp = finite(e.item.opportunity);
  if (opp === null || opp < PULSE_RULES.highOpportunityMin) return null;
  if (!atLeast(e.item.confidenceLevel ?? "INSUFFICIENT_DATA", PULSE_RULES.highOpportunityMinConfidence)) return null;
  if (e.item.classification && BAD_CLASSIFICATIONS.has(e.item.classification)) return null;
  const cls = e.item.classification ? `; classified ${classificationLabel(e.item.classification)}` : "";
  return `Opportunity ${Math.round(opp)}/100 with ${CONFIDENCE_LABELS[e.item.confidenceLevel]} confidence${cls}`;
}

function momentumReason(e: Evaluated): string | null {
  const m = finite(e.item.momentum);
  const obs = finite(e.item.observations) ?? 0;
  if (m === null || m < PULSE_RULES.momentumMin || obs < PULSE_RULES.momentumMinObservations) return null;
  return `Momentum ${Math.round(m)}/100 across ${obs} observations`;
}

function signalReason(e: Evaluated, types: SignalType[]): string | null {
  const hits = e.recent.filter((s) => types.includes(s.type));
  return hits.length ? summariseSignals(hits) : null;
}

function watchReason(e: Evaluated): string | null {
  const parts: string[] = [];
  if (e.item.watched) parts.push("On your watch list");
  if (e.item.classification === "INVESTIGATE") parts.push("Classified INVESTIGATE — worth a closer look");
  const opening = e.recent.filter((s) => s.type === "SEASONAL_WINDOW_OPENING");
  if (opening.length) parts.push(summariseSignals(opening));
  return parts.length ? parts.join("; ") : null;
}

function threatReason(e: Evaluated): string | null {
  const parts: string[] = [];
  const hits = e.recent.filter((s) => THREAT_TYPES.includes(s.type));
  if (hits.length) parts.push(summariseSignals(hits));
  if (e.item.classification && BAD_CLASSIFICATIONS.has(e.item.classification)) parts.push(`Classified ${classificationLabel(e.item.classification)}`);
  return parts.length ? parts.join("; ") : null;
}

const latestOf = (signals: Signal[], types: SignalType[]) => signals.filter((s) => types.includes(s.type)).reduce<number | null>((m, s) => Math.max(m ?? -Infinity, timeOf(s.detectedAt) ?? -Infinity), null);
const worstOf = (signals: Signal[], types: SignalType[]) => signals.filter((s) => types.includes(s.type)).reduce((m, s) => Math.min(m, severityRank(s.severity)), 9);
const strongestDrop = (signals: Signal[]) =>
  signals.filter((s) => s.type === "COMPETITION_DROP").reduce<number | null>((m, s) => {
    const pct = finite(s.changePct);
    return pct === null ? m : Math.max(m ?? -Infinity, Math.abs(pct));
  }, null);

/**
 * Build the Market Pulse. Items are filtered first; an item may appear in several
 * sections, each entry explaining why. Sections are sorted and capped at 12.
 */
export function buildMarketPulse(items: PulseItem[], f: PulseFilters, now: Date): MarketPulse {
  const all = Array.isArray(items) ? items.filter(Boolean) : [];
  const filters = f ?? {};
  const nowT = validNow(now);
  const filtered = filterPulseItems(all, filters, now);
  const evaluated: Evaluated[] = filtered.map((item) => ({ item, recent: recentSignals(item, nowT) }));
  const recentById = new Map(evaluated.map((e) => [e.item.productId, e.recent]));
  const rec = (entry: PulseEntry) => recentById.get(entry.item.productId) ?? [];

  const rules: Record<PulseSection, { reason: (e: Evaluated) => string | null; sort: Cmp }> = {
    EMERGING: {
      reason: (e) => emergingReason(e, nowT),
      sort: chain(desc((i) => timeOf(i.firstObservedAt)), desc((i) => finite(i.opportunity))),
    },
    HIGH_OPPORTUNITY: {
      reason: highOpportunityReason,
      sort: chain(desc((i) => finite(i.opportunity)), desc(confidenceRank), desc((i) => finite(i.marginPct))),
    },
    MOMENTUM: {
      reason: momentumReason,
      sort: chain(desc((i) => finite(i.momentum)), desc((i) => finite(i.opportunity))),
    },
    COMPETITION_COOLING: {
      reason: (e) => signalReason(e, ["COMPETITION_DROP"]),
      sort: chain(desc((i) => strongestDrop(recentById.get(i.productId) ?? [])), desc((i) => latestOf(recentById.get(i.productId) ?? [], ["COMPETITION_DROP"])), desc((i) => finite(i.opportunity))),
    },
    MARGIN_EXPANSION: {
      reason: (e) => signalReason(e, MARGIN_TYPES),
      sort: chain(desc((i) => latestOf(recentById.get(i.productId) ?? [], MARGIN_TYPES)), desc((i) => finite(i.marginPct))),
    },
    WATCH: {
      reason: watchReason,
      sort: chain(
        desc((i) => (i.watched ? 1 : 0)),
        desc((i) => ((recentById.get(i.productId) ?? []).some((s) => s.type === "SEASONAL_WINDOW_OPENING") ? 1 : 0)),
        desc((i) => finite(i.opportunity)),
      ),
    },
    THREAT: {
      reason: threatReason,
      sort: (a, b) =>
        worstOf(rec(a), THREAT_TYPES) - worstOf(rec(b), THREAT_TYPES) ||
        rec(b).filter((s) => THREAT_TYPES.includes(s.type)).length - rec(a).filter((s) => THREAT_TYPES.includes(s.type)).length ||
        chain(desc((i) => latestOf(recentById.get(i.productId) ?? [], THREAT_TYPES)), desc((i) => (i.classification && BAD_CLASSIFICATIONS.has(i.classification) ? 1 : 0)))(a, b),
    },
  };

  const sections = emptySections<PulseEntry[]>(() => []);
  const sectionTotals = emptySections<number>(() => 0);
  for (const section of PULSE_SECTIONS) {
    const entries: PulseEntry[] = [];
    for (const e of evaluated) {
      const reason = rules[section].reason(e);
      if (reason) entries.push({ item: e.item, reason });
    }
    entries.sort(rules[section].sort);
    sectionTotals[section] = entries.length;
    sections[section] = entries.slice(0, PULSE_RULES.sectionCap);
  }

  const uniqSorted = (values: Array<string | null | undefined>) => [...new Set(values.filter((v): v is string => typeof v === "string" && v.trim() !== "").map((v) => v.trim()))].sort((a, b) => a.localeCompare(b));

  return {
    sections,
    sectionTotals,
    total: all.length,
    shown: filtered.length,
    activeFilterCount: activeFilterCount(filters),
    categories: uniqSorted(all.map((i) => i.category)),
    marketplaces: uniqSorted(all.map((i) => i.marketplace)),
    seasons: uniqSorted(all.flatMap((i) => (Array.isArray(i.seasonalEventIds) ? i.seasonalEventIds : []))),
    generatedAt: nowT === null ? "" : new Date(nowT).toISOString(),
  };
}

let seasonNames: Map<string, string> | null = null;

/** Seasonal event ids → { id, name } options for the filter form (unknown ids are dropped). */
export function seasonOptions(ids: string[]): Array<{ id: string; name: string }> {
  if (!seasonNames) seasonNames = new Map(ukSeasonalCalendar(2026).map((e) => [e.eventId, e.name]));
  const names = seasonNames;
  return [...new Set(Array.isArray(ids) ? ids : [])].filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id) ?? id }));
}
