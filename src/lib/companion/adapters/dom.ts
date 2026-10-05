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
  const m = s.replace(/ /g, " ").match(/(\d{1,3}(?:[.,\s]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)/);
  if (!m) return null;
  let n = m[1].replace(/\s/g, "");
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

/** Days from `now` to the latest date mentioned ("Tuesday, 8 October", "8 - 10 Oct", "tomorrow", "3-5 days"). */
export function deliveryDays(s: string | null, now: Date): { min: number | null; max: number | null } {
  if (!s) return { min: null, max: null };
  const t = s.toLowerCase();
  if (/\btomorrow\b|next day/.test(t)) return { min: 1, max: 1 };
  if (/\btoday\b/.test(t)) return { min: 0, max: 0 };
  const range = t.match(/(\d+)\s*(?:-|–|to)\s*(\d+)\s*(?:working |business )?days?/);
  if (range) return { min: Number(range[1]), max: Number(range[2]) };
  const dates: number[] = [];
  const re = /(\d{1,2})(?:st|nd|rd|th)?\s*(?:-|–)?\s*(?:(\d{1,2})(?:st|nd|rd|th)?\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const month = MONTHS.findIndex((x) => x.startsWith(m![3]));
    for (const dStr of [m[1], m[2]].filter(Boolean) as string[]) {
      let d = new Date(Date.UTC(now.getUTCFullYear(), month, Number(dStr)));
      if (d.getTime() < now.getTime() - 86_400_000 * 2) d = new Date(Date.UTC(now.getUTCFullYear() + 1, month, Number(dStr)));
      dates.push(Math.max(0, Math.ceil((d.getTime() - now.getTime()) / 86_400_000)));
    }
  }
  if (dates.length) return { min: Math.min(...dates), max: Math.max(...dates) };
  const one = t.match(/(\d+)\s*(?:working |business )?days?/);
  if (one) return { min: Number(one[1]), max: Number(one[1]) };
  return { min: null, max: null };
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
