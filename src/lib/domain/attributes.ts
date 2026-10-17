import { normalizeCode, normalizeText, tokenize } from "./text";

/**
 * Attribute extraction from free-text titles and item specifics.
 * These attributes drive variation separation in the matcher: a 1-pack is not a
 * 3-pack, 30cm is not 40cm, black is not white.
 */

// ---------------------------------------------------------------------------
// Pack quantity
// ---------------------------------------------------------------------------

export interface PackInfo {
  quantity: number;
  explicit: boolean; // false = nothing found, assumed single item
  text: string | null;
}

const WORD_NUMBERS: Record<string, number> = {
  single: 1, one: 1, two: 2, twin: 2, double: 2, pair: 2, three: 3, triple: 3, four: 4, five: 5, six: 6,
  eight: 8, ten: 10, twelve: 12, dozen: 12,
};

const PACK_PATTERNS: Array<{ re: RegExp; group: number }> = [
  { re: /\b(?:pack|set|box|bundle|lot|case) of (\d{1,4})\b/, group: 1 },
  { re: /\b(\d{1,4}) ?-?(?:pack|pk|packs|piece|pieces|pcs|pc|count|ct|units?)\b/, group: 1 },
  { re: /^(\d{1,4}) ?x ?(?=[a-z]{3,})/, group: 1 }, // "3 x Towels" (only at the start)
  { re: /(?<!\d\s?)\bx ?(\d{1,3})\b(?!\s?(?:x|mm|cm|m|in|inch|ml|l|g|kg)\b)/, group: 1 }, // "Towels x3"
  { re: /\b(\d{1,3}) ?(?:pairs)\b/, group: 1 },
];

const WORD_PACK_PATTERNS: Array<{ re: RegExp; group: number }> = [
  { re: /\b(twin|double|triple|single) ?-?pack\b/, group: 1 },
  { re: /\b(?:pack|set) of (two|three|four|five|six|eight|ten|twelve)\b/, group: 1 },
  { re: /\b(two|three|four|five|six|eight|ten|twelve) ?-?(?:pack|piece|pcs)\b/, group: 1 },
  { re: /\b(dozen)\b/, group: 1 },
];

export function extractPack(text: string, aspects: Record<string, string> = {}): PackInfo {
  const aspectQty = findAspect(aspects, ["number in pack", "pack size", "unit quantity", "number of items", "quantity"]);
  if (aspectQty) {
    const n = Number.parseInt(aspectQty, 10);
    if (Number.isFinite(n) && n > 0 && n < 10000) return { quantity: n, explicit: true, text: aspectQty };
  }
  const t = normalizeText(text);
  for (const { re, group } of PACK_PATTERNS) {
    const m = t.match(re);
    if (m) {
      const n = Number.parseInt(m[group], 10);
      if (n > 0 && n < 10000) return { quantity: n, explicit: true, text: m[0] };
    }
  }
  for (const { re, group } of WORD_PACK_PATTERNS) {
    const m = t.match(re);
    if (m) {
      const n = WORD_NUMBERS[m[group]];
      if (n) return { quantity: n, explicit: true, text: m[0] };
    }
  }
  return { quantity: 1, explicit: false, text: null };
}

// ---------------------------------------------------------------------------
// Measurements (size, volume, weight, power, capacity, storage)
// ---------------------------------------------------------------------------

export type Dimension = "length" | "volume" | "weight" | "power" | "battery" | "storage" | "voltage";

export interface Measurement {
  dimension: Dimension;
  value: number; // in base unit (mm, ml, g, W, mAh, GB, V)
  display: string;
}

const UNIT_TABLE: Array<{ re: string; dimension: Dimension; factor: number; label: string }> = [
  { re: "mm", dimension: "length", factor: 1, label: "mm" },
  { re: "cm", dimension: "length", factor: 10, label: "cm" },
  { re: "(?:inch|inches|in(?![a-z])|\")", dimension: "length", factor: 25.4, label: "inch" },
  { re: "(?:ft|feet|foot)", dimension: "length", factor: 304.8, label: "ft" },
  { re: "(?:m|metre|metres|meter|meters)(?![a-z])", dimension: "length", factor: 1000, label: "m" },
  { re: "ml", dimension: "volume", factor: 1, label: "ml" },
  { re: "(?:l|litre|litres|liter|liters|ltr)(?![a-z])", dimension: "volume", factor: 1000, label: "L" },
  { re: "(?:fl ?oz)", dimension: "volume", factor: 29.5735, label: "fl oz" },
  { re: "(?:kg|kilo|kilos|kilogram|kilograms)(?![a-z])", dimension: "weight", factor: 1000, label: "kg" },
  { re: "(?:g|gram|grams|gr)(?![a-z])", dimension: "weight", factor: 1, label: "g" },
  { re: "(?:oz|ounce|ounces)(?![a-z])", dimension: "weight", factor: 28.3495, label: "oz" },
  { re: "(?:lb|lbs|pound|pounds)(?![a-z])", dimension: "weight", factor: 453.592, label: "lb" },
  { re: "(?:w|watt|watts)(?![a-z])", dimension: "power", factor: 1, label: "W" },
  { re: "mah", dimension: "battery", factor: 1, label: "mAh" },
  { re: "(?:gb)(?![a-z])", dimension: "storage", factor: 1, label: "GB" },
  { re: "(?:tb)(?![a-z])", dimension: "storage", factor: 1024, label: "TB" },
  { re: "(?:v|volt|volts)(?![a-z])", dimension: "voltage", factor: 1, label: "V" },
];

const MEASURE_RE = new RegExp(
  `(?<![a-z0-9.])(\\d+(?:\\.\\d+)?)\\s?-?(${UNIT_TABLE.map((u) => u.re).join("|")})`,
  "g",
);

export function extractMeasurements(text: string): Measurement[] {
  const t = normalizeText(text)
    // "12-in-1", "3 in 1" are feature counts, not inches
    .replace(/\b\d+\s?-?\s?in\s?-?\s?1\b/g, " ")
    // "30 x 40 cm" -> "30cm x 40cm"
    .replace(/(\d+(?:\.\d+)?)\s?x\s?(\d+(?:\.\d+)?)(?:\s?x\s?(\d+(?:\.\d+)?))?\s?(mm|cm|m|inch|in)\b/g, (_m, a, b, c, u) =>
      c ? `${a}${u} x ${b}${u} x ${c}${u}` : `${a}${u} x ${b}${u}`,
    );
  const out: Measurement[] = [];
  for (const m of t.matchAll(MEASURE_RE)) {
    const num = Number.parseFloat(m[1]);
    const unitText = m[2];
    const unit = UNIT_TABLE.find((u) => new RegExp(`^${u.re}$`).test(unitText));
    if (!unit || !Number.isFinite(num) || num <= 0) continue;
    // "5 in stock" is not five inches — a bare "in" must be attached to the number
    if (unitText === "in" && /\s/.test(m[0])) continue;
    out.push({ dimension: unit.dimension, value: num * unit.factor, display: `${num}${unit.label === "inch" ? " inch" : unit.label}` });
  }
  return dedupeMeasurements(out);
}

function dedupeMeasurements(items: Measurement[]): Measurement[] {
  const seen = new Set<string>();
  return items.filter((m) => {
    const k = `${m.dimension}:${m.value.toFixed(2)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export interface MeasurementComparison {
  status: "match" | "conflict" | "unknown";
  matched: string[];
  conflicts: string[];
}

/** Compare measurements dimension-by-dimension. Tolerance covers inch↔cm rounding. */
export function compareMeasurements(a: Measurement[], b: Measurement[], tolerance = 0.04): MeasurementComparison {
  const matched: string[] = [];
  const conflicts: string[] = [];
  const dims = new Set(a.map((m) => m.dimension));
  for (const dim of dims) {
    const av = a.filter((m) => m.dimension === dim);
    const bv = b.filter((m) => m.dimension === dim);
    if (!bv.length) continue;
    // Every measurement in A of this dimension must have a counterpart in B.
    let allFound = true;
    for (const x of av) {
      const found = bv.find((y) => Math.abs(x.value - y.value) / Math.max(x.value, y.value) <= tolerance);
      if (found) matched.push(x.display);
      else allFound = false;
    }
    if (!allFound) {
      conflicts.push(`${dim}: ${av.map((m) => m.display).join(" / ")} vs ${bv.map((m) => m.display).join(" / ")}`);
    }
  }
  if (conflicts.length) return { status: "conflict", matched, conflicts };
  if (matched.length) return { status: "match", matched, conflicts };
  return { status: "unknown", matched, conflicts };
}

// ---------------------------------------------------------------------------
// Colours
// ---------------------------------------------------------------------------

const COLOUR_SYNONYMS: Record<string, string> = {
  black: "black", jet: "black", onyx: "black", ebony: "black",
  white: "white", snow: "white",
  grey: "grey", gray: "grey", charcoal: "grey", graphite: "grey", slate: "grey",
  silver: "silver", chrome: "silver",
  gold: "gold", golden: "gold",
  "rose gold": "rose gold",
  red: "red", burgundy: "red", maroon: "red", wine: "red",
  blue: "blue", navy: "navy", "navy blue": "navy", teal: "teal", turquoise: "teal", aqua: "teal",
  green: "green", olive: "green", sage: "green", mint: "green", khaki: "khaki",
  yellow: "yellow", mustard: "yellow",
  orange: "orange",
  pink: "pink", blush: "pink",
  purple: "purple", lilac: "purple", lavender: "purple", violet: "purple",
  brown: "brown", walnut: "brown", oak: "wood", wood: "wood", wooden: "wood", bamboo: "wood",
  beige: "beige", cream: "cream", ivory: "cream", natural: "natural",
  clear: "clear", transparent: "clear",
  copper: "copper", bronze: "bronze",
  multicolour: "multi", multicolor: "multi", "multi colour": "multi", rainbow: "multi", assorted: "multi",
};

const COLOUR_KEYS = Object.keys(COLOUR_SYNONYMS).sort((a, b) => b.length - a.length);
const COLOUR_RE = new RegExp(`\\b(${COLOUR_KEYS.map((k) => k.replace(/ /g, "\\s")).join("|")})\\b`, "g");

export function isColourWord(token: string): boolean {
  return Object.prototype.hasOwnProperty.call(COLOUR_SYNONYMS, token.toLowerCase());
}

export function extractColours(text: string, explicit?: string | null): string[] {
  const out = new Set<string>();
  const source = `${explicit ?? ""} ${text}`;
  const t = normalizeText(source);
  for (const m of t.matchAll(COLOUR_RE)) {
    const c = COLOUR_SYNONYMS[m[1].replace(/\s+/g, " ")];
    if (c) out.add(c);
  }
  // "rose gold" also matches "gold" — keep the specific one only
  if (out.has("rose gold")) out.delete("gold");
  if (out.has("navy")) out.delete("blue");
  return [...out];
}

export function compareColours(a: string[], b: string[]): "match" | "conflict" | "partial" | "unknown" {
  if (!a.length || !b.length) return "unknown";
  if (a.includes("multi") || b.includes("multi")) return "partial";
  const overlap = a.filter((c) => b.includes(c));
  if (!overlap.length) return "conflict";
  // listing offering several colours (variation listing) that includes ours
  if (overlap.length === a.length && b.length > a.length + 1) return "partial";
  return "match";
}

// ---------------------------------------------------------------------------
// Model numbers
// ---------------------------------------------------------------------------

const UNIT_SUFFIX =
  /^\d+(?:\.\d+)?(mm|cm|m|in|inch|inches|ml|l|ltr|litre|g|kg|oz|lb|lbs|w|mah|gb|tb|v|pk|pack|packs|piece|pieces|pcs|pc|ct|count|set|sets|x|hz|k|p|d|th|st|nd|rd|pairs?|way|gang|port|ports|a|amp|amps)$/;

/** Find alphanumeric codes such as "WS-8480", "XR500", "A1234B" (excluding sizes like "12inch"). */
export function extractModelCodes(text: string): string[] {
  const out = new Set<string>();
  const raw = text.replace(/[(),;:[\]]/g, " ").split(/\s+/);
  for (let token of raw) {
    token = token.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
    if (token.length < 4 || token.length > 20) continue;
    const lower = token.toLowerCase();
    if (!/[a-z]/i.test(token) || !/\d/.test(token)) continue;
    const compact = lower.replace(/[^a-z0-9]/g, "");
    if (UNIT_SUFFIX.test(compact)) continue;
    if (/^\d+x\d+/.test(compact)) continue; // dimensions
    if (/^(19|20)\d{2}[a-z]?$/.test(compact)) continue; // years
    if (/^\d+(in1)$/.test(compact)) continue;
    const code = normalizeCode(token);
    if (code && code.length >= 4) out.add(code);
  }
  return [...out];
}

// ---------------------------------------------------------------------------
// Accessories, compatibility and condition
// ---------------------------------------------------------------------------

export const ACCESSORY_WORDS = [
  "case", "cover", "sleeve", "pouch", "bag", "skin", "sticker", "decal", "protector", "screen protector",
  "charger", "charging cable", "cable", "adapter", "adaptor", "mount", "holder", "stand", "bracket", "strap",
  "replacement", "spare", "spares", "parts", "part", "refill", "refills", "filter", "filters", "remote",
  "manual", "box only", "empty box", "lid", "knob", "battery cover", "wall bracket", "hook", "hooks",
];

/**
 * Detect listings that are accessories *for* the product rather than the product.
 * "Replacement battery cover for X clock" must never count as a competitor for "X clock".
 */
export function detectAccessory(sourceTitle: string, listingTitle: string): { isAccessory: boolean; reason: string | null } {
  const s = ` ${normalizeText(sourceTitle)} `;
  const l = ` ${normalizeText(listingTitle)} `;
  for (const word of ACCESSORY_WORDS) {
    const re = new RegExp(`\\b${word.replace(/ /g, "\\s")}s?\\b`);
    if (re.test(l) && !re.test(s)) {
      return { isAccessory: true, reason: `Listing mentions "${word}" which the source product does not — likely an accessory or part` };
    }
  }
  if (/\b(compatible with|fits|for use with|suitable for)\b/.test(l) && !/\b(compatible with|fits|for use with|suitable for)\b/.test(s)) {
    return { isAccessory: true, reason: "Listing is described as compatible with / for another product (third-party or accessory)" };
  }
  return { isAccessory: false, reason: null };
}

export function detectConditionFromTitle(title: string): "used" | "refurbished" | "for_parts" | null {
  const t = normalizeText(title);
  if (/\b(for parts|not working|spares or repair|spares repair|faulty|broken)\b/.test(t)) return "for_parts";
  if (/\b(refurbished|refurb|renewed|reconditioned)\b/.test(t)) return "refurbished";
  if (/\b(used|pre-owned|preowned|second hand|secondhand)\b/.test(t)) return "used";
  return null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function findAspect(aspects: Record<string, string>, names: string[]): string | null {
  const entries = Object.entries(aspects);
  for (const name of names) {
    const hit = entries.find(([k]) => k.toLowerCase() === name);
    if (hit && hit[1]) return hit[1];
  }
  return null;
}

export function containsPhrase(haystack: string, needle: string): boolean {
  const h = ` ${tokenize(haystack).join(" ")} `;
  const n = tokenize(needle).join(" ");
  return n.length > 0 && h.includes(` ${n} `);
}
