import { extractMeasurements, extractModelCodes, extractPack, isColourWord } from "./attributes";
import { FLUFF, STOPWORDS, normalizeBrand, normalizeText, stem, tokenize, uniq } from "./text";

/**
 * Smart search-query generation.
 *
 * Searching a marketplace with a 200-character Amazon title returns noise (or
 * nothing). Instead we pull out the identity of the product — brand, model,
 * size, product type and the strongest feature — and build a handful of short,
 * targeted queries. Results from all queries are merged and ranked by the
 * matcher, so recall comes from the queries and precision from the matcher.
 */

export interface QueryPlan {
  brand: string | null;
  model: string | null;
  size: string | null;
  productType: string;
  keyFeature: string | null;
  packText: string | null;
  gtin: string | null;
  queries: Array<{ q: string; strategy: string }>;
}

/** Words that describe *how* a product works rather than *what* it is. */
const FEATURE_ONLY = new Set([
  "operated", "powered", "setting", "self", "automatic", "auto", "adjustable", "rechargeable", "wireless",
  "cordless", "electric", "manual", "silent", "quiet", "large", "small", "big", "mini", "compact", "heavy",
  "duty", "extra", "soft", "hard", "waterproof", "foldable", "folding", "non", "slip", "stick", "anti",
  "inch", "inches", "cm", "mm", "pack", "pcs", "piece", "pieces", "set", "battery", "usb", "led", "smart",
]);

/**
 * Common product-type nouns. Used to find the "head noun" of a title when it is
 * not repeated (Amazon titles often put features after the product type).
 */
const PRODUCT_NOUNS = new Set(
  (
    "clock watch fan heater lamp light bulb strip torch lantern candle diffuser humidifier dehumidifier purifier " +
    "kettle toaster blender mixer grinder juicer fryer cooker oven microwave pan pot wok skillet knife knives board " +
    "bottle flask mug cup tumbler glass jar container box bin basket organiser organizer rack shelf shelves hook " +
    "towel blanket throw pillow cushion duvet sheet curtain blind rug mat carpet doormat " +
    "chair stool table desk bench sofa bed mattress wardrobe drawer cabinet stand trolley ladder " +
    "speaker headphone headphones earphone earbuds earbud headset microphone camera webcam tripod monitor screen " +
    "keyboard mouse charger cable adapter adaptor hub plug socket extension powerbank bank battery batteries " +
    "phone tablet laptop router printer projector drone tracker scale thermometer " +
    "brush comb dryer straightener curler trimmer shaver razor clipper mirror toothbrush " +
    "bag backpack rucksack wallet purse case suitcase umbrella belt hat cap scarf glove gloves sock socks " +
    "shoe shoes boot boots slipper slippers trainer trainers jacket coat hoodie shirt dress " +
    "toy puzzle game doll figure plush kit set tool drill saw hammer screwdriver spanner wrench " +
    "decoration ornament wreath tree garland sign sticker poster frame vase planter pot hose sprinkler " +
    "feeder bowl collar lead leash harness cage tank aquarium litter " +
    "bike helmet ball racket dumbbell dumbbells weight weights yoga band bands " +
    "pen pencil notebook planner calendar stapler"
  ).split(" "),
);

const PACK_WORDS = new Set(["pack", "packs", "twin", "double", "triple", "single", "pair", "pairs", "pcs", "pieces", "piece", "set", "multipack", "bundle"]);

const SEGMENT_SPLIT = /\s(?:-|–|—|\||,|with|for|featuring|including|includes)\s|[,|(]/i;

function stripNoise(text: string, brand: string | null, model: string | null): string[] {
  const brandTokens = new Set(brand ? tokenize(brand) : []);
  const modelCode = model ? model.toLowerCase().replace(/[^a-z0-9]/g, "") : null;
  return tokenize(text).filter((t) => {
    if (brandTokens.has(t)) return false;
    if (modelCode && t.replace(/[^a-z0-9]/g, "") === modelCode) return false;
    if (STOPWORDS.has(t) || FLUFF.has(t)) return false;
    if (isColourWord(t)) return false; // colour is a variation, not the product type
    if (PACK_WORDS.has(t)) return false;
    if (/\d/.test(t)) return false; // sizes, counts, model numbers handled separately
    if (t.length < 2) return false;
    return true;
  });
}

/**
 * Identify the product-type phrase ("digital wall clock") and the strongest
 * distinguishing feature ("atomic") from a title.
 */
export function extractProductType(title: string, brand: string | null, model: string | null) {
  const tokens = stripNoise(title, brand, model);
  if (!tokens.length) return { productType: normalizeText(title).split(" ").slice(0, 4).join(" "), keyFeature: null };

  // Head noun: a word repeated in the title is almost always the product type;
  // otherwise use the last noun-ish word of the first title segment.
  const counts = new Map<string, number>();
  tokens.forEach((t) => counts.set(stem(t), (counts.get(stem(t)) ?? 0) + 1));
  let head: string | null = null;
  const repeated = [...counts.entries()].filter(([w, c]) => c > 1 && !FEATURE_ONLY.has(w));
  if (repeated.length) {
    repeated.sort((a, b) => b[1] - a[1]);
    head = repeated[0][0];
  } else {
    const firstSegment = title.split(SEGMENT_SPLIT)[0] ?? title;
    const segTokens = stripNoise(firstSegment, brand, model).filter((t) => !FEATURE_ONLY.has(t));
    const isNoun = (t: string) => PRODUCT_NOUNS.has(t) || PRODUCT_NOUNS.has(stem(t));
    const segNouns = segTokens.filter(isNoun);
    const anyNoun = tokens.find(isNoun);
    if (segNouns.length) head = stem(segNouns[segNouns.length - 1]);
    else if (anyNoun) head = stem(anyNoun);
    else head = segTokens.length ? stem(segTokens[segTokens.length - 1]) : stem(tokens[tokens.length - 1]);
  }

  // Product-type phrase: up to two modifiers immediately before the LAST occurrence of the head noun.
  let lastIdx = -1;
  tokens.forEach((t, i) => {
    if (stem(t) === head) lastIdx = i;
  });
  const phrase: string[] = [];
  if (lastIdx >= 0) {
    phrase.push(tokens[lastIdx]);
    for (let i = lastIdx - 1; i >= 0 && phrase.length < 3; i--) {
      if (FEATURE_ONLY.has(tokens[i]) || stem(tokens[i]) === head) break;
      phrase.unshift(tokens[i]);
    }
  } else {
    phrase.push(...tokens.slice(0, 3));
  }
  // Normalise plural head noun ("clocks" -> keep as typed but singular is better for search)
  phrase[phrase.length - 1] = stem(phrase[phrase.length - 1]);
  const productType = phrase.join(" ");

  // Key feature: earliest token that isn't part of the type phrase and isn't purely descriptive.
  const phraseSet = new Set(phrase.map(stem));
  const keyFeature =
    tokens.find((t) => !phraseSet.has(stem(t)) && !FEATURE_ONLY.has(t) && stem(t) !== head && t.length > 2) ?? null;

  return { productType, keyFeature };
}

function sizeForQuery(title: string): string | null {
  const dims = normalizeText(title).match(/(\d+(?:\.\d+)?)\s?x\s?(\d+(?:\.\d+)?)\s?(mm|cm|m|inch|in)\b/);
  if (dims) return `${dims[1]}x${dims[2]}${dims[3] === "in" ? "inch" : dims[3]}`;
  const m = extractMeasurements(title)[0];
  if (!m) return null;
  // Inch notation varies wildly (12.5", 12.5in, 12.5 inch) — the bare number matches all of them.
  if (m.display.endsWith(" inch")) return m.display.replace(" inch", "");
  return m.display.replace(/\s+/g, "");
}

function clampQuery(q: string): string {
  const clean = q.replace(/\s+/g, " ").trim();
  return clean.length <= 100 ? clean : clean.slice(0, 100).replace(/\s+\S*$/, "");
}

export function buildQueryPlan(input: {
  title: string;
  brand?: string | null;
  model?: string | null;
  mpn?: string | null;
  gtin?: string | null;
}): QueryPlan {
  const brandNorm = normalizeBrand(input.brand);
  const brand = brandNorm ? input.brand!.trim() : null;
  const codes = extractModelCodes(input.title);
  const rawModelToken = codes.length
    ? (input.title.split(/[\s(),;:[\]]+/).find((tok) => tok.toLowerCase().replace(/[^a-z0-9]/g, "") === codes[0]) ?? codes[0].toUpperCase())
    : null;
  const model = input.model?.trim() || input.mpn?.trim() || rawModelToken;
  const size = sizeForQuery(input.title);
  const pack = extractPack(input.title);
  const { productType, keyFeature } = extractProductType(input.title, brand, model);
  const typeWords = productType.split(" ");
  const typeCore = typeWords.slice(-2).join(" ");
  const packText = pack.explicit && pack.quantity > 1 ? `${pack.quantity} pack` : null;

  const queries: Array<{ q: string; strategy: string }> = [];
  const add = (parts: Array<string | null | undefined>, strategy: string) => {
    const q = clampQuery(uniq(parts.filter(Boolean).join(" ").split(" ")).join(" "));
    if (q.split(" ").length >= 2 && !queries.some((x) => x.q.toLowerCase() === q.toLowerCase())) queries.push({ q, strategy });
  };

  if (brand && model) add([brand, model], "brand + model");
  if (brand) add([brand, size, keyFeature, typeCore, packText], "brand + size + feature + type");
  add([size, keyFeature, productType, packText], "size + feature + type (finds unbranded competitors)");
  if (brand) add([brand, productType], "brand + product type");
  if (!brand && !size) add([keyFeature, productType], "feature + type");

  return {
    brand,
    model,
    size,
    productType,
    keyFeature,
    packText,
    gtin: input.gtin ?? null,
    queries: queries.slice(0, 4),
  };
}
