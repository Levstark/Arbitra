import {
  compareColours,
  compareMeasurements,
  detectAccessory,
  detectConditionFromTitle,
  extractColours,
  extractMeasurements,
  extractModelCodes,
  extractPack,
  findAspect,
} from "./attributes";
import { extractProductType } from "./query-builder";
import { normalizeBrand, normalizeCode, normalizeGtin, normalizeText, significantTokens, stem, tokenize, uniq } from "./text";

/**
 * Product matching engine.
 *
 * Produces a 0–100 MATCH CONFIDENCE from independent signals (GTIN, model/MPN,
 * brand, title tokens, measurements, colour, pack size) and then applies hard
 * caps for variation conflicts. A 3-pack is never "the same product" as a single,
 * an accessory is never a competitor, and nothing reaches EXACT without an
 * identifier (GTIN or model number) match.
 */

export interface MatchSubject {
  title: string;
  brand?: string | null;
  model?: string | null;
  mpn?: string | null;
  gtin?: string | null;
  /** Every barcode associated with the item (e.g. eBay listing GTIN + catalogue product GTINs). */
  gtins?: string[] | null;
  color?: string | null;
  size?: string | null;
  material?: string | null;
  aspects?: Record<string, string>;
  condition?: string | null;
}

export type MatchBand = "exact" | "high" | "likely" | "similar" | "low";
export type SignalStatus = "match" | "partial" | "mismatch" | "unknown";

export interface MatchSignal {
  key: "gtin" | "model" | "brand" | "title" | "specs" | "colour" | "pack" | "material" | "apparelSize";
  label: string;
  status: SignalStatus;
  weight: number;
  score: number; // 0–1 (only meaningful when status !== unknown)
  detail: string;
}

export interface MatchResult {
  score: number;
  band: MatchBand;
  label: string;
  signals: MatchSignal[];
  matched: string[];
  differences: string[];
  caps: Array<{ cap: number; reason: string }>;
  isAccessory: boolean;
  variationConflict: boolean;
}

export const MATCH_BANDS: Array<{ min: number; band: MatchBand; label: string; long: string }> = [
  { min: 90, band: "exact", label: "Exact Match", long: "EXACT / VERY HIGH CONFIDENCE" },
  { min: 75, band: "high", label: "High Confidence", long: "HIGH CONFIDENCE" },
  { min: 60, band: "likely", label: "Likely Match", long: "LIKELY MATCH" },
  { min: 40, band: "similar", label: "Similar Product", long: "SIMILAR" },
  { min: 0, band: "low", label: "Low Confidence", long: "LOW CONFIDENCE" },
];

export function bandFor(score: number) {
  return MATCH_BANDS.find((b) => score >= b.min) ?? MATCH_BANDS[MATCH_BANDS.length - 1];
}

const WEIGHTS = { gtin: 40, model: 25, brand: 15, title: 30, specs: 15, colour: 5, pack: 10, material: 5, apparelSize: 10 };

/** All normalised barcodes for a subject (explicit GTIN, extra GTINs, EAN/UPC/GTIN/ISBN aspects). */
function gtinsOf(s: MatchSubject): string[] {
  const aspects = s.aspects ?? {};
  return uniq(
    [s.gtin, ...(s.gtins ?? []), findAspect(aspects, ["ean"]), findAspect(aspects, ["upc"]), findAspect(aspects, ["gtin"]), findAspect(aspects, ["isbn"])]
      .map((g) => normalizeGtin(g))
      .filter((g): g is string => !!g),
  );
}

const MATERIAL_WORDS = [
  "cotton", "polyester", "nylon", "wool", "silk", "linen", "leather", "faux leather", "pu", "suede", "denim", "bamboo", "acrylic",
  "stainless steel", "steel", "aluminium", "aluminum", "iron", "copper", "brass", "plastic", "abs", "silicone", "rubber", "glass",
  "ceramic", "porcelain", "wood", "oak", "pine", "mdf", "marble", "stone", "paper", "cardboard",
];

/** Materials stated explicitly (field or "Material" aspect). Titles are ignored — too ambiguous. */
function materialsOf(s: MatchSubject): string[] {
  const raw = s.material ?? findAspect(s.aspects ?? {}, ["material", "main material", "fabric type", "outer material"]);
  if (!raw) return [];
  const t = ` ${normalizeText(raw)} `;
  const found = MATERIAL_WORDS.filter((m) => t.includes(` ${m} `));
  // "faux leather" also contains "leather": keep the more specific one
  return found.filter((m) => !found.some((o) => o !== m && o.includes(m)));
}

const APPAREL_SIZES = ["xxxs", "xxs", "xs", "s", "m", "l", "xl", "xxl", "xxxl", "4xl", "5xl", "6xl"];
const SIZE_ALIASES: Record<string, string> = { small: "s", medium: "m", large: "l", "x large": "xl", "extra large": "xl", "2xl": "xxl", "3xl": "xxxl", "x small": "xs", "extra small": "xs" };

/** Letter/numbered clothing sizes from an explicit size field or "Size" aspect (e.g. "M", "UK 10", "Size 8"). */
function apparelSizeOf(s: MatchSubject): string | null {
  const raw = s.size ?? findAspect(s.aspects ?? {}, ["size", "clothing size", "uk size", "shoe size"]);
  if (!raw) return null;
  const t = normalizeText(raw).replace(/\bsize\b/g, " ").replace(/\s+/g, " ").trim();
  if (SIZE_ALIASES[t]) return SIZE_ALIASES[t];
  if (APPAREL_SIZES.includes(t)) return t;
  const uk = t.match(/^(?:uk|eu|us)\s*(\d{1,2}(?:\.5)?)$/);
  if (uk) return `${t.slice(0, 2)}${uk[1]}`;
  return null;
}

function modelCodesFor(s: MatchSubject): { explicit: string[]; fromTitle: string[] } {
  const explicit = uniq(
    [s.model, s.mpn, findAspect(s.aspects ?? {}, ["mpn", "model", "manufacturer part number", "model number"])]
      .map((v) => normalizeCode(v))
      .filter((v): v is string => !!v && v.length >= 3 && v !== "doesnotapply" && v !== "na"),
  );
  return { explicit, fromTitle: extractModelCodes(s.title) };
}

function brandOf(s: MatchSubject): string | null {
  return normalizeBrand(s.brand ?? findAspect(s.aspects ?? {}, ["brand"]));
}

function conditionOf(s: MatchSubject): "new" | "used" | "refurbished" | "for_parts" | "unknown" {
  const c = (s.condition ?? "").toLowerCase();
  if (c.includes("part")) return "for_parts";
  if (c.includes("refurb")) return "refurbished";
  if (c.includes("used") || c.includes("pre-owned")) return "used";
  if (c.includes("new")) return "new";
  return detectConditionFromTitle(s.title) ?? "unknown";
}

function titleSimilarity(source: MatchSubject, candidate: MatchSubject, sourceBrand: string | null, candBrand: string | null) {
  const ignore = [...tokenize(sourceBrand ?? ""), ...tokenize(candBrand ?? "")];
  const noDigits = (t: string) => !/\d/.test(t);
  const srcAll = significantTokens(source.title, ignore).filter(noDigits);
  const candAll = uniq(significantTokens(candidate.title, ignore).filter(noDigits));
  const srcSet = new Set(srcAll);
  const candSet = new Set(candAll);

  const { productType, keyFeature } = extractProductType(source.title, source.brand ?? null, source.model ?? null);
  const typeTokens = productType.split(" ").map(stem);
  const head = typeTokens[typeTokens.length - 1];
  const core = uniq([...typeTokens, ...(keyFeature ? [stem(keyFeature)] : []), ...srcAll.slice(0, 6)]);

  const coreHits = core.filter((t) => candSet.has(t)).length;
  const coreCoverage = core.length ? coreHits / core.length : 0;
  const precision = candAll.length ? candAll.filter((t) => srcSet.has(t)).length / candAll.length : 0;
  const score = 0.55 * coreCoverage + 0.45 * precision;
  const headMissing = !!head && !candSet.has(head) && !normalizeText(candidate.title).includes(head);
  return { score, coreCoverage, precision, head, headMissing, productType };
}

export function matchProducts(source: MatchSubject, candidate: MatchSubject): MatchResult {
  const signals: MatchSignal[] = [];
  const matched: string[] = [];
  const differences: string[] = [];
  const caps: Array<{ cap: number; reason: string }> = [];
  let variationConflict = false;
  let identifierMatch = false;
  let gtinExact = false;

  const push = (s: MatchSignal) => signals.push(s);

  // 1. GTIN / EAN / UPC -------------------------------------------------------
  // UPC-A and EAN-13 forms of the same code compare equal (leading zeros are ignored).
  const srcGtins = gtinsOf(source);
  const candGtins = gtinsOf(candidate);
  if (srcGtins.length && candGtins.length) {
    const shared = srcGtins.find((g) => candGtins.includes(g));
    if (shared) {
      gtinExact = true;
      identifierMatch = true;
      matched.push("Same GTIN/EAN barcode");
      push({ key: "gtin", label: "GTIN / EAN", status: "match", weight: WEIGHTS.gtin, score: 1, detail: "Identical barcode" });
    } else {
      differences.push("GTIN/EAN barcode differs — may be a different variant");
      caps.push({ cap: 74, reason: "Barcodes differ" });
      push({ key: "gtin", label: "GTIN / EAN", status: "mismatch", weight: WEIGHTS.gtin, score: 0, detail: `${srcGtins[0]} vs ${candGtins.join(", ")}` });
    }
  } else {
    push({ key: "gtin", label: "GTIN / EAN", status: "unknown", weight: 0, score: 0, detail: srcGtins.length ? "Listing has no barcode" : "No source barcode" });
  }

  // 2. Model / MPN --------------------------------------------------------------
  const m1 = modelCodesFor(source);
  const m2 = modelCodesFor(candidate);
  const srcCodes = uniq([...m1.explicit, ...m1.fromTitle]);
  const candCodes = uniq([...m2.explicit, ...m2.fromTitle]);
  const exactCode = srcCodes.find((c) => candCodes.includes(c));
  const partialCode =
    !exactCode && srcCodes.find((c) => candCodes.some((d) => c.length >= 5 && d.length >= 5 && (c.includes(d) || d.includes(c))));
  if (exactCode) {
    identifierMatch = true;
    matched.push(`Same model number (${exactCode.toUpperCase()})`);
    push({ key: "model", label: "Model / MPN", status: "match", weight: WEIGHTS.model, score: 1, detail: exactCode.toUpperCase() });
  } else if (partialCode) {
    matched.push(`Similar model number (${partialCode.toUpperCase()})`);
    push({ key: "model", label: "Model / MPN", status: "partial", weight: WEIGHTS.model, score: 0.6, detail: "Model codes overlap — possibly a regional or colour suffix" });
  } else if (srcCodes.length && candCodes.length) {
    differences.push(`Model number differs (${srcCodes[0].toUpperCase()} vs ${candCodes[0].toUpperCase()})`);
    caps.push({ cap: 60, reason: "Different model numbers" });
    variationConflict = true;
    push({ key: "model", label: "Model / MPN", status: "mismatch", weight: WEIGHTS.model, score: 0, detail: "Different model numbers" });
  } else {
    push({ key: "model", label: "Model / MPN", status: "unknown", weight: 0, score: 0, detail: "Not enough model information" });
  }

  // 3. Brand ----------------------------------------------------------------------
  const b1 = brandOf(source);
  const b2Raw = candidate.brand ?? findAspect(candidate.aspects ?? {}, ["brand"]);
  const b2 = normalizeBrand(b2Raw);
  if (b1) {
    const candTitle = ` ${normalizeText(candidate.title)} `;
    if (b2 && (b2 === b1 || b2.includes(b1) || b1.includes(b2))) {
      matched.push(`Same brand (${source.brand})`);
      push({ key: "brand", label: "Brand", status: "match", weight: WEIGHTS.brand, score: 1, detail: source.brand ?? b1 });
    } else if (b2) {
      differences.push(`Brand differs (${b2Raw} vs ${source.brand})`);
      caps.push({ cap: 60, reason: "Different brand" });
      push({ key: "brand", label: "Brand", status: "mismatch", weight: WEIGHTS.brand, score: 0, detail: `${b2Raw}` });
    } else if (candTitle.includes(` ${b1} `)) {
      matched.push(`Brand appears in title (${source.brand})`);
      push({ key: "brand", label: "Brand", status: "match", weight: WEIGHTS.brand, score: 0.9, detail: "Brand found in listing title" });
    } else if (b2Raw && !b2) {
      differences.push("Listing is unbranded/generic");
      caps.push({ cap: 65, reason: "Unbranded listing vs branded source" });
      push({ key: "brand", label: "Brand", status: "mismatch", weight: WEIGHTS.brand, score: 0.2, detail: "Unbranded" });
    } else {
      differences.push("Brand not stated on listing");
      caps.push({ cap: 70, reason: "Listing does not state or show source brand" });
      push({ key: "brand", label: "Brand", status: "partial", weight: WEIGHTS.brand * 0.6, score: 0.3, detail: "Brand not stated" });
    }
  } else {
    push({ key: "brand", label: "Brand", status: "unknown", weight: 0, score: 0, detail: "Source brand unknown or generic" });
  }

  // 4. Title tokens -----------------------------------------------------------------
  const ts = titleSimilarity(source, candidate, b1, b2);
  const titleWeight = identifierMatch || b1 ? WEIGHTS.title : WEIGHTS.title * 1.6;
  push({
    key: "title",
    label: "Title keywords",
    status: ts.score >= 0.7 ? "match" : ts.score >= 0.4 ? "partial" : "mismatch",
    weight: titleWeight,
    score: ts.score,
    detail: `${Math.round(ts.coreCoverage * 100)}% of key words found, ${Math.round(ts.precision * 100)}% of listing words relevant`,
  });
  if (ts.headMissing) {
    differences.push(gtinExact || exactCode || partialCode ? `Title words differ (no "${ts.head}") — identifier agrees` : `Doesn't look like the same product type ("${ts.productType}")`);
    // an identical barcode or an agreeing model number outweighs title wording (sellers phrase titles differently)
    if (!gtinExact && !exactCode && !partialCode) caps.push({ cap: 50, reason: "Product type not found in listing" });
  }

  // 5. Measurements ---------------------------------------------------------------------
  const sm = extractMeasurements(`${source.title} ${source.size ?? ""}`);
  const cm = extractMeasurements(`${candidate.title} ${candidate.size ?? ""} ${findAspect(candidate.aspects ?? {}, ["size", "item length", "capacity", "volume"]) ?? ""}`);
  const mc = compareMeasurements(sm, cm);
  if (mc.status === "match") {
    mc.matched.forEach((m) => matched.push(`Same size (${m})`));
    push({ key: "specs", label: "Size / specs", status: "match", weight: WEIGHTS.specs, score: 1, detail: mc.matched.join(", ") });
  } else if (mc.status === "conflict") {
    variationConflict = true;
    differences.push(`Size/spec differs — ${mc.conflicts.join("; ")}`);
    caps.push({ cap: 50, reason: "Different size or specification" });
    push({ key: "specs", label: "Size / specs", status: "mismatch", weight: WEIGHTS.specs, score: 0, detail: mc.conflicts.join("; ") });
  } else {
    push({ key: "specs", label: "Size / specs", status: "unknown", weight: 0, score: 0, detail: "No comparable measurements" });
  }

  // 6. Colour -------------------------------------------------------------------------------
  const c1 = extractColours(source.title, source.color);
  const c2 = extractColours(candidate.title, candidate.color ?? findAspect(candidate.aspects ?? {}, ["colour", "color"]));
  const cc = compareColours(c1, c2);
  if (cc === "match") {
    matched.push(`Same colour (${c1.join("/")})`);
    push({ key: "colour", label: "Colour", status: "match", weight: WEIGHTS.colour, score: 1, detail: c1.join("/") });
  } else if (cc === "partial") {
    push({ key: "colour", label: "Colour", status: "partial", weight: WEIGHTS.colour, score: 0.6, detail: "Multi-colour or variation listing" });
  } else if (cc === "conflict") {
    variationConflict = true;
    differences.push(`Colour differs (${c2.join("/")} vs ${c1.join("/")})`);
    caps.push({ cap: 65, reason: "Different colour" });
    push({ key: "colour", label: "Colour", status: "mismatch", weight: WEIGHTS.colour, score: 0, detail: `${c2.join("/")}` });
  } else {
    push({ key: "colour", label: "Colour", status: "unknown", weight: 0, score: 0, detail: "Colour not stated on both" });
  }

  // 6b. Material (only when both sides state it explicitly) ---------------------------------
  const mat1 = materialsOf(source);
  const mat2 = materialsOf(candidate);
  if (mat1.length && mat2.length) {
    const common = mat1.filter((m) => mat2.includes(m));
    if (common.length) {
      matched.push(`Same material (${common.join("/")})`);
      push({ key: "material", label: "Material", status: "match", weight: WEIGHTS.material, score: 1, detail: common.join("/") });
    } else {
      variationConflict = true;
      differences.push(`Material differs (${mat2.join("/")} vs ${mat1.join("/")})`);
      caps.push({ cap: 65, reason: "Different material" });
      push({ key: "material", label: "Material", status: "mismatch", weight: WEIGHTS.material, score: 0, detail: `${mat2.join("/")} vs ${mat1.join("/")}` });
    }
  }

  // 6c. Clothing / shoe size (explicit size fields only) -------------------------------------
  const as1 = apparelSizeOf(source);
  const as2 = apparelSizeOf(candidate);
  if (as1 && as2) {
    if (as1 === as2) {
      matched.push(`Same size (${as1.toUpperCase()})`);
      push({ key: "apparelSize", label: "Clothing size", status: "match", weight: WEIGHTS.apparelSize, score: 1, detail: as1.toUpperCase() });
    } else {
      variationConflict = true;
      differences.push(`Different size (${as2.toUpperCase()} vs ${as1.toUpperCase()})`);
      caps.push({ cap: 50, reason: "Different clothing/shoe size" });
      push({ key: "apparelSize", label: "Clothing size", status: "mismatch", weight: WEIGHTS.apparelSize, score: 0, detail: `${as2.toUpperCase()} vs ${as1.toUpperCase()}` });
    }
  }

  // 7. Pack size ---------------------------------------------------------------------------
  const p1 = extractPack(source.title, source.aspects);
  const p2 = extractPack(candidate.title, candidate.aspects);
  if (p1.quantity === p2.quantity) {
    if (p1.explicit || p2.explicit) matched.push(p1.quantity === 1 ? "Single item" : `Same pack size (${p1.quantity})`);
    push({ key: "pack", label: "Pack size", status: "match", weight: p1.explicit && p2.explicit ? WEIGHTS.pack : WEIGHTS.pack / 2, score: 1, detail: `${p1.quantity} item(s)` });
  } else if (p1.explicit && p2.explicit) {
    variationConflict = true;
    differences.push(`Different pack size (${p2.quantity} vs ${p1.quantity})`);
    caps.push({ cap: 45, reason: "Different pack quantity" });
    push({ key: "pack", label: "Pack size", status: "mismatch", weight: WEIGHTS.pack, score: 0, detail: `${p2.quantity} vs ${p1.quantity}` });
  } else {
    variationConflict = true;
    differences.push(`Pack size may differ (${p2.explicit ? p2.text : "not stated"} vs ${p1.explicit ? p1.text : "single"})`);
    // A listing that explicitly says "2 pack" against a single source item is almost certainly a
    // different offer; a listing that simply doesn't mention the pack size might still match.
    caps.push(p2.explicit ? { cap: 50, reason: "Listing is a multipack, source is a single item" } : { cap: 60, reason: "Pack quantity possibly different" });
    push({ key: "pack", label: "Pack size", status: "mismatch", weight: WEIGHTS.pack, score: 0.3, detail: "One side states a multipack" });
  }

  // 8. Condition & accessories ------------------------------------------------------------
  const cond = conditionOf(candidate);
  if (cond === "used" || cond === "refurbished" || cond === "for_parts") {
    differences.push(`Listing condition is ${cond.replace("_", " ")} — not comparable to new stock`);
    caps.push({ cap: 55, reason: `Condition: ${cond}` });
  }
  const acc = detectAccessory(source.title, candidate.title);
  if (acc.isAccessory) {
    differences.push(acc.reason ?? "Accessory or part, not the product");
    caps.push({ cap: 30, reason: "Accessory / compatible part" });
  }

  // Combine -------------------------------------------------------------------------------
  const active = signals.filter((s) => s.status !== "unknown" && s.weight > 0);
  const totalWeight = active.reduce((sum, s) => sum + s.weight, 0);
  let score = totalWeight ? (active.reduce((sum, s) => sum + s.weight * s.score, 0) / totalWeight) * 100 : 0;

  const hardConflicts = caps.length > 0;
  if (!hardConflicts) {
    if (gtinExact) score = Math.max(score, 95);
    else if (exactCode && b1 && signals.find((s) => s.key === "brand")?.status === "match") score = Math.max(score, 90);
  }
  // Nothing is EXACT without an identifier match.
  if (!identifierMatch) caps.push({ cap: 89, reason: "No GTIN or model-number match" });
  // Thin evidence: only a title to go on.
  if (active.length <= 2 && !identifierMatch) caps.push({ cap: 80, reason: "Limited product information" });

  const cap = Math.min(100, ...caps.map((c) => c.cap));
  score = Math.max(0, Math.min(score, cap));
  score = Math.round(score);
  const band = bandFor(score);

  return {
    score,
    band: band.band,
    label: band.label,
    signals,
    matched: uniq(matched),
    differences: uniq(differences),
    caps,
    isAccessory: acc.isAccessory,
    variationConflict,
  };
}
