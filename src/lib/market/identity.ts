import { matchProducts, type MatchResult, type MatchSubject } from "@/lib/domain/matcher";
import { normalizeGtin } from "@/lib/domain/text";
import { MATCH_CLASS_LABELS, type MatchClass } from "./types";

/**
 * ProductIdentity — is this eBay listing the SAME product as the Amazon / supplier item?
 *
 * Built on Arbitra's matching engine (GTIN, model/MPN, brand, title tokens, measurements,
 * colour, pack size, material, accessory and condition caps) and mapped to five classes:
 *
 *   EXACT MATCH    an identifier (ASIN, GTIN/EAN/UPC or model number) agrees and nothing conflicts
 *   STRONG MATCH   the same item by brand, product type and attributes, without an identifier
 *   POSSIBLE MATCH probably the same kind of item — never counted as this product's sales
 *   WEAK MATCH     similar, or a variant / pack / size conflict
 *   NOT A MATCH    a different product, an accessory or a part
 *
 * Only EXACT and STRONG count towards this product's demand, price and competition.
 */

export interface IdentitySubject extends MatchSubject {
  asin?: string | null;
  ean?: string | null;
  upc?: string | null;
  manufacturer?: string | null;
  category?: string | null;
}

export interface IdentityMatch {
  matchClass: MatchClass;
  /** 0–100 internal match score. */
  score: number;
  /** e.g. "STRONG MATCH — 91%". */
  label: string;
  matched: string[];
  differences: string[];
  isAccessory: boolean;
  variationConflict: boolean;
}

const asinOf = (v: string | null | undefined) => (v && /^[A-Z0-9]{10}$/i.test(v.trim()) ? v.trim().toUpperCase() : null);

function withBarcodes(s: IdentitySubject): MatchSubject {
  const gtins = [s.gtin, s.ean, s.upc, ...(s.gtins ?? [])].map((g) => normalizeGtin(g)).filter((g): g is string => Boolean(g));
  return { ...s, brand: s.brand ?? s.manufacturer ?? null, gtins: [...new Set(gtins)] };
}

export function classFromResult(r: Pick<MatchResult, "score" | "band" | "isAccessory" | "variationConflict">): MatchClass {
  if (r.isAccessory) return "NONE";
  const base: MatchClass = r.band === "exact" ? "EXACT" : r.band === "high" ? "STRONG" : r.band === "likely" ? "POSSIBLE" : r.band === "similar" ? "WEAK" : "NONE";
  // a pack, size, colour or model conflict is never "the same product", whatever the score
  if (r.variationConflict && (base === "EXACT" || base === "STRONG" || base === "POSSIBLE")) return "WEAK";
  return base;
}

export function identifyMatch(source: IdentitySubject, candidate: IdentitySubject): IdentityMatch {
  const a = asinOf(source.asin);
  const b = asinOf(candidate.asin);
  const r = matchProducts(withBarcodes(source), withBarcodes(candidate));
  if (a && b && a === b && !r.isAccessory && !r.variationConflict) {
    const matched = [`Same ASIN (${a})`, ...r.matched.filter((m) => !/ASIN/i.test(m))];
    return { matchClass: "EXACT", score: 100, label: `${MATCH_CLASS_LABELS.EXACT} — 100%`, matched, differences: r.differences, isAccessory: false, variationConflict: false };
  }
  const matchClass = classFromResult(r);
  const score = Math.round(r.score);
  return { matchClass, score, label: `${MATCH_CLASS_LABELS[matchClass]} — ${score}%`, matched: r.matched, differences: r.differences, isAccessory: r.isAccessory, variationConflict: r.variationConflict };
}

/** A search-result row only shows a title (and sometimes condition): build its subject. */
export function rowSubject(row: { title: string; condition?: string | null; brand?: string | null; gtin?: string | null; mpn?: string | null; model?: string | null }): IdentitySubject {
  return { title: row.title, condition: row.condition ?? null, brand: row.brand ?? null, gtin: row.gtin ?? null, mpn: row.mpn ?? null, model: row.model ?? null };
}
