import type { FieldOrigin, StockState } from "../contract";

/**
 * Small DOM helpers for page adapters. Adapters only READ the specific elements they need
 * (never form fields, never the whole page) and work on any `Document` (real page or test DOM).
 */

export type Doc = Pick<Document, "querySelector" | "querySelectorAll" | "title">;

export const clean = (s: string | null | undefined, max = 500): string | null => {
  if (!s) return null;
  const t = s.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};

/** Text of the first matching element (form controls are never read). */
export function textOf(doc: Doc | Element, selectors: string[], max = 500): string | null {
  for (const sel of selectors) {
    const el = doc.querySelector(sel);
    if (!el || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) continue;
    const t = clean(el.textContent, max);
    if (t) return t;
  }
  return null;
}

export function attrOf(doc: Doc | Element, selectors: string[], attr: string, max = 2000): string | null {
  for (const sel of selectors) {
    const v = doc.querySelector(sel)?.getAttribute(attr);
    const t = clean(v, max);
    if (t) return t;
  }
  return null;
}

export function metaContent(doc: Doc, names: string[]): string | null {
  for (const n of names) {
    const v = doc.querySelector(`meta[property="${n}"], meta[name="${n}"], meta[itemprop="${n}"]`)?.getAttribute("content");
    const t = clean(v, 1000);
    if (t) return t;
  }
  return null;
}

const SYMBOLS: Array<[RegExp, string]> = [
  [/£|\bGBP\b/i, "GBP"],
  [/€|\bEUR\b/i, "EUR"],
  [/\bUS\$|\bUSD\b/i, "USD"],
  [/\bCA\$|\bC\$|\bCAD\b/i, "CAD"],
  [/\bA\$|\bAU\$|\bAUD\b/i, "AUD"],
  [/\$/, "USD"],
];

export function currencyFromText(s: string | null): string | null {
  if (!s) return null;
  for (const [re, c] of SYMBOLS) if (re.test(s)) return c;
  return null;
}

export function currencyFromDomain(host: string): string | null {
  if (/\.co\.uk$|\.uk$/.test(host)) return "GBP";
  if (/\.(de|fr|it|es|nl|ie|be|at)$/.test(host)) return "EUR";
  if (/\.ca$/.test(host)) return "CAD";
  if (/\.com\.au$/.test(host)) return "AUD";
  if (/\.com$/.test(host)) return "USD";
  return null;
}

/** "£1,234.56", "12,99 €", "US $19.99" → number (first amount only). */
export function parseAmount(s: string | null): number | null {
  if (!s) return null;
  const m = s.replace(/ /g, " ").match(/(-?\d[\d.,]*(?: \d{3})*(?:[.,]\d+)?)/);
  if (!m) return null;
  let n = m[1].replace(/\s/g, "");
  // Validate the whole numeric token: never truncate £1234 to £123 or £1.2.3 to £1.20.
  if (!/^(?:\d+(?:[.,]\d{1,2})?|\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?)$/.test(n)) return null;
  if (/,\d{1,2}$/.test(n) && !/\.\d{1,2}$/.test(n)) n = n.replace(/\./g, "").replace(",", ".");
  else n = n.replace(/,/g, "");
  const v = Number(n);
  return Number.isFinite(v) && v >= 0 && v <= 100_000 ? Math.round(v * 100) / 100 : null;
}

/** "4.5 out of 5 stars" / "4,5 von 5" → 4.5 */
export function parseStars(s: string | null): number | null {
  if (!s) return null;
  const m = s.match(/(\d(?:[.,]\d)?)\s*(?:out of|von|sur|su|de|\/)\s*5/i) ?? s.match(/^(\d(?:[.,]\d)?)$/);
  if (!m) return null;
  const v = Number(m[1].replace(",", "."));
  return v >= 0 && v <= 5 ? v : null;
}

/** "12,345 ratings" / "1.234 Sternebewertungen" / "(87)" → integer */
export function parseCount(s: string | null): number | null {
  if (!s) return null;
  const m = s.match(/(\d{1,3}(?:[.,\s]\d{3})+|\d+)/);
  if (!m) return null;
  const v = Number(m[1].replace(/[.,\s]/g, ""));
  return Number.isFinite(v) ? v : null;
}

export function stockFromText(s: string | null): StockState | null {
  if (!s) return null;
  const t = s.toLowerCase();
  if (/currently unavailable|out of stock|sold out|no longer available|not available|unavailable/.test(t)) return "out_of_stock";
  if (/only \d+ left|low stock|few left|limited stock|order soon/.test(t)) return "low_stock";
  if (/in stock|available to ship|usually dispatched|available/.test(t)) return "in_stock";
  return null;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** A delivery estimate further away than this is not a believable retail delivery date — treat it as unknown. */
export const MAX_PLAUSIBLE_DELIVERY_DAYS = 60;

/**
 * Days from `now` to the latest date mentioned ("Tuesday, 8 October", "8 - 10 Oct", "tomorrow", "3-5 days").
 *
 * A date already in the past is only rolled into next year across the year boundary (a January date
 * read in December). Otherwise it is stale text — e.g. a page saved earlier — and the result is
 * unknown rather than "360 days".
 */
export function deliveryDays(s: string | null, now: Date): { min: number | null; max: number | null } {
  if (!s) return { min: null, max: null };
  const t = s.toLowerCase();
  if (/\btomorrow\b|next day/.test(t)) return { min: 1, max: 1 };
  if (/\btoday\b/.test(t)) return { min: 0, max: 0 };
  const range = t.match(/(\d+)\s*(?:-|–|to)\s*(\d+)\s*(?:working |business )?days?/);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    return b >= a && b <= MAX_PLAUSIBLE_DELIVERY_DAYS ? { min: a, max: b } : { min: null, max: null };
  }
  const dates: number[] = [];
  const re = /(\d{1,2})(?:st|nd|rd|th)?\s*(?:-|–)?\s*(?:(\d{1,2})(?:st|nd|rd|th)?\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const month = MONTHS.findIndex((x) => x.startsWith(m![3]));
    for (const dStr of [m[1], m[2]].filter(Boolean) as string[]) {
      const day = Number(dStr);
      if (day < 1 || day > 31) continue;
      let d = new Date(Date.UTC(now.getUTCFullYear(), month, day));
      if (d.getTime() < now.getTime() - 86_400_000 * 2) d = new Date(Date.UTC(now.getUTCFullYear() + 1, month, day));
      const days = Math.max(0, Math.ceil((d.getTime() - now.getTime()) / 86_400_000));
      // a stale date (already passed this year) would otherwise read as ~a year away
      if (days > MAX_PLAUSIBLE_DELIVERY_DAYS) return { min: null, max: null };
      dates.push(days);
    }
  }
  if (dates.length) return { min: Math.min(...dates), max: Math.max(...dates) };
  const one = t.match(/(\d+)\s*(?:working |business )?days?/);
  if (one && Number(one[1]) <= MAX_PLAUSIBLE_DELIVERY_DAYS) return { min: Number(one[1]), max: Number(one[1]) };
  return { min: null, max: null };
}

const STAR_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };

export interface StarDistributionResult {
  /** Percent of ratings per star level, only when the visible histogram is internally consistent. */
  distribution: Record<number, number> | null;
  /** Why a histogram that WAS visible was rejected (null when accepted or absent). */
  rejected: string | null;
}

/**
 * Validate a star histogram read from a page. Rows can be parsed wrongly when a site changes its
 * markup (every level showing the same %, levels repeated with different values, totals far from
 * 100%). An unreliable histogram is dropped — Arbitra shows "unavailable" rather than wrong numbers.
 */
export function validateStarDistribution(rows: Array<{ star: number; pct: number }>): StarDistributionResult {
  if (!rows.length) return { distribution: null, rejected: null };
  const out: Record<number, number> = {};
  for (const r of rows) {
    if (!Number.isInteger(r.star) || r.star < 1 || r.star > 5 || !Number.isFinite(r.pct) || r.pct < 0 || r.pct > 100) return { distribution: null, rejected: "a row was outside 1–5 stars or 0–100%" };
    if (out[r.star] !== undefined && out[r.star] !== r.pct) return { distribution: null, rejected: `${r.star}★ was read twice with different values` };
    out[r.star] = r.pct;
  }
  const levels = Object.keys(out).map(Number);
  const values = levels.map((k) => out[k]);
  const sum = values.reduce((a, b) => a + b, 0);
  if (levels.length < 3) return { distribution: null, rejected: "fewer than three star levels were readable" };
  if (levels.length === 5 && (sum < 95 || sum > 105)) return { distribution: null, rejected: `the five levels add up to ${sum}%, not ~100%` };
  if (levels.length < 5 && sum > 101) return { distribution: null, rejected: `the readable levels add up to ${sum}%, more than 100%` };
  if (new Set(values).size === 1 && !(levels.length === 5 && sum >= 95 && sum <= 105)) return { distribution: null, rejected: `every level showed the same ${values[0]}%` };
  return { distribution: out, rejected: null };
}

/** Star level and percentage from one histogram row (text, aria-label, link target, meter). */
export function starRow(text: string, label: string, href: string, meter: string | null): { star: number; pct: number } | null {
  const both = `${label} ${text}`;
  const starM = both.match(/\b([1-5])\s*(?:-\s*)?stars?(?![a-z])/i) ?? href.match(/filterByStar=(one|two|three|four|five)_star/i);
  if (!starM) return null;
  const star = /^\d$/.test(starM[1]) ? Number(starM[1]) : STAR_WORDS[starM[1].toLowerCase()];
  // the percentage must not be the star number itself: strip "N star(s)" before looking for "NN%"
  const withoutStar = both.replace(/\b[1-5]\s*(?:-\s*)?stars?(?![a-z])/gi, " ");
  const pctM = withoutStar.match(/(\d{1,3})\s*%/) ?? label.match(/(\d{1,3})\s*percent/i) ?? (meter ? meter.match(/^(\d{1,3})(?:\.\d+)?%?$/) : null);
  if (!pctM) return null;
  return { star, pct: Number(pctM[1]) };
}

/** Records field origins as values are set; only non-empty values are recorded. */
export class OriginTracker {
  readonly origins: Record<string, FieldOrigin> = {};
  set<T>(path: string, value: T | null | undefined, origin: FieldOrigin): T | null {
    if (value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) return null;
    this.origins[path] = origin;
    return value;
  }
}

/** JSON-LD blocks on the page (malformed blocks are skipped, never thrown). */
export function jsonLd(doc: Doc): unknown[] {
  const out: unknown[] = [];
  doc.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
    try {
      const v = JSON.parse(s.textContent ?? "");
      const items = Array.isArray(v) ? v : v && typeof v === "object" && Array.isArray((v as { "@graph"?: unknown[] })["@graph"]) ? (v as { "@graph": unknown[] })["@graph"] : [v];
      out.push(...items);
    } catch {
      /* ignore malformed JSON-LD */
    }
  });
  return out;
}

export const typeIs = (o: unknown, t: string) => {
  if (!o || typeof o !== "object") return false;
  const ty = (o as { "@type"?: unknown })["@type"];
  return Array.isArray(ty) ? ty.includes(t) : ty === t;
};
