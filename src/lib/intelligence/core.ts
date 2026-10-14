import type { DataSource, SourceProduct } from "@/lib/domain/types";

/**
 * Shared building blocks for the Commerce Intelligence layer.
 *
 * Everything in `src/lib/intelligence/*` is pure (no I/O) and provider-independent:
 * it works on Arbitra's own domain types, stored analyses and the observations
 * Arbitra has actually recorded. Rules every module follows:
 *  - Never fabricate marketplace numbers. Missing evidence → `null` + "insufficient data", never 0.
 *  - Every score explains itself (`reasons`) and carries a `Confidence`.
 *  - Demo data stays labelled as demo; it is never presented as real.
 */

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

export const DAY_MS = 86_400_000;
export const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
export const clamp01 = (n: number) => clamp(n, 0, 1);
export const round1 = (n: number) => Math.round(n * 10) / 10;
export const round2 = (n: number) => Math.round(n * 100) / 100;
export const pctText = (n: number) => `${Math.round(n * 100)}%`;
/** log-scaled 0–1, reaching 1 at `reference`. */
export const logScale = (value: number, reference: number) => clamp01(Math.log1p(Math.max(0, value)) / Math.log1p(Math.max(1, reference)));

export function daysBetween(from: Date | string, to: Date | string): number {
  return (new Date(to).getTime() - new Date(from).getTime()) / DAY_MS;
}

export function mean(values: number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Coefficient of variation (population sd ÷ mean), 0–∞. Null for < 2 values or a zero mean. */
export function coefficientOfVariation(values: number[]): number | null {
  if (values.length < 2) return null;
  const m = mean(values)!;
  if (m <= 0) return null;
  const sd = Math.sqrt(values.reduce((s, v) => s + (v - m) ** 2, 0) / values.length);
  return sd / m;
}

/** Herfindahl–Hirschman index of shares (0–1; 1 = everything in one bucket). */
export function hhi(counts: number[]): number | null {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  return counts.reduce((s, c) => s + (c / total) ** 2, 0);
}

// ---------------------------------------------------------------------------
// Confidence (section 15 of the brief)
// ---------------------------------------------------------------------------

export type ConfidenceLevel = "VERY_HIGH" | "HIGH" | "MEDIUM" | "LOW" | "INSUFFICIENT_DATA";

export const CONFIDENCE_ORDER: ConfidenceLevel[] = ["INSUFFICIENT_DATA", "LOW", "MEDIUM", "HIGH", "VERY_HIGH"];

export const CONFIDENCE_LABELS: Record<ConfidenceLevel, string> = {
  VERY_HIGH: "VERY HIGH",
  HIGH: "HIGH",
  MEDIUM: "MEDIUM",
  LOW: "LOW",
  INSUFFICIENT_DATA: "INSUFFICIENT DATA",
};

export interface Confidence {
  level: ConfidenceLevel;
  /** 0–100 */
  score: number;
  /** Plain-English reasons the confidence is what it is. */
  reasons: string[];
}

export interface ConfidenceInput {
  /** Age of the newest supporting data in hours (null = unknown). */
  freshnessHours: number | null;
  /** Independent data points supporting the conclusion (listings, reviews, observations…). */
  supportingPoints: number;
  /** Points needed for full support (default 5). */
  pointsForFullSupport?: number;
  /** Fewer points than this → INSUFFICIENT_DATA (default 1). */
  minimumPoints?: number;
  /** Product-match quality 0–100 (omit when matching doesn't apply). */
  matchQuality?: number | null;
  /** Repeated observations over time (omit when history doesn't apply). */
  observations?: number | null;
  /** Observations needed for full credit (default 4). */
  observationsForFull?: number;
  /** 0–1 reliability of the provider(s) behind the data — see `providerReliability`. */
  providerReliability: number;
  /** Signals pointing in opposite directions (each one lowers confidence). */
  conflictingSignals?: number;
}

export function confidenceLevelForScore(score: number): ConfidenceLevel {
  if (score >= 85) return "VERY_HIGH";
  if (score >= 70) return "HIGH";
  if (score >= 50) return "MEDIUM";
  if (score >= 30) return "LOW";
  return "INSUFFICIENT_DATA";
}

/** How much a data source can be trusted for marketplace intelligence (0–1). */
export function providerReliability(source: DataSource | null | undefined): number {
  switch (source) {
    case "ebay_api":
    case "ebay_insights":
    case "amazon_api":
      return 1;
    case "keepa":
    case "csv_import":
    case "seller_hub":
      return 0.9;
    case "ebay_product_research":
      return 0.85; // eBay's own research data, transcribed by the user
    case "supplier_observation":
      return 0.8;
    case "browser_observed":
      return 0.75; // visible page data the user captured — not an API
    case "google_trends":
      return 0.6; // search interest only — never sales
    case "user":
      return 0.85;
    case "observed":
      return 0.8;
    case "cached":
      return 0.7;
    case "estimated":
      return 0.45;
    case "demo":
      return 0.3; // demo is internally consistent but never real — capped at LOW/MEDIUM in practice
    default:
      return 0;
  }
}

/**
 * Combine freshness, amount of supporting data, match quality, history depth, provider
 * reliability and conflicting signals into one confidence level.
 */
export function computeConfidence(i: ConfidenceInput): Confidence {
  const reasons: string[] = [];
  const minPts = i.minimumPoints ?? 1;
  if (i.supportingPoints < minPts || i.providerReliability <= 0) {
    reasons.push(i.supportingPoints < minPts ? "Not enough supporting data" : "No reliable data source");
    return { level: "INSUFFICIENT_DATA", score: 0, reasons };
  }

  const parts: Array<{ w: number; v: number }> = [];

  // amount of supporting data
  const full = Math.max(1, i.pointsForFullSupport ?? 5);
  const support = clamp01(i.supportingPoints / full);
  parts.push({ w: 0.3, v: support });
  reasons.push(support >= 1 ? `${i.supportingPoints} supporting data points` : `Only ${i.supportingPoints} supporting data point${i.supportingPoints === 1 ? "" : "s"}`);

  // freshness
  let fresh = 0.5;
  if (i.freshnessHours === null) {
    reasons.push("Data age unknown");
  } else if (i.freshnessHours <= 24) {
    fresh = 1;
    reasons.push("Data is less than a day old");
  } else if (i.freshnessHours <= 72) {
    fresh = 0.75;
    reasons.push(`Data is ${Math.round(i.freshnessHours / 24)} days old`);
  } else if (i.freshnessHours <= 24 * 14) {
    fresh = 0.45;
    reasons.push(`Data is ${Math.round(i.freshnessHours / 24)} days old — refresh recommended`);
  } else {
    fresh = 0.15;
    reasons.push(`Data is over two weeks old (${Math.round(i.freshnessHours / 24)} days)`);
  }
  parts.push({ w: 0.2, v: fresh });

  // provider reliability
  parts.push({ w: 0.25, v: clamp01(i.providerReliability) });
  if (i.providerReliability < 0.5) reasons.push("Based on estimated or demo data");

  if (i.matchQuality !== undefined && i.matchQuality !== null) {
    const m = clamp01(i.matchQuality / 100);
    parts.push({ w: 0.15, v: m });
    reasons.push(m >= 0.9 ? "Exact or near-exact product match" : m >= 0.75 ? "High-confidence product match" : `Product match only ${Math.round(i.matchQuality)}%`);
  }

  if (i.observations !== undefined && i.observations !== null) {
    const o = clamp01(i.observations / Math.max(1, i.observationsForFull ?? 4));
    parts.push({ w: 0.1, v: o });
    reasons.push(i.observations >= (i.observationsForFull ?? 4) ? `${i.observations} observations over time` : `${i.observations} observation${i.observations === 1 ? "" : "s"} recorded so far`);
  }

  const total = parts.reduce((s, p) => s + p.w, 0);
  let score = (100 * parts.reduce((s, p) => s + p.w * p.v, 0)) / total;
  const conflicts = Math.max(0, i.conflictingSignals ?? 0);
  if (conflicts > 0) {
    score -= Math.min(30, conflicts * 10);
    reasons.push(`${conflicts} conflicting signal${conflicts === 1 ? "" : "s"}`);
  }
  // Estimated/demo data can never produce top confidence.
  if (i.providerReliability < 0.5) score = Math.min(score, 55);
  score = Math.round(clamp(score, 0, 100));
  return { level: confidenceLevelForScore(score), score, reasons };
}

/** Highest confidence score for evidence that is query-level, an estimate or a user assumption (MEDIUM). */
export const SCOPE_CAP_MEDIUM = 69;
/** Highest confidence score for estimates / weak evidence (LOW). */
export const SCOPE_CAP_LOW = 49;

/** Cap a confidence at `cap` (keeps INSUFFICIENT_DATA as is) and say why. */
export function capConfidence(c: Confidence, cap: number, reason: string): Confidence {
  if (c.level === "INSUFFICIENT_DATA" || c.score <= cap) return c;
  return { level: confidenceLevelForScore(cap), score: cap, reasons: [...c.reasons, reason] };
}

export function insufficient(reason: string): Confidence {
  return { level: "INSUFFICIENT_DATA", score: 0, reasons: [reason] };
}

/** The weakest of several confidence levels. */
export function weakestLevel(...levels: ConfidenceLevel[]): ConfidenceLevel {
  return levels.reduce((a, b) => (CONFIDENCE_ORDER.indexOf(a) <= CONFIDENCE_ORDER.indexOf(b) ? a : b), "VERY_HIGH" as ConfidenceLevel);
}

export function atLeast(level: ConfidenceLevel, min: ConfidenceLevel): boolean {
  return CONFIDENCE_ORDER.indexOf(level) >= CONFIDENCE_ORDER.indexOf(min);
}

// ---------------------------------------------------------------------------
// Explanations
// ---------------------------------------------------------------------------

export type Impact = "positive" | "negative" | "neutral";

export interface Reason {
  /** Short label, e.g. "Estimated margin". */
  label: string;
  /** The evidence, e.g. "28.4% at the competitor median price". */
  detail: string;
  impact: Impact;
  /** Relative weight in the score (0–1), when it contributed numerically. */
  weight?: number;
  source?: DataSource;
}

export type ScoreDirection = "higher-better" | "lower-better";

/** A 0–100 score that explains itself. `score: null` = not enough evidence to score. */
export interface ExplainedScore {
  key: string;
  label: string;
  score: number | null;
  direction: ScoreDirection;
  /** One-sentence plain-English summary of why. */
  summary: string;
  reasons: Reason[];
  confidence: Confidence;
}

export const HISTORICAL_SALES_UNAVAILABLE = "HISTORICAL SALES DATA UNAVAILABLE";

// ---------------------------------------------------------------------------
// Product facts and listing drafts (shared by Listing Studio, Creative Studio,
// Behavioural Commerce, Reviews and Seasonal relevance)
// ---------------------------------------------------------------------------

/** What we actually know about a product. Nothing here may be invented. */
export interface ProductFacts {
  title: string;
  brand: string | null;
  model: string | null;
  mpn: string | null;
  gtin: string | null;
  category: string | null;
  colour: string | null;
  size: string | null;
  material: string | null;
  /** Specification name → value, exactly as supplied. */
  specs: Record<string, string>;
  /** Feature bullet points, exactly as supplied. */
  features: string[];
  source: DataSource;
}

const spec = (specs: Record<string, string>, ...keys: string[]) => {
  for (const k of keys) {
    const hit = Object.keys(specs).find((s) => s.toLowerCase() === k.toLowerCase());
    if (hit && specs[hit]?.trim()) return specs[hit].trim();
  }
  return null;
};

export function factsFromSourceProduct(p: SourceProduct): ProductFacts {
  return {
    title: p.title,
    brand: p.brand,
    model: p.model,
    mpn: p.mpn,
    gtin: p.gtin,
    category: p.category,
    colour: spec(p.specs, "Colour", "Color"),
    size: spec(p.specs, "Size"),
    material: spec(p.specs, "Material"),
    specs: { ...p.specs },
    features: [...p.features],
    source: p.source,
  };
}

/**
 * A marketplace listing as the seller would publish it (the user's own draft or
 * live listing). Unknown fields are `null` — never guessed.
 */
export interface ListingDraft {
  title: string;
  description: string | null;
  bullets: string[];
  itemSpecifics: Record<string, string>;
  imageCount: number | null;
  price: number | null;
  /** Postage charged to the buyer; 0 = free postage; null = unknown. */
  postagePrice: number | null;
  dispatchDays: number | null;
  trackedPostage: boolean | null;
  returnsAccepted: boolean | null;
  returnWindowDays: number | null;
  freeReturns: boolean | null;
  /** ISO country code of where the item ships from, e.g. "GB". */
  itemLocationCountry: string | null;
  condition: string | null;
  variationCount: number | null;
  sellerFeedbackScore: number | null;
  sellerFeedbackPct: number | null;
  currency: string;
}

export function emptyDraft(currency = "GBP"): ListingDraft {
  return {
    title: "",
    description: null,
    bullets: [],
    itemSpecifics: {},
    imageCount: null,
    price: null,
    postagePrice: null,
    dispatchDays: null,
    trackedPostage: null,
    returnsAccepted: null,
    returnWindowDays: null,
    freeReturns: null,
    itemLocationCountry: null,
    condition: null,
    variationCount: null,
    sellerFeedbackScore: null,
    sellerFeedbackPct: null,
    currency,
  };
}

/**
 * Market context for a product, derived from Arbitra's analysis. Competitor titles
 * are used ONLY to measure how often individual terms appear — never to copy text.
 */
export interface MarketContext {
  currency: string;
  competitorTitles: string[];
  /** Item-specific names each competitor filled in (one array per listing). */
  competitorAspectKeys: string[][];
  medianPrice: number | null;
  lowestPrice: number | null;
  breakEvenPrice: number | null;
  /** Price that meets the user's minimum profit AND minimum margin. */
  minViablePrice: number | null;
  /** 0–100, share of competitors offering free postage (null = unknown). */
  freeShippingPct: number | null;
  competitorCount: number;
  isDemo: boolean;
}

/** Text helpers shared across modules. */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9.\-+/"' ]+/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-z0-9]+|[^a-z0-9"]+$/g, ""))
    .filter(Boolean);
}

export const STOPWORDS = new Set([
  "a", "an", "and", "the", "for", "with", "of", "to", "in", "on", "by", "or", "at", "from", "is", "it", "this", "that",
  "new", "uk", "x", "&", "-", "+", "/", "your", "you", "our", "all", "be", "are", "as", "can", "will",
]);
