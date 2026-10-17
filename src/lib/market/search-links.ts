import { extractColours, extractMeasurements, extractPack } from "@/lib/domain/attributes";
import { buildQueryPlan } from "@/lib/domain/query-builder";
import { FLUFF, STOPWORDS, isValidGtin, normalizeBrand, normalizeText } from "@/lib/domain/text";

/** Public search links opened by the user; this module never fetches marketplace pages. */
export interface MarketQueryProduct {
  title: string;
  brand?: string | null;
  model?: string | null;
  mpn?: string | null;
  gtin?: string | null;
  ean?: string | null;
  upc?: string | null;
  size?: string | null;
  color?: string | null;
  aspects?: Record<string, string>;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PACK_WORDS = new Set(["pack", "packs", "set", "pcs", "pieces", "piece", "multipack", "bundle"]);

/**
 * Keep the product type and its distinguishing attributes, even when a model is known.
 * Marketing/compatibility copy is not useful search identity. Pack quantities are kept
 * separately, so "4 way" sockets never become a four-pack and a real multipack is not lost.
 */
export function marketQuery(p: MarketQueryProduct): string {
  const brand = normalizeBrand(p.brand) ? p.brand!.trim() : "";
  const plan = buildQueryPlan(p);
  const model = plan.model ?? "";
  const gtin = [p.gtin, p.ean, p.upc].find((v) => isValidGtin(v))?.replace(/\D/g, "") ?? "";
  const pack = extractPack(p.title, p.aspects);
  const titlePack = extractPack(p.title);
  // Do not search for the appliances a cable is compatible with, or Amazon's gift copy.
  let title = p.title.split(/\b(?:compatible with|suitable for|ideal for|perfect for|designed for|great for)\b/i)[0];
  for (const identity of [brand, model, gtin, titlePack.text]) {
    if (identity) title = title.replace(new RegExp(`(?<![a-z0-9])${escapeRe(identity)}(?![a-z0-9])`, "gi"), " ");
  }
  const measurements = extractMeasurements(`${p.size ?? ""} ${title}`).slice(0, 2).map((m) => m.display.replace(/\s+/g, ""));
  const colours = extractColours(title, p.color).slice(0, 1);
  let cleanTitle = normalizeText(title);
  for (const colour of colours) cleanTitle = cleanTitle.replace(new RegExp(`\\b${escapeRe(colour)}\\b`, "g"), " ");
  if (/\bextension lead\b/.test(cleanTitle)) cleanTitle = cleanTitle.replace(/\bcable\b/g, " ");
  let words = cleanTitle
    .replace(/\b(\d+)\s*-\s*(way|gang|port)\b/g, "$1 $2")
    .replace(/\b\d+(?:\.\d+)?\s*(?:mm|cm|metres?|meters?|inch(?:es)?|in|ft|feet|m|ml|litres?|liters?|l|kg|g|w|watts?|mah|gb|tb|v|volts?)\b/g, " ")
    .replace(/\bsocket\s+(?=extension\s+lead\b)/g, "")
    .split(/[\s,;:()|"']+/)
    .filter((w) => w && !STOPWORDS.has(w) && !FLUFF.has(w) && !PACK_WORDS.has(w) && !colours.includes(w) && !/^\W+$/.test(w));
  // Keep words following a numeric feature (e.g. 3 compartments), but cap prose length.
  words = [...new Set(words)].slice(0, 7);
  const suffix = [...new Set([...measurements, ...colours, ...(pack.explicit && pack.quantity > 1 ? [`${pack.quantity} pack`] : []), model, gtin].filter(Boolean))];
  const prefix = [brand, ...words].filter(Boolean);
  while ([...prefix, ...suffix].join(" ").length > 120 && prefix.length > (brand ? 2 : 1)) prefix.pop();
  return [...prefix, ...suffix].join(" ").replace(/\s+/g, " ").trim();
}

export function ebaySearchLinks(query: string): { sold: string; active: string } {
  const q = encodeURIComponent(query).replace(/%20/g, "+");
  return {
    // sold + completed, most recently ended first, the largest page eBay offers
    sold: `https://www.ebay.co.uk/sch/i.html?_nkw=${q}&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240`,
    active: `https://www.ebay.co.uk/sch/i.html?_nkw=${q}&_ipg=240`,
  };
}

/** eBay usernames are public handles: letters, digits, dot, underscore, hyphen, asterisk (wildcard). */
const EBAY_USERNAME = /^[A-Za-z0-9._*-]+$/;

/**
 * Keep only what could be a real eBay username. A blank, over-long or malformed value returns
 * null so callers never build a link (or read a capture) for an identity we didn't recognise.
 */
export function normaliseSellerUsername(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim();
  if (!s || s.length > 64 || !EBAY_USERNAME.test(s)) return null;
  return s;
}

/**
 * Public eBay pages for one seller. eBay exposes a seller's listings through the `_ssn` search
 * filter, so these are ordinary search-result pages: no private data, nothing that needs the
 * official API (eBay may ask the user to sign in before it shows sold results). The user opens
 * them; the Companion captures them, and they are kept apart from every product's market.
 */
export function ebaySellerSearchLinks(seller: string, keyword?: string | null): { profile: string; active: string; sold: string } | null {
  const user = normaliseSellerUsername(seller);
  if (!user) return null;
  const kw = (keyword ?? "").trim();
  const nkw = kw ? `&_nkw=${encodeURIComponent(kw).replace(/%20/g, "+")}` : "";
  const base = `https://www.ebay.co.uk/sch/i.html?_ssn=${encodeURIComponent(user)}${nkw}`;
  return {
    profile: `https://www.ebay.co.uk/usr/${encodeURIComponent(user)}`,
    active: `${base}&_ipg=240`,
    sold: `${base}&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240`,
  };
}
