import { parseNumber, parsePercent } from "./text";
import { parsePriceRange, parseTrend } from "./normalize";

/**
 * Lenient extractor for a Product Research summary the user copies from eBay Seller Hub
 * (e.g. "Avg sold price £12.34 · Sold price range £5.00 - £30.00 · Sell-through 67% …").
 * Only labels that are actually present are filled — nothing is guessed.
 */

export interface ResearchTextValues {
  avgSoldPrice: string | null;
  soldPriceRange: string | null;
  sellThrough: string | null;
  totalSold: string | null;
  sellerCount: string | null;
  avgShipping: string | null;
  freeShipping: string | null;
  trend: string | null;
}

const LABELS: Array<[keyof ResearchTextValues, RegExp]> = [
  ["avgSoldPrice", /(?:avg\.?|average)\s*sold\s*price/i],
  ["soldPriceRange", /sold\s*price\s*range/i],
  ["sellThrough", /sell[\s-]*through(?:\s*rate)?/i],
  ["totalSold", /total\s*(?:items\s*)?sold/i],
  ["sellerCount", /total\s*sellers|seller\s*count|^sellers\b/i],
  ["avgShipping", /(?:avg\.?|average)\s*(?:shipping|postage)/i],
  ["freeShipping", /free\s*(?:shipping|postage)/i],
  ["trend", /(?:sales\s*)?trend/i],
];

/** Pull "label value" pairs from free text (label and value on one line, or value on the next line). */
export function extractResearchText(text: string): ResearchTextValues {
  const out: ResearchTextValues = { avgSoldPrice: null, soldPriceRange: null, sellThrough: null, totalSold: null, sellerCount: null, avgShipping: null, freeShipping: null, trend: null };
  const lines = text.split(/\r?\n|·|\|/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    for (const [key, re] of LABELS) {
      if (out[key] !== null) continue;
      const m = lines[i].match(re);
      if (!m) continue;
      let rest = lines[i].slice((m.index ?? 0) + m[0].length).replace(/^[\s:=-]+/, "").trim();
      if (!rest && lines[i + 1] && !LABELS.some(([, r]) => r.test(lines[i + 1]))) rest = lines[i + 1];
      if (!rest) continue;
      const ok =
        key === "trend"
          ? parseTrend(rest) !== null || /[+-]?\d+(\.\d+)?\s*%/.test(rest)
          : key === "soldPriceRange"
            ? parsePriceRange(rest).min !== null
            : key === "sellThrough" || key === "freeShipping"
              ? parsePercent(rest.split(/\s/)[0]) !== null
              : parseNumber(rest.split(/\s(?=[A-Za-z])/)[0]) !== null;
      if (ok) out[key] = rest.split(/\s{2,}/)[0];
    }
  }
  return out;
}

export function hasResearchValues(v: ResearchTextValues): boolean {
  return Object.values(v).some((x) => x !== null);
}
