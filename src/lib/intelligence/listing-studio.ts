import { formatMoney } from "@/lib/domain/format";
import {
  STOPWORDS,
  clamp,
  clamp01,
  computeConfidence,
  emptyDraft,
  insufficient,
  mean,
  pctText,
  providerReliability,
  round2,
  words,
  type Confidence,
  type ExplainedScore,
  type ListingDraft,
  type MarketContext,
  type ProductFacts,
  type Reason,
} from "./core";

/**
 * Listing Studio — builds an eBay UK listing (titles, description, bullets, item
 * specifics, pricing/postage/returns guidance and explained scores) from the
 * product's OWN facts.
 *
 * Rules:
 *  - Nothing is invented: every title word, specification and selling point comes
 *    from `ProductFacts`. Unknown → missing / placeholder, never a guess.
 *  - Competitor titles are used ONLY to count how often individual terms appear.
 *    A popular term enters a title only when the product's own data contains it,
 *    and no competitor phrase is ever copied.
 *  - Titles never exceed eBay's 80-character limit, never repeat a word, never
 *    shout in capitals and never carry spam or unsupported claims.
 * Pure: no I/O, safe in client components.
 */

export const EBAY_TITLE_LIMIT = 80;
const FRONT_LOAD_CHARS = 40;
const COMPACT_LIMIT = 60;

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface TitleOption {
  text: string;
  length: number;
  style: string;
  rationale: string;
  score: ExplainedScore;
}

export type PricingStatus = "RECOMMENDED" | "TIGHT" | "BELOW_MIN_VIABLE" | "INSUFFICIENT_DATA";

export interface PricingRecommendation {
  status: PricingStatus;
  /** Short upper-case label, e.g. "RECOMMENDED PRICE BAND" or "INSUFFICIENT DATA". */
  statusLabel: string;
  band: { low: number; high: number } | null;
  recommendedPrice: number | null;
  minViablePrice: number | null;
  breakEvenPrice: number | null;
  lowestPrice: number | null;
  medianPrice: number | null;
  currency: string;
  summary: string;
  reasons: Reason[];
  warnings: string[];
  confidence: Confidence;
}

export type CategoryTemplateId = "electronics" | "home_garden" | "clothing_shoes" | "toys" | "health_beauty" | "generic";

export interface ItemSpecificSuggestion {
  name: string;
  value: string | null;
  origin: "product data" | "missing";
  commonlyFilledByCompetitors: boolean;
}

export interface MarketTermUse {
  term: string;
  /** 0–1 share of competitor titles containing the term. */
  share: number;
  /** The product's own data contains this term (so it may be used). */
  supported: boolean;
  /** The term appears in the balanced title. */
  inTitle: boolean;
}

export interface ListingStudioOutput {
  titles: { balanced: TitleOption; searchFocused: TitleOption; conversionFocused: TitleOption; alternates: TitleOption[] };
  description: { sections: Array<{ heading: string; body: string }>; text: string; placeholders: string[]; specTable: Array<{ name: string; value: string }> };
  bullets: string[];
  itemSpecifics: ItemSpecificSuggestion[];
  warnings: string[];
  pricing: PricingRecommendation;
  postage: string[];
  returns: string[];
  sellingPoints: string[];
  scores: { title: ExplainedScore; completeness: ExplainedScore; searchRelevance: ExplainedScore; readability: ExplainedScore };
  isDemo: boolean;
  /** Whether the scores describe the user's draft or the generated balanced listing. */
  scoredOn: "draft" | "generated";
  productType: string | null;
  category: { id: CategoryTemplateId; label: string };
  /** Most popular competitor-title terms and whether the product data supports them. */
  marketTerms: MarketTermUse[];
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const present = (s: string | null | undefined): s is string => clean(s).length > 0;
const NO_VALUE = /^(unbranded|generic|does not apply|n\/?a|none|unknown|no brand|not applicable|-)$/i;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const finite = (n: number | null | undefined): number | null => (typeof n === "number" && Number.isFinite(n) ? n : null);
const positive = (n: number | null | undefined): number | null => {
  const v = finite(n);
  return v !== null && v > 0 ? v : null;
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const UNIT_WORDS = new Set([
  "inch", "inches", "cm", "mm", "m", "metre", "metres", "meter", "meters", "ft", "feet", "foot", "ml", "l", "ltr", "litre", "litres", "liter",
  "liters", "kg", "g", "gram", "grams", "lb", "lbs", "oz", "w", "watt", "watts", "v", "volt", "volts", "mah", "gsm", "gb", "tb", "mb", "hz",
  "pcs", "pc", "x", "×",
]);
const SMALL_WORDS = new Set(["of", "and", "for", "with", "x", "to", "the", "a", "an", "in", "on", "or", "by"]);
/** Words that never enter a generated title (spam, puffery, unverifiable or trust claims). */
const GENERATION_BANNED = new Set([
  "best", "cheapest", "cheap", "wow", "bargain", "genuine", "authentic", "original", "official", "guaranteed", "guarantee", "uk", "gb", "new",
  "sale", "amazing", "look", "l@@k", "perfect", "ideal", "premium", "quality", "unbeatable", "bestseller", "bestselling", "top-rated",
  "brand-new", "free", "deal", "offer", "rare", "hot-selling",
]);
const FILLER_WORDS = new Set(["operation", "design", "designed", "function", "functions", "technology", "included", "includes", "feature", "features"]);

const SPAM_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /l\s*@\s*@\s*k|l\s*0\s*0\s*k|\bLOOK\b/, label: "\"L@@K\"-style attention grabbers" },
  { re: /\bwow\b/i, label: "\"WOW\"" },
  { re: /!/, label: "exclamation marks" },
  { re: /\*{2,}|#{2,}|~{2,}|\${2,}|@{2,}|\+{3,}/, label: "repeated symbols" },
  { re: /\b100\s*%\s*(genuine|authentic|original|quality|satisfaction)/i, label: "\"100% genuine\"-style claims" },
  { re: /\bbest\b/i, label: "\"best\"" },
  { re: /\bcheap(est)?\b/i, label: "\"cheap/cheapest\"" },
  { re: /\bbargain\b/i, label: "\"bargain\"" },
  { re: /\bmust[\s-]have\b/i, label: "\"must have\"" },
  { re: /\bfree\s+(p\s*&\s*p|postage|delivery|shipping|post)\b/i, label: "free-postage claims (set postage in the listing instead)" },
  { re: /\b(top|high|premium|superior)\s+quality\b/i, label: "\"top quality\"-style puffery" },
  { re: /\b(hot|top|best)[\s-]?(sale|seller|selling)\b/i, label: "\"best seller\"-style claims" },
];

/** Singular, lower-case comparison key ("Towels" ≡ "towel"). */
export function termKey(word: string): string {
  let w = word.toLowerCase().replace(/[^a-z0-9.\-@%]+/g, "").replace(/^[.\-]+|[.\-]+$/g, "");
  if (w.length > 3 && /[a-z]$/.test(w) && !/\d/.test(w)) {
    if (w.endsWith("ies") && w.length > 4) w = `${w.slice(0, -3)}y`;
    else if (/(ss|us|is)$/.test(w)) {
      /* glass, bus, chassis: already singular */
    } else if (/(ches|shes|xes|zes)$/.test(w)) w = w.slice(0, -2);
    else if (w.endsWith("s")) w = w.slice(0, -1);
  }
  return w;
}

const isUniqKey = (k: string) => k.length > 0 && k !== "x" && k !== "×";

/** Display tokens of a phrase (punctuation removed, measurements kept intact). */
function displayTokens(text: string): string[] {
  return clean(text)
    .replace(/[™®©]/g, "")
    .replace(/[,;:!?()[\]{}|*~<>]+/g, " ")
    .split(/\s+/)
    .map((t) =>
      t
        .replace(/^[-–—/&+.'"]+/, "")
        .replace(/[-–—/&+.']+$/, "")
        .replace(/(?<![0-9])"+$/, ""),
    )
    .filter((t) => t && /[a-z0-9]/i.test(t));
}

const isNumberToken = (t: string) => /^\d+(?:[.,]\d+)?["']?$/.test(t);
const startsWithDigit = (t: string) => /^\d/.test(t);
const isUnit = (t: string) => UNIT_WORDS.has(t.toLowerCase());
const isStop = (t: string) => STOPWORDS.has(t.toLowerCase());

const titleWord = (t: string) =>
  t
    .split("-")
    .map((p) => (p ? p[0].toUpperCase() + p.slice(1) : p))
    .join("-");

/** Title-case without shouting: keeps acronyms (≤ 4 capitals), model numbers and camel case. */
function caseToken(t: string, first: boolean): string {
  if (/\d/.test(t)) return t;
  const letters = t.replace(/[^a-z]/gi, "");
  if (!letters) return t;
  const lower = t.toLowerCase();
  if (!first && SMALL_WORDS.has(lower)) return lower;
  if (letters === letters.toUpperCase()) return letters.length <= 4 ? t : titleWord(lower);
  if (isUnit(t) && t === lower) return t;
  if (/[A-Z]/.test(t.slice(1))) return t;
  return titleWord(t);
}

/**
 * Brand/model text as supplied, but never all-caps shouting. A single-word brand keeps the maker's
 * own styling (PETLIBRO, LEGO, COSORI) — that's its name, not shouting.
 */
function deShout(text: string): string {
  const c = clean(text);
  if (!/\s/.test(c) && c.replace(/[^a-z]/gi, "").length <= 12) return c;
  return c
    .split(" ")
    .map((w) => {
      const letters = w.replace(/[^a-z]/gi, "");
      return letters.length > 4 && letters === letters.toUpperCase() && !/\d/.test(w) ? titleWord(w.toLowerCase()) : w;
    })
    .join(" ");
}

function sentenceCase(text: string): string {
  const t = clean(text)
    .replace(/^[•\-*–—·>\s]+/, "")
    .replace(/[\s.;,:]+$/, "");
  if (!t) return "";
  const letters = t.replace(/[^a-z]/gi, "");
  const shouting = letters.length > 4 && letters === letters.toUpperCase();
  const body = shouting
    ? t
        .split(" ")
        .map((w) => (w.replace(/[^a-z]/gi, "").length <= 4 ? w : w.toLowerCase()))
        .join(" ")
    : t;
  return body[0].toUpperCase() + body.slice(1);
}

function trimToWords(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const at = cut.lastIndexOf(" ");
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,;:.-]+$/, "")}…`;
}

function keysOf(text: string | null | undefined): string[] {
  return displayTokens(text ?? "").map(termKey).filter(isUniqKey);
}

function specEntry(specs: Record<string, string>, names: string[]): { key: string; value: string } | null {
  for (const n of names) {
    const key = Object.keys(specs).find((k) => k.trim().toLowerCase() === n.toLowerCase());
    if (key && present(specs[key])) return { key, value: clean(specs[key]) };
  }
  return null;
}

function specMatching(specs: Record<string, string>, re: RegExp): { key: string; value: string } | null {
  const key = Object.keys(specs).find((k) => re.test(k) && present(specs[k]));
  return key ? { key, value: clean(specs[key]) } : null;
}

const META_SPEC = /^demo notice$/i;
const usableSpecs = (facts: ProductFacts) => Object.entries(facts.specs ?? {}).filter(([k, v]) => present(k) && present(v) && !META_SPEC.test(k.trim()));

/** "10 m" → "10m", "12.5 inch" → "12.5 Inch", "70 x 130 cm" unchanged. */
function compactMeasure(value: string): string {
  const v = clean(value);
  const m = v.match(/^(\d+(?:[.,]\d+)?)\s*([a-z]+)$/i);
  if (!m) return v;
  const unit = m[2];
  if (unit.length <= 3 && isUnit(unit)) return `${m[1]}${unit.toLowerCase() === "mah" ? "mAh" : unit}`;
  return `${m[1]} ${titleWord(unit.toLowerCase())}`;
}

// ---------------------------------------------------------------------------
// Market term popularity
// ---------------------------------------------------------------------------

function titleTermKeys(title: string): Set<string> {
  return new Set(
    words(title)
      .map(termKey)
      .filter((k) => k.length > 1 && !STOPWORDS.has(k) && /[a-z0-9]/.test(k)),
  );
}

/** Share of competitor titles containing each individual term (most popular first). Counting only — no text is reused. */
export function marketTermPopularity(market: MarketContext | null): Array<{ term: string; share: number }> {
  const titles = (market?.competitorTitles ?? []).filter((t) => typeof t === "string" && present(t));
  if (!titles.length) return [];
  const counts = new Map<string, number>();
  for (const t of titles) for (const k of titleTermKeys(t)) counts.set(k, (counts.get(k) ?? 0) + 1);
  return [...counts]
    .map(([term, c]) => ({ term, share: c / titles.length }))
    .sort((a, b) => b.share - a.share || a.term.localeCompare(b.term));
}

const marketReliability = (market: MarketContext) => (market.isDemo ? providerReliability("demo") : providerReliability("ebay_api"));

// ---------------------------------------------------------------------------
// Fact analysis
// ---------------------------------------------------------------------------

const HEAD_NOUNS = new Set(
  (
    "clock watch fan heater radiator decoration ornament towel light lamp bulb lantern torch flashlight bottle flask mug cup tumbler glass " +
    "frother kettle toaster blender mixer grinder juicer cooker fryer oven microwave organiser organizer caddy holder stand rack shelf shelving " +
    "box bag case cover sleeve pouch wallet purse backpack rucksack suitcase luggage blanket throw pillow cushion duvet quilt sheet pillowcase " +
    "mat rug curtain blind glove mitt brush comb collar lead leash harness bed bowl feeder toy game puzzle doll figure figurine kit set " +
    "charger cable adapter adaptor plug socket extension speaker soundbar headphone earphone earbud headset microphone keyboard mouse monitor " +
    "camera webcam tripod band strap jacket coat shirt t-shirt hoodie jumper dress trouser jean legging sock shoe trainer boot sandal slipper " +
    "hat cap beanie scarf umbrella pan pot knife board tray container jar tin dispenser diffuser humidifier dehumidifier purifier vacuum mop " +
    "broom bin basket hook hanger mirror frame candle vase planter hose sprinkler trimmer shaver razor clipper dryer straightener curler cream " +
    "serum lotion shampoo conditioner oil spray gel mask scrub soap balm perfume toothbrush flosser scale thermometer tool drill screwdriver " +
    "saw hammer spanner wrench battery bank phone tablet stylus protector sticker decal banner balloon costume tent chair table desk stool " +
    "lock alarm detector sensor timer calculator printer router tracker remote controller console projector tv television radio player " +
    "recorder scissors stapler pen pencil notebook diary planner calendar puzzle jigsaw ball racket bat net goggles helmet pump inflatable " +
    "grill bbq barbecue cushion apron tea towel coaster placemat napkin"
  )
    .split(/\s+/)
    .filter(Boolean),
);

type AttrKind = "quantity" | "size" | "capacity" | "battery" | "length" | "height" | "width" | "colour" | "material" | "compat";
interface Attribute {
  kind: AttrKind;
  label: string;
  value: string;
  titleText: string;
}

type UnitKind = "brand" | "productType" | "model" | "quantity" | "measure" | "colour" | "material" | "compat" | "descriptor" | "feature";
interface Unit {
  kind: UnitKind;
  tokens: string[];
  /** Atomic units are added whole or not at all (measurements, models, counts). */
  atomic: boolean;
  popularity: number;
  /** Position in the product data (lower = earlier). */
  order: number;
}

interface FactAnalysis {
  brand: string | null;
  model: string | null;
  productType: { text: string; headKey: string; keys: string[]; confident: boolean } | null;
  attributes: Attribute[];
  units: Unit[];
  corpusKeys: Set<string>;
  upperTokens: Set<string>;
  shortFeatures: string[];
  category: CategoryTemplateId;
}

function factStrings(facts: ProductFacts): string[] {
  return [
    facts.title,
    facts.brand,
    facts.model,
    facts.mpn,
    facts.colour,
    facts.size,
    facts.material,
    ...usableSpecs(facts).flatMap(([k, v]) => [k, v]),
    ...(facts.features ?? []),
  ].filter(present);
}

function buildCorpus(facts: ProductFacts): { keys: Set<string>; upper: Set<string> } {
  const keys = new Set<string>();
  const upper = new Set<string>();
  for (const s of factStrings(facts)) {
    for (const t of displayTokens(s)) {
      keys.add(termKey(t));
      if (/[A-Z]{2,}/.test(t) && t === t.toUpperCase()) upper.add(t);
    }
    for (const m of s.matchAll(/(\d+(?:[.,]\d+)?)\s+([a-z]{1,4})\b/gi)) keys.add(termKey(`${m[1]}${m[2]}`));
  }
  return { keys, upper };
}

export function detectCategory(facts: Pick<ProductFacts, "category" | "title">): CategoryTemplateId {
  const tests: Array<[CategoryTemplateId, RegExp]> = [
    ["clothing_shoes", /\b(cloth|clothes|clothing|fashion|shoes?|apparel|dress|shirts?|t-shirt|jackets?|coats?|trainers?|boots?|socks?|jeans|hoodies?|jumpers?|leggings?|footwear)\b/i],
    ["toys", /\b(toys?|games?|puzzles?|jigsaw|lego|dolls?|plush|soft toy)\b/i],
    ["health_beauty", /\b(health|beauty|cosmetics?|skin ?care|hair ?care|make-?up|fragrance|perfume|shav(e|ing)|personal care|serum|moisturiser|shampoo)\b/i],
    ["electronics", /\b(electronics?|sound|vision|computers?|computing|phones?|mobile|cameras?|audio|video|tv|gaming|consoles?|tablets?|laptops?|chargers?|headphones?|speakers?|cables?|smart home)\b/i],
    ["home_garden", /\b(home|garden|furniture|diy|kitchen|patio|bath|bathroom|bedding|decor|décor|lighting|household|outdoor)\b/i],
  ];
  for (const text of [facts.category, facts.title]) {
    if (!present(text)) continue;
    for (const [id, re] of tests) if (re.test(text)) return id;
  }
  return "generic";
}

function leadPhrase(title: string, brand: string | null): string {
  const segments = clean(title)
    .split(/\s*[,|([]\s*|\s+[-–—]\s+|\s+(?:with|for|including|includes|featuring|plus)\s+/i)
    .map(clean)
    .filter(Boolean);
  for (const s of segments) {
    const stripped = brand ? clean(s.replace(new RegExp(`(^|\\s)${escapeRe(brand)}(?=\\s|$)`, "ig"), " ")) : s;
    if (/[a-z]/i.test(stripped)) return stripped;
  }
  return "";
}

function detectProductType(facts: ProductFacts, brand: string | null, blockKeys: Set<string>): FactAnalysis["productType"] {
  const typed = specEntry(facts.specs ?? {}, ["Type", "Product type", "Item type", "Product Type"]);
  if (typed && !NO_VALUE.test(typed.value) && typed.value.length <= 40) {
    const toks = displayTokens(typed.value);
    if (toks.length) {
      const text = toks.map((t, i) => caseToken(t, i === 0)).join(" ");
      return { text, headKey: termKey(toks[toks.length - 1]), keys: toks.map(termKey).filter(isUniqKey), confident: true };
    }
  }
  const lead = displayTokens(leadPhrase(facts.title, brand));
  const brandKeys = new Set(keysOf(brand));
  const blocked = (t: string) => {
    const k = termKey(t);
    return startsWithDigit(t) || isUnit(t) || isStop(t) || blockKeys.has(k) || brandKeys.has(k) || GENERATION_BANNED.has(k);
  };
  let head = -1;
  for (let i = lead.length - 1; i >= 0; i--) {
    if (HEAD_NOUNS.has(termKey(lead[i])) && !brandKeys.has(termKey(lead[i]))) {
      head = i;
      break;
    }
  }
  let toks: string[] = [];
  let confident = false;
  if (head >= 0) {
    toks = [lead[head]];
    for (let i = head - 1; i >= 0 && toks.length < 3; i--) {
      if (blocked(lead[i])) break;
      toks.unshift(lead[i]);
    }
    confident = true;
  } else {
    toks = lead.filter((t) => !blocked(t)).slice(-3);
  }
  if (!toks.length) return null;
  return {
    text: toks.map((t, i) => caseToken(t, i === 0)).join(" "),
    headKey: termKey(toks[toks.length - 1]),
    keys: toks.map(termKey).filter(isUniqKey),
    confident,
  };
}

function packPhraseFromTitle(title: string): string | null {
  const m = clean(title).match(/\b(pack of \d+|set of \d+|\d+\s*-?\s*pack|twin[\s-]pack|\d+\s*(?:pcs|pieces))\b/i);
  return m ? clean(m[1]) : null;
}

function detectAttributes(facts: ProductFacts): Attribute[] {
  const specs = facts.specs ?? {};
  const out: Attribute[] = [];
  const qty = specEntry(specs, ["Pack size", "Pack quantity", "Number in pack", "Number of items", "Unit count", "Unit quantity", "Quantity", "Number of pieces", "Pieces"]);
  const pack = packPhraseFromTitle(facts.title);
  if (qty) {
    const n = Number.parseInt(qty.value, 10);
    if (Number.isFinite(n) && n > 1) out.push({ kind: "quantity", label: qty.key, value: qty.value, titleText: pack ?? `Pack of ${n}` });
    else if (!Number.isFinite(n) && qty.value.length <= 20) out.push({ kind: "quantity", label: qty.key, value: qty.value, titleText: qty.value });
  } else if (pack) {
    out.push({ kind: "quantity", label: "Pack size", value: pack, titleText: pack });
  }
  if (present(facts.size) && !NO_VALUE.test(clean(facts.size))) out.push({ kind: "size", label: "Size", value: clean(facts.size), titleText: compactMeasure(facts.size) });
  const cap = specEntry(specs, ["Capacity", "Volume"]);
  if (cap) out.push({ kind: "capacity", label: cap.key, value: cap.value, titleText: compactMeasure(cap.value) });
  const battery = specEntry(specs, ["Battery capacity", "Battery"]);
  const mah = battery?.value.match(/(\d[\d,.]*)\s*mah/i);
  if (battery && mah) out.push({ kind: "battery", label: battery.key, value: battery.value, titleText: `${mah[1].replace(/,/g, "")}mAh` });
  for (const [kind, names] of [
    ["length", ["Length", "Item length"]],
    ["height", ["Height", "Item height"]],
    ["width", ["Width", "Item width"]],
  ] as const) {
    const e = specEntry(specs, [...names]);
    if (e && /\d/.test(e.value) && e.value.length <= 15) out.push({ kind, label: e.key, value: e.value, titleText: compactMeasure(e.value) });
  }
  if (present(facts.colour) && !NO_VALUE.test(clean(facts.colour))) out.push({ kind: "colour", label: "Colour", value: clean(facts.colour), titleText: clean(facts.colour) });
  if (present(facts.material) && !NO_VALUE.test(clean(facts.material))) out.push({ kind: "material", label: "Material", value: clean(facts.material), titleText: clean(facts.material) });
  const compat = specMatching(specs, /^compatib/i);
  if (compat) {
    const toks = displayTokens(compat.value).slice(0, 4);
    if (toks.length) out.push({ kind: "compat", label: compat.key, value: compat.value, titleText: `for ${toks.join(" ")}` });
  }
  return out;
}

/** Splits the supplier title into reusable chunks: single words, counts ("3 Speeds") and measurements ("12.5 Inch"). */
/** Words that only make sense with the word before them ("Dishwasher Safe", "Leak Proof", "BPA Free"). */
const COMPOUND_TAIL = /^(safe|proof|free|resistant|friendly|compatible|washable|rated|powered|operated|activated|repellent|absorbent)$/i;
/** Words that only make sense with the word after them ("Stainless Steel", "Ultra Quiet", "Non Slip"). */
const COMPOUND_HEAD = /^(stainless|ultra|super|extra|non|anti|multi|quick|fast|heavy|high|low|double|triple|self|auto|semi|wide|extra-large|solid)$/i;

function chunkTitle(title: string): string[][] {
  // A short comma-separated segment of the supplier title ("Dishwasher Safe", "Ultra Quiet Pump")
  // is one phrase: never split it so a title can keep "Safe" but lose "Dishwasher".
  const segments = clean(title).split(/\s*[,;|]\s*|\s+[-–—]\s+/).filter(Boolean);
  if (segments.length > 1) {
    const out: string[][] = [];
    segments.forEach((seg, idx) => {
      const toks = displayTokens(seg);
      if (idx > 0 && toks.length >= 2 && toks.length <= 3 && !toks.some(isNumberToken)) out.push(toks);
      else out.push(...chunkTokens(toks));
    });
    return out;
  }
  return chunkTokens(displayTokens(title));
}

function chunkTokens(toksIn: string[]): string[][] {
  const toks = toksIn;
  const chunks: string[][] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const next = toks[i + 1];
    const lower = t.toLowerCase();
    if (/^(pack|set|box|pair)$/i.test(t) && next?.toLowerCase() === "of" && toks[i + 2] && isNumberToken(toks[i + 2])) {
      chunks.push([t, next, toks[i + 2]]);
      i += 2;
    } else if (isNumberToken(t)) {
      if (next && /^(x|×)$/i.test(next) && toks[i + 2] && isNumberToken(toks[i + 2])) {
        const c = [t, next, toks[i + 2]];
        let j = i + 3;
        if (toks[j] && /^(x|×)$/i.test(toks[j]) && toks[j + 1] && isNumberToken(toks[j + 1])) {
          c.push(toks[j], toks[j + 1]);
          j += 2;
        }
        if (toks[j] && isUnit(toks[j])) c.push(toks[j++]);
        chunks.push(c);
        i = j - 1;
      } else if (next && (isUnit(next) || /^(inch|inches)$/i.test(next))) {
        chunks.push([t, next]);
        i += 1;
      } else if (next && /[a-z]/i.test(next) && !isStop(next)) {
        chunks.push([t, next]);
        i += 1;
      }
      // a bare number on its own carries no meaning in a title → skipped
    } else if (isUnit(t) && lower !== "x") {
      // stray unit word without a number → skipped
    } else if (next && !isNumberToken(next) && (COMPOUND_TAIL.test(next) || COMPOUND_HEAD.test(t))) {
      chunks.push([t, next]);
      i += 1;
    } else {
      chunks.push([t]);
    }
  }
  return chunks;
}

function analyseFacts(facts: ProductFacts, popularity: Map<string, number>): FactAnalysis {
  const brand = present(facts.brand) && !NO_VALUE.test(clean(facts.brand)) ? deShout(facts.brand) : null;
  const modelRaw =
    [facts.model, facts.mpn, specEntry(facts.specs ?? {}, ["Model", "Model number", "Model name", "MPN", "Manufacturer part number"])?.value].find(
      (v): v is string => present(v) && !NO_VALUE.test(clean(v)),
    ) ?? null;
  const model = modelRaw ? clean(modelRaw) : null;
  const attributes = detectAttributes(facts);
  const blockKeys = new Set([...keysOf(model), ...keysOf(facts.colour), ...keysOf(facts.size), ...keysOf(facts.material)]);
  const productType = detectProductType(facts, brand, blockKeys);
  const { keys: corpusKeys, upper: upperTokens } = buildCorpus(facts);

  const pop = (tokens: string[]) => Math.max(0, ...tokens.map((t) => popularity.get(termKey(t)) ?? 0));
  const brandKeys = new Set(keysOf(brand));
  const modelKeys = new Set(keysOf(model));
  const banned = (t: string) => GENERATION_BANNED.has(termKey(t)) || GENERATION_BANNED.has(t.toLowerCase());

  const units: Unit[] = [];
  let order = 0;
  const attrKind = (k: AttrKind): UnitKind => (k === "colour" ? "colour" : k === "material" ? "material" : k === "compat" ? "compat" : k === "quantity" ? "quantity" : "measure");
  for (const a of attributes) {
    const tokens = displayTokens(a.titleText).filter((t) => !banned(t));
    if (!tokens.length || a.titleText.length > 28) continue;
    units.push({ kind: attrKind(a.kind), tokens, atomic: true, popularity: pop(tokens), order: order++ });
  }
  // Descriptors: chunks of the product's own title (never competitor text).
  for (const chunk of chunkTitle(facts.title)) {
    const tokens = chunk.filter((t) => !banned(t));
    if (tokens.length !== chunk.length) continue;
    const ks = tokens.map(termKey);
    if (ks.every((k) => STOPWORDS.has(k) || brandKeys.has(k) || modelKeys.has(k))) continue;
    if (tokens.length === 1 && (isStop(tokens[0]) || brandKeys.has(ks[0]) || modelKeys.has(ks[0]))) continue;
    units.push({ kind: "descriptor", tokens, atomic: tokens.length > 1, popularity: pop(tokens), order: order++ });
  }
  // Short feature phrases ("Quiet operation" → "Quiet"; "Leak proof"; "Machine washable").
  const shortFeatures: string[] = [];
  for (const f of facts.features ?? []) {
    const raw = displayTokens(f);
    if (!raw.length || raw.some(banned)) continue;
    const tokens = raw.filter((t) => !FILLER_WORDS.has(t.toLowerCase()));
    if (raw.length <= 4) shortFeatures.push(sentenceCase(f));
    if (!tokens.length || tokens.length > 3) continue;
    units.push({ kind: "feature", tokens, atomic: tokens.some(startsWithDigit), popularity: pop(tokens), order: order++ });
  }
  return { brand, model, productType, attributes, units, corpusKeys, upperTokens, shortFeatures, category: detectCategory(facts) };
}

// ---------------------------------------------------------------------------
// Title assembly
// ---------------------------------------------------------------------------

interface Chosen {
  unit: Unit;
  tokens: string[];
  sel: number;
}

function trimStopwords(tokens: string[]): string[] {
  let a = 0;
  let b = tokens.length;
  while (a < b && isStop(tokens[a])) a++;
  while (b > a && isStop(tokens[b - 1])) b--;
  return tokens.slice(a, b);
}

function assemble(fixed: Unit[], candidates: Unit[], rank: (u: Unit) => number, limit = EBAY_TITLE_LIMIT): string {
  const used = new Set<string>();
  const chosen: Chosen[] = [];
  let length = 0;
  const tryAdd = (u: Unit) => {
    let toks = u.tokens.filter(Boolean);
    const ks = toks.map(termKey);
    if (u.atomic) {
      const internal = new Set<string>();
      for (const k of ks) {
        if (!isUniqKey(k)) continue;
        if (used.has(k) || internal.has(k)) return;
        internal.add(k);
      }
    } else {
      const seen = new Set<string>();
      toks = toks.filter((t) => {
        const k = termKey(t);
        if (!isUniqKey(k)) return true;
        if (used.has(k) || seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      toks = trimStopwords(toks);
      if (!toks.some((t) => !isStop(t))) return;
    }
    const add = toks.join(" ").length + (chosen.length ? 1 : 0);
    if (length + add > limit) return;
    chosen.push({ unit: u, tokens: toks, sel: chosen.length });
    length += add;
    for (const t of toks) {
      const k = termKey(t);
      if (isUniqKey(k)) used.add(k);
    }
  };
  fixed.forEach(tryAdd);
  candidates.forEach(tryAdd);
  const ordered = [...chosen].sort((a, b) => rank(a.unit) - rank(b.unit) || a.sel - b.sel);
  const tokens = ordered.flatMap((c) => c.tokens);
  let text = tokens.map((t, i) => (ordered[0]?.unit.kind === "brand" || ordered[0]?.unit.kind === "model" ? (i === 0 ? t : caseToken(t, false)) : caseToken(t, i === 0))).join(" ");
  // Brand and model keep their supplied casing (de-shouted).
  for (const c of ordered) {
    if (c.unit.kind === "brand" || c.unit.kind === "model") {
      const supplied = c.tokens.join(" ");
      const cased = c.tokens.map((t, i) => caseToken(t, i === 0)).join(" ");
      if (cased !== supplied) text = text.replace(cased, supplied);
    }
  }
  text = clean(text);
  while (text.length > limit) text = text.slice(0, text.lastIndexOf(" ") > 0 ? text.lastIndexOf(" ") : limit);
  return text;
}

type Style = "balanced" | "searchFocused" | "conversionFocused" | "modelFirst" | "compact";

const BALANCED_PICK: UnitKind[] = ["model", "quantity", "measure", "colour", "material", "compat", "descriptor", "feature"];

function pickOrder(units: Unit[], kinds: UnitKind[], popularFirst = false): Unit[] {
  const idx = (u: Unit) => kinds.indexOf(u.kind);
  return units
    .filter((u) => idx(u) >= 0)
    .sort((a, b) => {
      if (popularFirst && a.kind === "descriptor" && b.kind === "descriptor") {
        const pa = a.popularity >= 0.25 ? a.popularity : 0;
        const pb = b.popularity >= 0.25 ? b.popularity : 0;
        if (pa !== pb) return pb - pa;
      }
      return idx(a) - idx(b) || a.order - b.order;
    });
}

/**
 * The plain word(s) the supplier title puts directly in front of the product type ("Steel" in
 * "Steel Desktop Pen Holder", "Stainless Steel" in "Stainless Steel Cat Water Fountain"). Kept in
 * front so a title reads like English ("Steel Desktop Pen Holder", not "Desktop Pen Holder Steel").
 * At most two words, never across a comma, never a brand, model, number, stopword or banned word.
 */
function leadingModifier(title: string, fa: FactAnalysis): string[] {
  if (!fa.productType) return [];
  const typeKeys = displayTokens(fa.productType.text).map(termKey);
  if (!typeKeys.length) return [];
  const blocked = new Set([...keysOf(fa.brand), ...keysOf(fa.model)]);
  for (const segment of clean(title).split(/\s*[,;|]\s*|\s+[-–—]\s+/)) {
    const toks = displayTokens(segment);
    for (let i = 1; i + typeKeys.length <= toks.length; i++) {
      if (!typeKeys.every((k, j) => termKey(toks[i + j]) === k)) continue;
      const out: string[] = [];
      for (let b = i - 1; b >= 0 && out.length < 2; b--) {
        const t = toks[b];
        const k = termKey(t);
        if (!/^[a-z][a-z'-]*$/i.test(t) || isStop(t) || blocked.has(k) || GENERATION_BANNED.has(k) || FILLER_WORDS.has(k)) break;
        out.unshift(t);
      }
      return out;
    }
  }
  return [];
}

/** Words a count belongs to: "4 Way", "2 Gang", "3 Pin", "6 Port", "3 Tier" — dropping the number changes the product. */
const COUNT_COMPOUNDS = new Set(["way", "gang", "pin", "port", "tier", "seater", "seat", "burner", "slot", "shelf", "drawer", "door", "speed", "zone", "outlet", "socket", "channel", "head", "blade", "wheel", "layer", "compartment", "ring", "hole", "step", "bulb", "light", "cup"]);

/**
 * When the product type (or its leading modifier) starts with a count word that the supplier
 * title puts a number in front of ("4 Way Socket Extension Lead"), keep the number with it so a
 * generated title never reads "Way Socket Extension Lead".
 */
function withCountPrefix(title: string, tokens: string[]): string[] {
  if (!tokens.length) return tokens;
  const first = termKey(tokens[0]);
  for (const segment of clean(title).split(/\s*[,;|]\s*|\s+[-–—]\s+/)) {
    const toks = displayTokens(segment);
    for (let i = 1; i < toks.length; i++) {
      if (termKey(toks[i]) !== first) continue;
      const n = toks[i - 1];
      // "4 Way Socket…" → the type starts with the count word itself
      if (/^\d{1,2}$/.test(n) && COUNT_COMPOUNDS.has(first)) return [n, ...tokens];
      // "4-Way Socket…" → the hyphenated count sits just before the type
      const hyph = n.match(/^\d{1,2}-([a-z]+)$/i);
      if (hyph && COUNT_COMPOUNDS.has(termKey(hyph[1]))) return [n, ...tokens];
      return tokens;
    }
  }
  return tokens;
}

function buildTitle(style: Style, fa: FactAnalysis, facts: ProductFacts): string {
  const fixedBrand: Unit[] = fa.brand ? [{ kind: "brand", tokens: displayTokens(fa.brand), atomic: true, popularity: 1, order: -3 }] : [];
  const modelUnit: Unit[] = fa.model && fa.model.length <= 25 ? [{ kind: "model", tokens: displayTokens(fa.model), atomic: true, popularity: 0, order: -2 }] : [];
  let typeUnit: Unit[] = fa.productType ? [{ kind: "productType", tokens: withCountPrefix(facts.title, [...leadingModifier(facts.title, fa), ...displayTokens(fa.productType.text)]), atomic: false, popularity: 1, order: -1 }] : [];
  if (!typeUnit.length) {
    // No recognisable product type: fall back to the lead phrase of the product's own title.
    const lead = displayTokens(leadPhrase(facts.title, fa.brand)).filter((t) => !GENERATION_BANNED.has(termKey(t)));
    if (lead.length) typeUnit = [{ kind: "productType", tokens: lead.slice(0, 6), atomic: false, popularity: 1, order: -1 }];
  }
  const rest = [...modelUnit, ...fa.units];
  const RANKS: Record<Style, Partial<Record<UnitKind, number>>> = {
    balanced: { brand: 0, productType: 1, model: 2, descriptor: 3, feature: 4, quantity: 5, measure: 6, material: 7, compat: 8, colour: 9 },
    searchFocused: { brand: 0, productType: 1 },
    conversionFocused: { brand: 0, productType: 1, quantity: 2, measure: 3, feature: 4, descriptor: 5, material: 6, compat: 7, colour: 8, model: 9 },
    modelFirst: { brand: 0, model: 1, productType: 2, descriptor: 3, feature: 4, quantity: 5, measure: 6, material: 7, compat: 8, colour: 9 },
    compact: { brand: 0, productType: 1, model: 2, quantity: 3, measure: 4, colour: 5 },
  };
  const rankOf = (u: Unit) => RANKS[style][u.kind] ?? 2;
  switch (style) {
    case "balanced":
      return assemble([...fixedBrand, ...typeUnit], pickOrder(rest, BALANCED_PICK, true), rankOf);
    case "searchFocused": {
      const sorted = [...rest].sort((a, b) => b.popularity - a.popularity || BALANCED_PICK.indexOf(a.kind) - BALANCED_PICK.indexOf(b.kind) || a.order - b.order);
      return assemble([...fixedBrand, ...typeUnit], sorted, rankOf);
    }
    case "conversionFocused":
      return assemble([...fixedBrand, ...typeUnit], pickOrder(rest, ["quantity", "measure", "feature", "colour", "material", "compat", "model", "descriptor"]), rankOf);
    case "modelFirst":
      return assemble([...fixedBrand, ...modelUnit, ...typeUnit], pickOrder(fa.units, BALANCED_PICK, true), rankOf);
    case "compact": {
      const essentials = rest.filter((u) => u.kind === "model" || u.kind === "quantity" || u.kind === "colour" || (u.kind === "measure" && fa.attributes.some((a) => (a.kind === "size" || a.kind === "capacity") && a.titleText === u.tokens.join(" "))));
      return assemble([...fixedBrand, ...typeUnit], pickOrder(essentials, ["model", "quantity", "measure", "colour"]), rankOf, COMPACT_LIMIT);
    }
  }
}

// ---------------------------------------------------------------------------
// Title scoring
// ---------------------------------------------------------------------------

interface Part {
  w: number;
  v: number;
}

function containsAll(titleKeys: Set<string>, keys: string[]): boolean {
  const ks = keys.filter((k) => isUniqKey(k) && !STOPWORDS.has(k));
  return ks.length > 0 && ks.every((k) => titleKeys.has(k));
}

/** A measurement is present when its number appears (12.5" ≈ 12.5 inch ≈ 12.5in). */
function attributePresent(a: Attribute, titleKeys: Set<string>, titleLower: string): boolean {
  if (a.kind === "quantity") {
    const n = a.value.match(/\d+/)?.[0];
    if (n && new RegExp(`(^|\\D)${n}(\\D|$)`).test(titleLower)) return true;
    return containsAll(titleKeys, keysOf(a.titleText));
  }
  if (["size", "capacity", "battery", "length", "height", "width"].includes(a.kind)) {
    const n = a.value.match(/\d+(?:[.,]\d+)?/)?.[0];
    if (n) return new RegExp(`(^|[^\\d.])${escapeRe(n)}([^\\d]|$)`).test(titleLower);
  }
  return containsAll(titleKeys, keysOf(a.kind === "compat" ? a.value : a.titleText));
}

function analyseFactsFor(facts: ProductFacts, market: MarketContext | null): FactAnalysis {
  return analyseFacts(facts, new Map(marketTermPopularity(market).map((p) => [p.term, p.share])));
}

function titleIssues(title: string, fa: FactAnalysis, market: MarketContext | null) {
  const tokens = displayTokens(title);
  const counts = new Map<string, number>();
  for (const t of tokens) {
    const k = termKey(t);
    if (!isUniqKey(k) || STOPWORDS.has(k)) continue;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const repeated = [...counts].filter(([, c]) => c > 1).map(([k]) => k);
  const shouting = tokens.filter((t) => {
    const letters = t.replace(/[^a-z]/gi, "");
    return letters.length >= 4 && letters === letters.toUpperCase() && !/\d/.test(t) && !fa.upperTokens.has(t);
  });
  const spam = SPAM_PATTERNS.filter((p) => p.re.test(title)).map((p) => p.label);
  const popular = new Set(marketTermPopularity(market).filter((p) => p.share >= 0.2).map((p) => p.term));
  const unsupported = [...new Set(tokens.map(termKey))].filter((k) => isUniqKey(k) && !STOPWORDS.has(k) && k.length > 1 && !fa.corpusKeys.has(k) && !/^\d+([.,]\d+)?$/.test(k));
  const copiedPopular = unsupported.filter((k) => popular.has(k));
  return { tokens, repeated, shouting, spam, unsupported, copiedPopular };
}

/** TITLE SCORE: length use, brand / product type / model / key attributes, front-loading, and no stuffing, spam or capitals. */
export function scoreTitle(title: string, facts: ProductFacts, market: MarketContext | null): ExplainedScore {
  return scoreTitleWith(title, facts, market, analyseFactsFor(facts, market));
}

function scoreTitleWith(title: string, facts: ProductFacts, market: MarketContext | null, fa: FactAnalysis): ExplainedScore {
  const t = clean(title);
  const base = { key: "title", label: "Title score", direction: "higher-better" as const };
  if (!t) return { ...base, score: null, summary: "Enter a title to score it.", reasons: [], confidence: insufficient("No title to score") };
  const reasons: Reason[] = [];
  const parts: Part[] = [];
  const len = t.length;
  const lower = t.toLowerCase();
  const titleKeys = new Set(displayTokens(t).map(termKey));

  // Length use
  if (len > EBAY_TITLE_LIMIT) {
    parts.push({ w: 0.2, v: 0 });
    reasons.push({ label: "Length", detail: `${len} characters — over eBay's ${EBAY_TITLE_LIMIT}-character limit, so it can't be published as is`, impact: "negative", weight: 0.2 });
  } else if (len >= 65) {
    parts.push({ w: 0.2, v: 1 });
    reasons.push({ label: "Length", detail: `Uses ${len} of ${EBAY_TITLE_LIMIT} characters`, impact: "positive", weight: 0.2 });
  } else if (len >= 50) {
    parts.push({ w: 0.2, v: 0.7 });
    reasons.push({ label: "Length", detail: `Uses ${len} of ${EBAY_TITLE_LIMIT} characters — room for more relevant detail`, impact: "neutral", weight: 0.2 });
  } else {
    parts.push({ w: 0.2, v: len >= 30 ? 0.4 : 0.15 });
    reasons.push({ label: "Length", detail: `Only ${len} of ${EBAY_TITLE_LIMIT} characters — buyers search on words you're not using`, impact: "negative", weight: 0.2 });
  }

  // Brand
  if (fa.brand) {
    const has = containsAll(titleKeys, keysOf(fa.brand));
    parts.push({ w: 0.15, v: has ? 1 : 0 });
    reasons.push({ label: "Brand", detail: has ? `"${fa.brand}" included` : `"${fa.brand}" missing — many buyers search by brand`, impact: has ? "positive" : "negative", weight: 0.15 });
  } else {
    reasons.push({ label: "Brand", detail: "No brand in your product data — not scored", impact: "neutral" });
  }

  // Product type
  if (fa.productType) {
    const ks = fa.productType.keys.filter((k) => !STOPWORDS.has(k));
    const hit = ks.filter((k) => titleKeys.has(k)).length;
    const headHit = titleKeys.has(fa.productType.headKey);
    const v = ks.length ? (headHit ? 0.5 + (0.5 * hit) / ks.length : (0.3 * hit) / ks.length) : 0;
    parts.push({ w: 0.2, v });
    reasons.push({
      label: "Product type",
      detail: headHit ? (hit === ks.length ? `"${fa.productType.text}" included` : `Partly included ("${fa.productType.text}")`) : `"${fa.productType.text}" missing — say what the item is`,
      impact: headHit ? (hit === ks.length ? "positive" : "neutral") : "negative",
      weight: 0.2,
    });
  } else {
    reasons.push({ label: "Product type", detail: "Couldn't identify the product type from your product data — not scored", impact: "neutral" });
  }

  // Model / MPN
  if (fa.model) {
    const has = containsAll(titleKeys, keysOf(fa.model)) || lower.includes(fa.model.toLowerCase());
    parts.push({ w: 0.1, v: has ? 1 : 0 });
    reasons.push({ label: "Model / MPN", detail: has ? `${fa.model} included` : `${fa.model} missing — buyers searching by model won't find you`, impact: has ? "positive" : "negative", weight: 0.1 });
  }

  // Key attributes
  const keyAttrs = fa.attributes.filter((a) => a.kind !== "compat" || a.value.length <= 30);
  if (keyAttrs.length) {
    const missing = keyAttrs.filter((a) => !attributePresent(a, titleKeys, lower));
    const v = (keyAttrs.length - missing.length) / keyAttrs.length;
    parts.push({ w: 0.15, v });
    reasons.push({
      label: "Key attributes",
      detail: missing.length ? `Missing: ${missing.map((a) => `${a.label.toLowerCase()} (${a.value})`).join(", ")}` : `All ${keyAttrs.length} key attributes included`,
      impact: missing.length === 0 ? "positive" : v >= 0.5 ? "neutral" : "negative",
      weight: 0.15,
    });
  }

  // Front-loading
  const front = displayTokens(t.slice(0, FRONT_LOAD_CHARS)).map(termKey);
  const frontSet = new Set(front);
  const frontChecks: Array<[string, boolean]> = [];
  if (fa.brand) frontChecks.push(["brand", keysOf(fa.brand).every((k) => frontSet.has(k))]);
  if (fa.productType) frontChecks.push(["product type", frontSet.has(fa.productType.headKey)]);
  if (frontChecks.length) {
    const ok = frontChecks.filter(([, v]) => v);
    parts.push({ w: 0.1, v: ok.length / frontChecks.length });
    const missing = frontChecks.filter(([, v]) => !v).map(([k]) => k);
    reasons.push({
      label: "Front-loading",
      detail: missing.length ? `Move the ${missing.join(" and ")} into the first ${FRONT_LOAD_CHARS} characters — that's what shows in mobile results` : `Brand and product type in the first ${FRONT_LOAD_CHARS} characters`,
      impact: missing.length ? "negative" : "positive",
      weight: 0.1,
    });
  }

  // Cleanliness
  const issues = titleIssues(t, fa, market);
  const cleanTitle = !issues.repeated.length && !issues.shouting.length && !issues.spam.length;
  parts.push({ w: 0.1, v: cleanTitle ? 1 : 0 });
  if (cleanTitle) reasons.push({ label: "No stuffing or spam", detail: "No repeated words, capitals shouting or spammy terms", impact: "positive", weight: 0.1 });

  const total = parts.reduce((s, p) => s + p.w, 0);
  let score = total > 0 ? (100 * parts.reduce((s, p) => s + p.w * p.v, 0)) / total : 0;
  if (issues.repeated.length) {
    score -= Math.min(24, issues.repeated.length * 6);
    reasons.push({ label: "Repeated words", detail: `${issues.repeated.join(", ")} — repeating words looks like keyword stuffing and wastes characters`, impact: "negative" });
  }
  if (issues.spam.length) {
    score -= Math.min(30, issues.spam.length * 12);
    reasons.push({ label: "Spammy terms", detail: `Remove ${issues.spam.join(", ")}`, impact: "negative" });
  }
  if (issues.shouting.length) {
    score -= Math.min(16, issues.shouting.length * 4);
    reasons.push({ label: "Capitals", detail: `${issues.shouting.slice(0, 5).join(", ")} in capitals reads as shouting`, impact: "negative" });
  }
  if (issues.unsupported.length) {
    score -= Math.min(15, issues.unsupported.length * 3);
    const copied = issues.copiedPopular.length ? ` (${issues.copiedPopular.join(", ")} appear in competitor titles but not in your product data)` : "";
    reasons.push({ label: "Unsupported words", detail: `${issues.unsupported.slice(0, 8).join(", ")} not found in your product data — only keep them if they're accurate${copied}`, impact: "negative" });
  }
  if (len > EBAY_TITLE_LIMIT) score = Math.min(score, 40);
  score = Math.round(clamp(score, 0, 100));

  const knownSignals = [fa.brand, fa.productType, fa.model].filter(Boolean).length + Math.min(2, fa.attributes.length);
  const confidence = computeConfidence({ freshnessHours: null, supportingPoints: knownSignals, pointsForFullSupport: 5, providerReliability: providerReliability(facts.source) });
  const summary =
    len > EBAY_TITLE_LIMIT
      ? `Over the ${EBAY_TITLE_LIMIT}-character limit — shorten it.`
      : score >= 80
        ? "Strong title: clear, specific and clean."
        : score >= 60
          ? "Good title with room to improve."
          : score >= 40
            ? "Weak title — key information missing or issues to fix."
            : "Poor title — rewrite using the suggestions.";
  return { ...base, score, summary, reasons, confidence };
}

// ---------------------------------------------------------------------------
// Search relevance
// ---------------------------------------------------------------------------

/** SEARCH RELEVANCE: coverage of popular market terms the product data supports; penalises unsupported terms. */
export function scoreSearchRelevance(title: string, facts: ProductFacts, market: MarketContext | null): ExplainedScore {
  return searchRelevanceWith(title, facts, market, analyseFactsFor(facts, market));
}

function searchRelevanceWith(title: string, facts: ProductFacts, market: MarketContext | null, fa: FactAnalysis): ExplainedScore {
  const base = { key: "searchRelevance", label: "Search relevance", direction: "higher-better" as const };
  const pop = marketTermPopularity(market);
  if (!market || !pop.length) {
    return { ...base, score: null, summary: "INSUFFICIENT DATA — no competitor titles to measure which terms buyers see most.", reasons: [], confidence: insufficient("No competitor titles") };
  }
  const t = clean(title);
  if (!t) return { ...base, score: null, summary: "Enter a title to score it.", reasons: [], confidence: insufficient("No title to score") };
  const titleKeys = new Set(displayTokens(t).map(termKey));
  const titles = market.competitorTitles.filter(present).length;
  const threshold = titles >= 3 ? 0.3 : 0.5;
  const popular = pop.filter((p) => p.share >= threshold && !/^\d+([.,]\d+)?$/.test(p.term));
  const supported = popular.filter((p) => fa.corpusKeys.has(p.term));
  const unsupportedPopular = popular.filter((p) => !fa.corpusKeys.has(p.term));
  const reasons: Reason[] = [];
  const confidence = computeConfidence({ freshnessHours: null, supportingPoints: titles, pointsForFullSupport: 8, providerReliability: marketReliability(market) });
  if (!supported.length) {
    return {
      ...base,
      score: null,
      summary: "INSUFFICIENT DATA — none of the popular competitor terms are backed by your product data.",
      reasons: unsupportedPopular.length
        ? [{ label: "Popular terms not in your data", detail: `${unsupportedPopular.slice(0, 8).map((p) => p.term).join(", ")} — never added unless your product data supports them`, impact: "neutral" }]
        : [],
      confidence,
    };
  }
  const weight = supported.reduce((s, p) => s + p.share, 0);
  const covered = supported.filter((p) => titleKeys.has(p.term));
  const missing = supported.filter((p) => !titleKeys.has(p.term));
  let score = weight > 0 ? (100 * covered.reduce((s, p) => s + p.share, 0)) / weight : 0;
  reasons.push({
    label: "Popular terms covered",
    detail: `${covered.length} of ${supported.length} popular terms your product data supports${covered.length ? ` (${covered.slice(0, 8).map((p) => `${p.term} ${pctText(p.share)}`).join(", ")})` : ""}`,
    impact: covered.length === supported.length ? "positive" : covered.length >= supported.length / 2 ? "neutral" : "negative",
    weight: 1,
  });
  if (missing.length) reasons.push({ label: "Supported terms missing", detail: `${missing.slice(0, 8).map((p) => `${p.term} (in ${pctText(p.share)} of competitor titles)`).join(", ")}`, impact: "negative" });
  const issues = titleIssues(t, fa, market);
  if (issues.unsupported.length) {
    score -= Math.min(25, issues.unsupported.length * 5);
    reasons.push({ label: "Irrelevant or unsupported terms", detail: `${issues.unsupported.slice(0, 8).join(", ")} aren't in your product data`, impact: "negative" });
  }
  if (unsupportedPopular.length) reasons.push({ label: "Popular terms not in your data", detail: `${unsupportedPopular.slice(0, 6).map((p) => p.term).join(", ")} — left out because your product data doesn't support them`, impact: "neutral" });
  score = Math.round(clamp(score, 0, 100));
  const summary = score >= 80 ? "Covers the search terms buyers see most that fit this product." : score >= 50 ? "Covers some popular terms — add the supported ones that are missing." : "Misses most popular terms your product data supports.";
  return { ...base, score, summary, reasons, confidence };
}

// ---------------------------------------------------------------------------
// Description, bullets, specifics
// ---------------------------------------------------------------------------

export const LISTING_PLACEHOLDERS = {
  dispatch: "[Add your dispatch time]",
  postage: "[Add your postage service — tracked if possible]",
  location: "[Add where the item ships from]",
  returns: "[Add your returns policy]",
  condition: "[Add the item condition]",
  description: "[Add a short description of the item]",
} as const;

export function buildBullets(facts: ProductFacts): string[] {
  const cleaned = (facts.features ?? []).map((f) => trimToWords(sentenceCase(f), 180)).filter((f) => f.length > 1 && !SPAM_PATTERNS.some((p) => p.re.test(f)));
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const unique: string[] = [];
  for (const b of cleaned) if (!unique.some((u) => norm(u) === norm(b))) unique.push(b);
  // Drop a bullet whose text is wholly contained in a longer one.
  const out = unique.filter((b) => !unique.some((o) => o !== b && norm(o).length > norm(b).length && ` ${norm(o)} `.includes(` ${norm(b)} `)));
  if (out.length < 3) {
    // Few features: add factual specification bullets (never invented).
    for (const [k, v] of usableSpecs(facts)) {
      if (out.length >= 5) break;
      const line = `${sentenceCase(k)}: ${clean(v)}`;
      if (!out.some((o) => norm(o).includes(norm(v)))) out.push(trimToWords(line, 180));
    }
  }
  return out;
}

function specTable(facts: ProductFacts, fa: FactAnalysis): Array<{ name: string; value: string }> {
  const rows: Array<{ name: string; value: string }> = [];
  const has = (name: string) => rows.some((r) => normName(r.name) === normName(name) || canonicalSpecific(r.name) === canonicalSpecific(name));
  const push = (name: string, value: string | null | undefined) => {
    if (present(value) && !has(name)) rows.push({ name, value: clean(value) });
  };
  push("Brand", fa.brand);
  push("Model", present(facts.model) ? facts.model : null);
  push("MPN", present(facts.mpn) && clean(facts.mpn) !== clean(facts.model) ? facts.mpn : null);
  push(gtinName(facts.gtin), facts.gtin);
  push("Colour", facts.colour);
  push("Size", facts.size);
  push("Material", facts.material);
  for (const [k, v] of usableSpecs(facts)) push(sentenceCase(k), v);
  return rows;
}

const INCLUDED_RE = /\b(included|includes|comes with|in the box|supplied with|box contains|package contains)\b/i;
const CARE_RE = /\b(machine washable|hand wash|wipe clean|dishwasher[\s-]safe|washable|tumble dry|do not|care|cleaning)\b/i;

function buildDescription(facts: ProductFacts, fa: FactAnalysis, bullets: string[]): ListingStudioOutput["description"] {
  const sections: Array<{ heading: string; body: string }> = [];
  const placeholders: string[] = [];
  const name = clean([fa.brand, fa.productType?.text].filter(Boolean).join(" "));
  const overview: string[] = [];
  if (name) overview.push(`${name}${fa.model ? ` (model ${fa.model})` : ""}.`);
  else if (present(facts.title)) overview.push(`${trimToWords(clean(facts.title), 120)}.`);
  const details = fa.attributes.filter((a) => a.kind !== "compat").map((a) => `${sentenceCase(a.label)}: ${a.value}`);
  const compat = fa.attributes.find((a) => a.kind === "compat");
  if (details.length) overview.push(`${details.join(" · ")}.`);
  if (compat) overview.push(`Compatibility: ${compat.value}.`);
  const highlights = fa.shortFeatures.slice(0, 3).map((f, i) => (i === 0 ? f : f[0] && f.slice(0, 2) !== f.slice(0, 2).toUpperCase() ? f[0].toLowerCase() + f.slice(1) : f));
  if (highlights.length) overview.push(`Highlights: ${highlights.length > 1 ? `${highlights.slice(0, -1).join(", ")} and ${highlights[highlights.length - 1]}` : highlights[0]}.`);
  if (!overview.length) {
    overview.push(LISTING_PLACEHOLDERS.description);
    placeholders.push(LISTING_PLACEHOLDERS.description);
  }
  sections.push({ heading: "Overview", body: overview.join(" ") });
  if (bullets.length) sections.push({ heading: "Key features", body: bullets.map((b) => `• ${b}`).join("\n") });
  const table = specTable(facts, fa);
  if (table.length) sections.push({ heading: "Specifications", body: table.map((r) => `${r.name}: ${r.value}`).join("\n") });

  const boxSpec = usableSpecs(facts).filter(([k]) => /(in the box|box contents|package contents|package includes|included components|what'?s included|contents)/i.test(k));
  const boxLines = [...boxSpec.flatMap(([, v]) => v.split(/[;,]\s*/)).map(sentenceCase), ...(facts.features ?? []).filter((f) => INCLUDED_RE.test(f)).map(sentenceCase)].filter(Boolean);
  if (boxLines.length) sections.push({ heading: "What's in the box", body: [...new Set(boxLines)].map((l) => `• ${l}`).join("\n") });

  const careSpec = usableSpecs(facts).filter(([k]) => /(care|washing|cleaning|instructions|usage|how to use)/i.test(k));
  const careLines = [...careSpec.map(([k, v]) => `${sentenceCase(k)}: ${clean(v)}`), ...(facts.features ?? []).filter((f) => CARE_RE.test(f)).map(sentenceCase)].filter(Boolean);
  if (careLines.length) sections.push({ heading: "Care and use", body: [...new Set(careLines)].map((l) => `• ${l}`).join("\n") });

  const sellerLines = [
    `Condition: ${LISTING_PLACEHOLDERS.condition}`,
    `Dispatch: ${LISTING_PLACEHOLDERS.dispatch}`,
    `Postage: ${LISTING_PLACEHOLDERS.postage}`,
    `Item location: ${LISTING_PLACEHOLDERS.location}`,
    `Returns: ${LISTING_PLACEHOLDERS.returns}`,
  ];
  placeholders.push(LISTING_PLACEHOLDERS.condition, LISTING_PLACEHOLDERS.dispatch, LISTING_PLACEHOLDERS.postage, LISTING_PLACEHOLDERS.location, LISTING_PLACEHOLDERS.returns);
  sections.push({ heading: "Postage and returns", body: sellerLines.join("\n") });
  return { sections, text: `${facts.source === "user" ? "USER-SUPPLIED DETAILS" : "KNOWN FACTS"}\n${sections.filter((s) => s.heading !== "Postage and returns").map((s) => `${s.heading}\n${s.body}`).join("\n\n")}\n\nUSER-SUPPLIED DETAILS\nConfirm your condition, dispatch, postage and returns policy below.\n\nUNAVAILABLE DETAILS - CONFIRM BEFORE PUBLISHING\n${sellerLines.join("\n")}`, placeholders, specTable: table };
}

export const CATEGORY_TEMPLATES: Record<CategoryTemplateId, { label: string; specifics: string[] }> = {
  electronics: { label: "Electronics", specifics: ["Brand", "Model", "MPN", "EAN", "Type", "Colour", "Features", "Power Source", "Connectivity", "Compatible Brand", "Item Weight", "Dimensions"] },
  home_garden: { label: "Home & garden", specifics: ["Brand", "Type", "Colour", "Material", "Dimensions", "Item Weight", "Features", "Room", "Style", "Model", "MPN", "EAN"] },
  clothing_shoes: { label: "Clothing & shoes", specifics: ["Brand", "Type", "Department", "Size", "Colour", "Material", "Style", "Fit", "Pattern", "EAN"] },
  toys: { label: "Toys & games", specifics: ["Brand", "Type", "Recommended Age Range", "Material", "Colour", "Character", "Number of Pieces", "Model", "EAN"] },
  health_beauty: { label: "Health & beauty", specifics: ["Brand", "Type", "Volume", "Formulation", "Skin Type", "Features", "Ingredients", "Item Weight", "EAN"] },
  generic: { label: "General", specifics: ["Brand", "Type", "Model", "MPN", "EAN", "Colour", "Material", "Features", "Dimensions", "Item Weight"] },
};

const SPECIFIC_ALIASES: Record<string, string[]> = {
  Brand: ["brand", "manufacturer"],
  Model: ["model", "model number", "model name", "model no"],
  MPN: ["mpn", "manufacturer part number", "part number"],
  EAN: ["ean", "gtin", "upc", "isbn", "barcode"],
  Colour: ["colour", "color", "main colour", "main color"],
  Size: ["size"],
  Material: ["material", "main material", "fabric"],
  Type: ["type", "product type", "item type"],
  Features: ["features", "feature", "key features"],
  "Power Source": ["power source", "power supply", "power"],
  Volume: ["volume", "capacity"],
  Dimensions: ["dimensions", "item dimensions", "product dimensions", "dimension", "size dimensions"],
  "Item Weight": ["item weight", "weight", "product weight", "net weight"],
  Connectivity: ["connectivity", "connection", "interface"],
  "Compatible Brand": ["compatible brand", "compatibility", "compatible with", "compatible model"],
  "Number in Pack": ["number in pack", "pack size", "pack quantity", "quantity", "number of items", "unit quantity", "unit count"],
  "Item Length": ["item length", "length"],
  "Item Height": ["item height", "height"],
  "Item Width": ["item width", "width"],
  "Battery Capacity": ["battery capacity", "battery"],
  "Number of Pieces": ["number of pieces", "pieces"],
  "Recommended Age Range": ["recommended age range", "age range", "age level", "recommended age"],
};

const normName = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function canonicalSpecific(name: string): string {
  const n = normName(name);
  for (const [canon, aliases] of Object.entries(SPECIFIC_ALIASES)) if (normName(canon) === n || aliases.includes(n)) return canon;
  return name
    .trim()
    .split(/\s+/)
    .map((w) => (w.length > 2 || /^[a-z]/i.test(w) ? titleWord(w.toLowerCase()) : w))
    .join(" ");
}

function gtinName(gtin: string | null | undefined): string {
  const digits = (gtin ?? "").replace(/\D/g, "");
  if (digits.length === 12) return "UPC";
  if (digits.length === 14) return "GTIN";
  if (digits.length === 10 || (digits.length === 13 && /^97[89]/.test(digits) && false)) return "ISBN";
  return "EAN";
}

const dimensionLike = (v: string) => /\d\s*(x|×)\s*\d/i.test(v);

function competitorAspectShares(market: MarketContext | null): Map<string, number> {
  const lists = (market?.competitorAspectKeys ?? []).filter((l) => Array.isArray(l));
  const shares = new Map<string, number>();
  if (lists.length < 2 || !lists.some((l) => l.length > 0)) return shares;
  for (const l of lists) for (const name of new Set(l.filter(present).map(canonicalSpecific))) shares.set(name, (shares.get(name) ?? 0) + 1);
  for (const [k, c] of shares) shares.set(k, c / lists.length);
  return shares;
}

function buildItemSpecifics(facts: ProductFacts, fa: FactAnalysis, market: MarketContext | null): ItemSpecificSuggestion[] {
  const filled = new Map<string, { name: string; value: string }>();
  const put = (canon: string, value: string | null | undefined, displayName = canon) => {
    if (!present(value) || NO_VALUE.test(clean(value)) || filled.has(canon)) return;
    filled.set(canon, { name: displayName, value: clean(value) });
  };
  put("Brand", fa.brand);
  put("Model", present(facts.model) ? facts.model : specEntry(facts.specs ?? {}, ["Model", "Model number", "Model name"])?.value);
  put("MPN", present(facts.mpn) ? facts.mpn : specEntry(facts.specs ?? {}, ["MPN", "Manufacturer part number"])?.value);
  put("EAN", facts.gtin, gtinName(facts.gtin));
  put("Colour", facts.colour);
  put("Size", facts.size);
  put("Material", facts.material);
  if (fa.productType?.confident) put("Type", fa.productType.text);
  if (fa.shortFeatures.length) {
    const joined: string[] = [];
    for (const f of fa.shortFeatures) if ([...joined, f].join(", ").length <= 65) joined.push(f);
    put("Features", joined.join(", "));
  }
  for (const [k, v] of usableSpecs(facts)) {
    const canon = canonicalSpecific(k);
    put(canon, v);
  }
  if (!filled.has("Dimensions") && present(facts.size) && dimensionLike(facts.size)) put("Dimensions", facts.size);
  if (fa.category === "health_beauty" && !filled.has("Volume")) put("Volume", specEntry(facts.specs ?? {}, ["Capacity"])?.value);

  const shares = competitorAspectShares(market);
  const common = (canon: string) => (shares.get(canon) ?? 0) >= 0.5;
  const template = CATEGORY_TEMPLATES[fa.category].specifics;
  const out: ItemSpecificSuggestion[] = [];
  const seen = new Set<string>();
  for (const canon of template) {
    const f = filled.get(canon);
    out.push({ name: f?.name ?? canon, value: f?.value ?? null, origin: f ? "product data" : "missing", commonlyFilledByCompetitors: common(canon) });
    seen.add(canon);
  }
  for (const [canon, f] of filled) {
    if (seen.has(canon)) continue;
    out.push({ name: f.name, value: f.value, origin: "product data", commonlyFilledByCompetitors: common(canon) });
    seen.add(canon);
  }
  for (const [canon, share] of [...shares].sort((a, b) => b[1] - a[1])) {
    if (seen.has(canon) || share < 0.5) continue;
    out.push({ name: canon, value: null, origin: "missing", commonlyFilledByCompetitors: true });
    seen.add(canon);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Pricing, postage, returns
// ---------------------------------------------------------------------------

export function recommendPricing(market: MarketContext | null, draft?: ListingDraft | null): PricingRecommendation {
  const currency = market?.currency ?? draft?.currency ?? "GBP";
  const minViable = positive(market?.minViablePrice);
  const breakEven = positive(market?.breakEvenPrice);
  const lowest = positive(market?.lowestPrice);
  const medianP = positive(market?.medianPrice);
  const base = { minViablePrice: minViable, breakEvenPrice: breakEven, lowestPrice: lowest, medianPrice: medianP, currency };
  const money = (n: number) => formatMoney(n, currency);
  const reasons: Reason[] = [];
  const warnings: string[] = [];
  const insufficientResult = (summary: string, why: string): PricingRecommendation => ({
    ...base,
    status: "INSUFFICIENT_DATA",
    statusLabel: "INSUFFICIENT DATA",
    band: null,
    recommendedPrice: null,
    summary,
    reasons,
    warnings,
    confidence: insufficient(why),
  });
  if (!market) return insufficientResult("INSUFFICIENT DATA — no market analysis for this product.", "No market data");

  const floor = minViable ?? breakEven;
  if (minViable !== null) reasons.push({ label: "Minimum viable price", detail: `${money(minViable)} meets your minimum profit and margin`, impact: "neutral" });
  else if (breakEven !== null) reasons.push({ label: "Break-even price", detail: `${money(breakEven)} — your minimum profit/margin target isn't known, so this is the floor`, impact: "neutral" });
  if (medianP !== null) reasons.push({ label: "Competitor median", detail: `${money(medianP)} across ${plural(market.competitorCount, "matched competitor")}`, impact: "neutral" });
  if (lowest !== null) reasons.push({ label: "Lowest competitor", detail: money(lowest), impact: "neutral" });

  const userPrice = positive(draft?.price);
  const checkUserPrice = () => {
    if (userPrice === null) return;
    if (breakEven !== null && userPrice < breakEven) warnings.push(`Your price ${money(userPrice)} is below break-even (${money(breakEven)}) — you'd lose money on each sale.`);
    else if (minViable !== null && userPrice < minViable) warnings.push(`Your price ${money(userPrice)} is below your minimum viable price (${money(minViable)}).`);
    if (medianP !== null && userPrice > medianP * 1.15) warnings.push(`Your price ${money(userPrice)} is more than 15% above the competitor median (${money(medianP)}) — expect slower sales unless your listing clearly offers more.`);
  };

  if (floor === null) {
    checkUserPrice();
    const range = lowest !== null && medianP !== null ? ` Competitors sit from ${money(lowest)} (lowest) to ${money(medianP)} (median).` : medianP !== null ? ` Competitor median is ${money(medianP)}.` : "";
    return insufficientResult(`INSUFFICIENT DATA — supplier cost unknown, so profitability can't be checked.${range}`, "Supplier cost / break-even unknown");
  }
  if (medianP === null) {
    checkUserPrice();
    return insufficientResult(`INSUFFICIENT DATA — no competitor prices. Price at or above your ${minViable !== null ? "minimum viable price" : "break-even price"} of ${money(floor)}.`, "No competitor prices");
  }

  const confidence = computeConfidence({ freshnessHours: null, supportingPoints: market.competitorCount, pointsForFullSupport: 8, providerReliability: marketReliability(market) });
  checkUserPrice();
  if (medianP < floor) {
    const belowBreakEven = breakEven !== null && medianP < breakEven;
    warnings.unshift(
      `The market price (${money(medianP)} median) is below your ${minViable !== null ? "minimum viable price" : "break-even price"} (${money(floor)}).${belowBreakEven ? " At the market price you would lose money on each sale." : " Selling at the market price would miss your profit or margin targets."}`,
    );
    reasons.push({ label: "Market below your minimum", detail: `Median ${money(medianP)} vs your minimum ${money(floor)}`, impact: "negative" });
    return {
      ...base,
      status: "BELOW_MIN_VIABLE",
      statusLabel: "MARKET PRICE BELOW YOUR MINIMUM",
      band: null,
      recommendedPrice: null,
      summary: `Competitors sell below your minimum viable price — you can't match the market and hit your targets. Lower your costs or skip this product.`,
      reasons,
      warnings,
      confidence,
    };
  }
  const low = round2(Math.max(floor, lowest ?? floor));
  const high = round2(medianP);
  const recommended = round2(low + (high - low) / 2);
  const headroom = (medianP - floor) / medianP;
  if (lowest !== null && lowest < floor) {
    warnings.push(`The lowest competitor (${money(lowest)}) is below your minimum (${money(floor)}) — you won't win on price alone; compete on listing quality, postage and returns.`);
    reasons.push({ label: "Undercut risk", detail: `Lowest competitor ${money(lowest)} is under your minimum`, impact: "negative" });
  }
  const tight = headroom < 0.05;
  reasons.push({ label: "Headroom", detail: `${pctText(clamp01(headroom))} between your minimum and the competitor median`, impact: tight ? "negative" : headroom >= 0.15 ? "positive" : "neutral" });
  return {
    ...base,
    status: tight ? "TIGHT" : "RECOMMENDED",
    statusLabel: tight ? "TIGHT — LITTLE HEADROOM" : "RECOMMENDED PRICE BAND",
    band: { low, high },
    recommendedPrice: recommended,
    summary: tight
      ? `Only ${money(medianP - floor)} of headroom between your minimum (${money(floor)}) and the median (${money(medianP)}) — price carefully.`
      : `Price between ${money(low)} and ${money(high)}; around ${money(recommended)} keeps you competitive and above your minimum.`,
    reasons,
    warnings,
    confidence,
  };
}

function weightSpec(facts: ProductFacts) {
  return specEntry(facts.specs ?? {}, ["Item weight", "Weight", "Product weight", "Net weight", "Package weight"]);
}
function dimensionsSpec(facts: ProductFacts) {
  return specEntry(facts.specs ?? {}, ["Dimensions", "Item dimensions", "Product dimensions", "Package dimensions"]);
}

function isUkCountry(code: string | null | undefined): boolean | null {
  if (!present(code)) return null;
  return ["GB", "UK"].includes(clean(code).toUpperCase());
}

function buildPostage(facts: ProductFacts, market: MarketContext | null, draft: ListingDraft | null | undefined): string[] {
  const out: string[] = [];
  const free = finite(market?.freeShippingPct);
  if (free !== null) {
    const pct = Math.round(clamp(free, 0, 100));
    out.push(
      pct >= 50
        ? `${pct}% of matched competitors offer free postage — buyers compare the total cost, so consider building postage into your price.`
        : `Only ${pct}% of matched competitors offer free postage — free postage could help you stand out if your margin allows it.`,
    );
  } else {
    out.push("Free-postage share among competitors is unknown — check a few competitor listings before choosing.");
  }
  const uk = isUkCountry(draft?.itemLocationCountry);
  if (uk === false) out.push("You ship from outside the UK: use a tracked international service and show realistic delivery estimates, including any customs time.");
  else out.push(`Use a tracked service${uk === true ? " (e.g. Royal Mail Tracked 24/48 or a tracked courier)" : ""} — it protects you in "item not received" cases and buyers trust it.`);
  const w = weightSpec(facts);
  out.push(w ? `Item weight from your product data: ${w.value} — weigh it packed before choosing a service.` : "Item weight isn't in your product data — weigh the packed item before choosing a service (don't guess).");
  const d = dimensionsSpec(facts);
  if (d) out.push(`Dimensions from your product data: ${d.value} — check they fit your chosen parcel size.`);
  else if (present(facts.size) && dimensionLike(facts.size)) out.push(`Size from your product data: ${clean(facts.size)} — measure the packed item to pick the right parcel size.`);
  else out.push("Packed dimensions aren't in your product data — measure the parcel to pick the right size band.");
  const postage = finite(draft?.postagePrice);
  if (postage === 0) out.push("You're offering free postage — make sure its cost is included in your price.");
  const dispatch = finite(draft?.dispatchDays);
  if (dispatch !== null && dispatch > 3) out.push(`Dispatch in ${plural(dispatch, "day")} is slower than many UK buyers expect — state it clearly.`);
  return out;
}

function buildReturns(draft: ListingDraft | null | undefined): string[] {
  const out = [
    "Under the Consumer Contracts Regulations, buyers can usually cancel most online purchases from a business seller within 14 days of receiving the item — whatever your returns setting says.",
    "Faulty or not-as-described items can be returned under the Consumer Rights Act 2015 regardless of your policy.",
    "A clear, buyer-friendly returns policy (for example 30 days) builds trust — but only promise what you can honour, including who pays return postage.",
  ];
  if (draft?.returnsAccepted === false) out.push("Your listing doesn't accept returns — as a business seller you must still honour the 14-day cancellation right.");
  const win = finite(draft?.returnWindowDays);
  if (draft?.returnsAccepted && win !== null && win < 14) out.push(`A ${plural(win, "day")} return window is shorter than the 14-day cancellation period business sellers must allow.`);
  if (draft?.freeReturns) out.push("You offer free returns — make sure the cost is in your margin.");
  return out;
}

// ---------------------------------------------------------------------------
// Completeness and readability
// ---------------------------------------------------------------------------

function scoreCompleteness(facts: ProductFacts, fa: FactAnalysis, specifics: ItemSpecificSuggestion[], description: { sections: number; text: string | null; isDraft: boolean }, draft: ListingDraft | null | undefined): ExplainedScore {
  const reasons: Reason[] = [];
  const parts: Part[] = [];
  const template = CATEGORY_TEMPLATES[fa.category].specifics;
  const draftNames = new Set(Object.entries(draft?.itemSpecifics ?? {}).filter(([, v]) => present(v)).map(([k]) => canonicalSpecific(k)));
  const filledCanon = new Set(specifics.filter((s) => s.origin === "product data").map((s) => canonicalSpecific(s.name)));
  const filledTemplate = template.filter((n) => filledCanon.has(n) || draftNames.has(n));
  const coverage = filledTemplate.length / template.length;
  parts.push({ w: 0.4, v: coverage });
  const missingTemplate = template.filter((n) => !filledTemplate.includes(n));
  reasons.push({
    label: "Item specifics",
    detail: `${filledTemplate.length} of ${template.length} commonly expected ${CATEGORY_TEMPLATES[fa.category].label.toLowerCase()} specifics filled${missingTemplate.length ? ` — missing ${missingTemplate.join(", ")}` : ""}`,
    impact: coverage >= 0.8 ? "positive" : coverage >= 0.5 ? "neutral" : "negative",
    weight: 0.4,
  });
  const competitorMissing = specifics.filter((s) => s.origin === "missing" && s.commonlyFilledByCompetitors && !draftNames.has(canonicalSpecific(s.name)));
  if (competitorMissing.length) reasons.push({ label: "Competitors fill more", detail: `Most competitors fill ${competitorMissing.map((s) => s.name).join(", ")}`, impact: "negative" });

  const gtin = present(facts.gtin) || [...draftNames].includes("EAN");
  parts.push({ w: 0.15, v: gtin ? 1 : 0 });
  reasons.push({ label: "EAN / GTIN", detail: gtin ? "Barcode present" : "No barcode — add the EAN if the product has one", impact: gtin ? "positive" : "negative", weight: 0.15 });

  const images = finite(draft?.imageCount);
  if (images === null) {
    reasons.push({ label: "Photos", detail: "Image count unknown — not scored (aim for at least 6 clear photos)", impact: "neutral" });
  } else {
    const v = images >= 8 ? 1 : images >= 5 ? 0.8 : images >= 3 ? 0.5 : images >= 1 ? 0.25 : 0;
    parts.push({ w: 0.15, v });
    reasons.push({ label: "Photos", detail: `${plural(images, "photo")}${images < 6 ? " — add more angles, scale and detail shots" : ""}`, impact: v >= 0.8 ? "positive" : v >= 0.5 ? "neutral" : "negative", weight: 0.15 });
  }

  if (description.isDraft) {
    const text = clean(description.text);
    const n = text ? text.split(" ").length : 0;
    const unfilled = /\[add /i.test(text);
    const v = clamp01((n >= 60 ? 1 : n >= 25 ? 0.6 : n > 0 ? 0.3 : 0) - (unfilled ? 0.3 : 0));
    parts.push({ w: 0.15, v });
    reasons.push({ label: "Description", detail: n ? `${plural(n, "word")}${unfilled ? " — fill in the [Add …] placeholders" : ""}` : "No description", impact: v >= 0.8 ? "positive" : v >= 0.5 ? "neutral" : "negative", weight: 0.15 });
  } else {
    const v = clamp01(description.sections / 3);
    parts.push({ w: 0.15, v });
    reasons.push({ label: "Description", detail: `${plural(description.sections, "fact-based section")} (overview, features, specifications…)`, impact: v >= 1 ? "positive" : v >= 0.6 ? "neutral" : "negative", weight: 0.15 });
  }

  const dims = !!dimensionsSpec(facts) || (present(facts.size) && dimensionLike(facts.size)) || fa.attributes.some((a) => a.kind === "length" || a.kind === "height" || a.kind === "width") || draftNames.has("Dimensions");
  const weight = !!weightSpec(facts) || draftNames.has("Item Weight");
  parts.push({ w: 0.15, v: (dims ? 0.5 : 0) + (weight ? 0.5 : 0) });
  reasons.push({
    label: "Dimensions and weight",
    detail: dims && weight ? "Both known" : dims ? "Weight unknown" : weight ? "Dimensions unknown" : "Neither dimensions nor weight in your product data",
    impact: dims && weight ? "positive" : dims || weight ? "neutral" : "negative",
    weight: 0.15,
  });

  const total = parts.reduce((s, p) => s + p.w, 0);
  const score = Math.round(clamp((100 * parts.reduce((s, p) => s + p.w * p.v, 0)) / total, 0, 100));
  const known = filledCanon.size;
  const confidence = computeConfidence({ freshnessHours: null, supportingPoints: known, pointsForFullSupport: 8, providerReliability: providerReliability(facts.source) });
  const summary = score >= 80 ? "Comprehensive listing — buyers get the details they look for." : score >= 55 ? "Fairly complete — fill the missing specifics to match buyer expectations." : "Incomplete — key details buyers filter on are missing.";
  return { key: "completeness", label: "Listing completeness", direction: "higher-better", score, summary, reasons, confidence };
}

function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/^[•\-*\s]+/, "").trim())
    .filter((s) => s && !/^\[add /i.test(s) && /[a-z]/i.test(s));
}

function scoreReadability(title: string, descriptionProse: string, bullets: string[], fa: FactAnalysis, reliability: number): ExplainedScore {
  const base = { key: "readability", label: "Readability", direction: "higher-better" as const };
  const sentences = sentencesOf(descriptionProse);
  const allText = [title, descriptionProse, ...bullets].filter(present).join(" ");
  const toks = displayTokens(allText).filter((t) => /[a-z]/i.test(t));
  if (!toks.length) return { ...base, score: null, summary: "No text to assess yet.", reasons: [], confidence: insufficient("No text") };
  const reasons: Reason[] = [];
  const parts: Part[] = [];
  const sentenceWords = sentences.map((s) => s.split(/\s+/).length);
  const avgSentence = mean(sentenceWords);
  if (avgSentence !== null) {
    const v = avgSentence <= 20 ? 1 : avgSentence <= 28 ? 0.7 : 0.4;
    parts.push({ w: 0.3, v });
    reasons.push({ label: "Sentence length", detail: `${Math.round(avgSentence)} words per sentence on average${v < 1 ? " — shorter sentences scan better on mobile" : ""}`, impact: v >= 1 ? "positive" : v >= 0.7 ? "neutral" : "negative", weight: 0.3 });
  }
  const avgWord = mean(toks.map((t) => t.replace(/[^a-z]/gi, "").length).filter((n) => n > 0)) ?? 0;
  const vw = avgWord <= 6 ? 1 : avgWord <= 7.5 ? 0.7 : 0.4;
  parts.push({ w: 0.2, v: vw });
  reasons.push({ label: "Word length", detail: `${avgWord.toFixed(1)} letters per word on average`, impact: vw >= 1 ? "positive" : "neutral", weight: 0.2 });
  const caps = toks.filter((t) => {
    const letters = t.replace(/[^a-z]/gi, "");
    return letters.length >= 4 && letters === letters.toUpperCase() && !fa.upperTokens.has(t);
  });
  const capsRatio = caps.length / toks.length;
  const vc = capsRatio === 0 ? 1 : capsRatio <= 0.05 ? 0.7 : 0.3;
  parts.push({ w: 0.25, v: vc });
  reasons.push({ label: "Capitals", detail: capsRatio === 0 ? "No shouting in capitals" : `${pctText(capsRatio)} of words in capitals (${caps.slice(0, 4).join(", ")})`, impact: vc >= 1 ? "positive" : "negative", weight: 0.25 });
  if (bullets.length) {
    const bw = bullets.map((b) => b.split(/\s+/).length);
    const avgB = mean(bw) ?? 0;
    const long = bw.filter((n) => n > 25).length;
    const vb = avgB <= 15 && !long ? 1 : avgB <= 25 ? 0.7 : 0.4;
    parts.push({ w: 0.25, v: vb });
    reasons.push({ label: "Bullet points", detail: `${plural(bullets.length, "bullet")}, ${Math.round(avgB)} words each on average${long ? ` — ${long} too long` : ""}`, impact: vb >= 1 ? "positive" : vb >= 0.7 ? "neutral" : "negative", weight: 0.25 });
  } else {
    parts.push({ w: 0.25, v: 0.3 });
    reasons.push({ label: "Bullet points", detail: "No bullet points — buyers skim, so list the key features", impact: "negative", weight: 0.25 });
  }
  const exclaims = (allText.match(/!/g) ?? []).length;
  const total = parts.reduce((s, p) => s + p.w, 0);
  let score = (100 * parts.reduce((s, p) => s + p.w * p.v, 0)) / total;
  if (exclaims) {
    score -= Math.min(15, exclaims * 5);
    reasons.push({ label: "Exclamation marks", detail: `${exclaims} found — they read as hype`, impact: "negative" });
  }
  score = Math.round(clamp(score, 0, 100));
  const confidence = computeConfidence({ freshnessHours: null, supportingPoints: sentences.length + bullets.length, pointsForFullSupport: 6, providerReliability: reliability });
  const summary = score >= 80 ? "Easy to read and skim." : score >= 55 ? "Readable, with a few things to tidy." : "Hard to read — shorten sentences and drop capitals.";
  return { ...base, score, summary, reasons, confidence };
}

// ---------------------------------------------------------------------------
// Warnings and selling points
// ---------------------------------------------------------------------------

function buildWarnings(facts: ProductFacts, fa: FactAnalysis, specifics: ItemSpecificSuggestion[], draft: ListingDraft | null | undefined, isDemo: boolean): string[] {
  const out: string[] = [];
  if (isDemo) out.push("DEMO DATA — this listing is built from generated sample data. Don't publish it as a real product.");
  if (!present(facts.gtin)) out.push("No EAN/GTIN in your product data — eBay often requires one for new branded items. Add it from the packaging; use \"Does not apply\" only if the item genuinely has no barcode.");
  if (!fa.brand) out.push("No brand in your product data — add it if the item is branded, or list it as unbranded.");
  if (!fa.model) out.push("No model number or MPN — add it if the manufacturer provides one; buyers search by it.");
  const dims = !!dimensionsSpec(facts) || (present(facts.size) && dimensionLike(facts.size)) || fa.attributes.some((a) => a.kind === "length" || a.kind === "height" || a.kind === "width");
  if (!dims) out.push("No dimensions in your product data — measure the item and add them; it reduces \"not as described\" returns.");
  if (!weightSpec(facts)) out.push("No item weight in your product data — weigh it before setting postage.");
  const template = CATEGORY_TEMPLATES[fa.category].specifics;
  if (template.includes("Material") && !present(facts.material)) out.push("No material in your product data — buyers in this category often filter by it.");
  const features = (facts.features ?? []).filter(present).length;
  if (features < 3) out.push(`Only ${plural(features, "feature")} in your product data — the description and bullets will be thin. Add verified features.`);
  const images = finite(draft?.imageCount);
  if (images === null) out.push("Image count unknown — use at least 6 clear photos of the actual item.");
  else if (images < 3) out.push(`Only ${plural(images, "photo")} — listings with several clear photos convert better. Add more angles.`);
  if (!fa.productType?.confident) out.push("Couldn't identify the product type confidently — check the titles say clearly what the item is.");
  const missingCommon = specifics.filter((s) => s.origin === "missing" && s.commonlyFilledByCompetitors);
  if (missingCommon.length) out.push(`Competitors commonly fill ${missingCommon.map((s) => s.name).join(", ")} — you'll need to supply ${missingCommon.length === 1 ? "it" : "them"}.`);
  if (present(facts.title) && clean(facts.title).length > EBAY_TITLE_LIMIT) out.push(`The supplier title is ${clean(facts.title).length} characters — eBay allows ${EBAY_TITLE_LIMIT}, so use one of the suggested titles.`);
  return out;
}

function buildSellingPoints(fa: FactAnalysis, bullets: string[]): string[] {
  const out: string[] = [];
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  for (const b of bullets) {
    if (out.length >= 5) break;
    if (b.length <= 90) out.push(b);
  }
  for (const a of fa.attributes) {
    if (out.length >= 6) break;
    if (a.kind === "colour") continue;
    const line = `${sentenceCase(a.label)}: ${a.value}`;
    if (!out.some((o) => norm(o).includes(norm(a.value)))) out.push(line);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Main entry points
// ---------------------------------------------------------------------------

const RATIONALE: Record<Style, string> = {
  balanced: "Brand and product type first, then model and the key attributes from your product data — reads naturally and still covers the main search terms.",
  searchFocused: "Prioritises the individual terms that appear most often in competitor titles — but only terms your own product data contains.",
  conversionFocused: "Leads with what the buyer gets (quantity, size, capacity) and the main benefits from your feature list.",
  modelFirst: "Model number straight after the brand — for buyers who search by the exact model.",
  compact: `Essentials only (up to ${COMPACT_LIMIT} characters), so the whole title shows in mobile search results.`,
};
const STYLE_LABEL: Record<Style, string> = {
  balanced: "Balanced",
  searchFocused: "Search-focused",
  conversionFocused: "Conversion-focused",
  modelFirst: "Model first",
  compact: "Compact",
};

export function generateListing(facts: ProductFacts, market: MarketContext | null, draft?: ListingDraft | null): ListingStudioOutput {
  const popularity = marketTermPopularity(market);
  const fa = analyseFacts(facts, new Map(popularity.map((p) => [p.term, p.share])));
  const isDemo = facts.source === "demo" || !!market?.isDemo;

  const option = (style: Style): TitleOption => {
    const text = buildTitle(style, fa, facts);
    let rationale = RATIONALE[style];
    if (style === "searchFocused" && !popularity.length) rationale += " No competitor titles were available, so terms follow your product data.";
    return { text, length: text.length, style: STYLE_LABEL[style], rationale, score: scoreTitleWith(text, facts, market, fa) };
  };
  const balanced = option("balanced");
  const searchFocused = option("searchFocused");
  const conversionFocused = option("conversionFocused");
  const alternates: TitleOption[] = [];
  const taken = new Set([balanced.text, searchFocused.text, conversionFocused.text].map((t) => t.toLowerCase()));
  for (const style of ["modelFirst", "compact"] as const) {
    if (style === "modelFirst" && !fa.model) continue;
    const o = option(style);
    if (o.text && !taken.has(o.text.toLowerCase())) {
      alternates.push(o);
      taken.add(o.text.toLowerCase());
    }
  }

  const bullets = buildBullets(facts);
  const description = buildDescription(facts, fa, bullets);
  const itemSpecifics = buildItemSpecifics(facts, fa, market);
  const pricing = recommendPricing(market, draft);

  // Scores describe the user's draft whenever one is supplied — its CURRENT title, even when that
  // title is empty or edited (an empty title is unscored, never given the generated title's score).
  // Without a draft they describe the balanced generated listing.
  const draftTitle = clean(draft?.title);
  const scoredOn: "draft" | "generated" = draft ? "draft" : "generated";
  const scoreTitleText = draft ? draftTitle : balanced.text;
  const titleScore = draft ? scoreTitleWith(draftTitle, facts, market, fa) : balanced.score;
  const searchRelevance = searchRelevanceWith(scoreTitleText, facts, market, fa);
  const usingDraftText = !!draft && present(draft.description);
  const proseSections = description.sections.filter((s) => s.heading === "Overview" || s.heading === "What's in the box" || s.heading === "Care and use");
  const prose = usingDraftText ? clean(draft?.description ?? "") && (draft?.description ?? "") : proseSections.map((s) => s.body).join("\n");
  const readBullets = draft && (draft.bullets ?? []).length ? draft.bullets : bullets;
  const readability = scoreReadability(scoreTitleText, prose, readBullets, fa, usingDraftText ? providerReliability("user") : providerReliability(facts.source));
  const completeness = scoreCompleteness(
    facts,
    fa,
    itemSpecifics,
    { sections: description.sections.filter((s) => s.heading !== "Postage and returns").length, text: draft?.description ?? null, isDraft: usingDraftText },
    draft,
  );

  const supportedSet = fa.corpusKeys;
  const balancedKeys = new Set(displayTokens(balanced.text).map(termKey));
  const marketTerms: MarketTermUse[] = popularity
    .filter((p) => !/^\d+([.,]\d+)?$/.test(p.term))
    .slice(0, 15)
    .map((p) => ({ term: p.term, share: p.share, supported: supportedSet.has(p.term), inTitle: balancedKeys.has(p.term) }));

  return {
    titles: { balanced, searchFocused, conversionFocused, alternates },
    description,
    bullets,
    itemSpecifics,
    warnings: buildWarnings(facts, fa, itemSpecifics, draft, isDemo),
    pricing,
    postage: buildPostage(facts, market, draft),
    returns: buildReturns(draft),
    sellingPoints: buildSellingPoints(fa, bullets),
    scores: { title: titleScore, completeness, searchRelevance, readability },
    isDemo,
    scoredOn,
    productType: fa.productType?.text ?? null,
    category: { id: fa.category, label: CATEGORY_TEMPLATES[fa.category].label },
    marketTerms,
  };
}

/** How strong competitors' listings look (title length use, clean titles, item specifics filled). Higher = harder to outperform. */
export function competitorListingQuality(market: MarketContext): { score: number | null; reasons: Reason[]; summary: string; confidence: Confidence } {
  const titles = (market?.competitorTitles ?? []).filter((t) => typeof t === "string" && present(t));
  // title quality needs titles only (captured result pages add titles without a priced analysis)
  if (titles.length < 1) {
    return {
      score: null,
      reasons: [{ label: "Competitors", detail: "No matched competitor listings to assess", impact: "neutral" }],
      summary: "INSUFFICIENT DATA — no matched competitor listings.",
      confidence: insufficient("No matched competitor listings"),
    };
  }
  const reasons: Reason[] = [];
  const parts: Part[] = [];
  const lengths = titles.map((t) => clean(t).length);
  const lengthUse = mean(lengths.map((l) => Math.min(l, EBAY_TITLE_LIMIT) / EBAY_TITLE_LIMIT)) ?? 0;
  const avgLen = Math.round(mean(lengths) ?? 0);
  parts.push({ w: 0.4, v: clamp01(lengthUse) });
  reasons.push({ label: "Title length use", detail: `Competitor titles average ${avgLen} of ${EBAY_TITLE_LIMIT} characters`, impact: lengthUse >= 0.8 ? "negative" : lengthUse >= 0.6 ? "neutral" : "positive", weight: 0.4 });

  const cleanShare =
    titles.filter((t) => {
      const toks = displayTokens(t);
      const ks = toks.map(termKey).filter((k) => isUniqKey(k) && !STOPWORDS.has(k));
      const repeated = ks.length !== new Set(ks).size;
      const shouting = toks.some((x) => {
        const l = x.replace(/[^a-z]/gi, "");
        return l.length >= 5 && l === l.toUpperCase();
      });
      return !repeated && !shouting && !SPAM_PATTERNS.some((p) => p.re.test(t));
    }).length / titles.length;
  parts.push({ w: 0.2, v: cleanShare });
  reasons.push({ label: "Clean titles", detail: `${pctText(cleanShare)} of competitor titles avoid repetition, capitals and spam`, impact: cleanShare >= 0.8 ? "negative" : cleanShare >= 0.5 ? "neutral" : "positive", weight: 0.2 });

  const aspectCounts = (market.competitorAspectKeys ?? []).map((a) => (Array.isArray(a) ? a.filter(present).length : 0));
  const aspectsKnown = aspectCounts.some((c) => c > 0);
  if (aspectsKnown) {
    const avg = mean(aspectCounts) ?? 0;
    const fill = clamp01(avg / 12);
    parts.push({ w: 0.4, v: fill });
    reasons.push({ label: "Item specifics", detail: `Competitors fill ${avg.toFixed(1)} item specifics on average`, impact: fill >= 0.7 ? "negative" : fill >= 0.4 ? "neutral" : "positive", weight: 0.4 });
  } else {
    reasons.push({ label: "Item specifics", detail: "Competitor item specifics weren't available — not scored", impact: "neutral" });
  }
  const total = parts.reduce((s, p) => s + p.w, 0);
  const score = Math.round(clamp((100 * parts.reduce((s, p) => s + p.w * p.v, 0)) / total, 0, 100));
  const confidence = computeConfidence({ freshnessHours: null, supportingPoints: titles.length, pointsForFullSupport: 8, providerReliability: marketReliability(market) });
  const summary =
    score >= 70
      ? "Competitor listings look strong — hard to outperform on listing quality alone."
      : score >= 45
        ? "Competitor listings look average — a complete, well-written listing can stand out."
        : "Competitor listings look weak — clear room to stand out with a better listing.";
  return { score, reasons, summary, confidence };
}

/** A ListingDraft pre-filled with the balanced title, description, bullets and fact-based specifics. Seller fields stay null. */
export function draftFromGenerated(out: ListingStudioOutput, facts: ProductFacts, market: MarketContext | null): ListingDraft {
  void facts;
  const draft = emptyDraft(market?.currency ?? "GBP");
  const itemSpecifics: Record<string, string> = {};
  for (const s of out.itemSpecifics) if (s.origin === "product data" && s.value) itemSpecifics[s.name] = s.value;
  return { ...draft, title: out.titles.balanced.text, description: out.description.text, bullets: [...out.bullets], itemSpecifics };
}
