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
  color?: string | null;
  size?: string | null;
  aspects?: Record<string, string>;
  condition?: string | null;
}

export type MatchBand = "exact" | "high" | "likely" | "similar" | "low";
export type SignalStatus = "match" | "partial" | "mismatch" | "unknown";

export interface MatchSignal {
  key: "gtin" | "model" | "brand" | "title" | "specs" | "colour" | "pack";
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

const WEIGHTS = { gtin: 40, model: 25, brand: 15, title: 30, specs: 15, colour: 5, pack: 10 };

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
  const g1 = normalizeGtin(source.gtin);
  const g2 = normalizeGtin(candidate.gtin ?? findAspect(candidate.aspects ?? {}, ["ean", "upc", "gtin", "isbn"]));
  if (g1 && g2) {
    if (g1 === g2) {
      gtinExact = true;
      identifierMatch = true;
      matched.push("Same GTIN/EAN barcode");
      push({ key: "gtin", label: "GTIN / EAN", status: "match", weight: WEIGHTS.gtin, score: 1, detail: "Identical barcode" });
    } else {
      differences.push("GTIN/EAN barcode differs — may be a different variant");
      caps.push({ cap: 74, reason: "Barcodes differ" });
      push({ key: "gtin", label: "GTIN / EAN", status: "mismatch", weight: WEIGHTS.gtin, score: 0, detail: `${source.gtin} vs ${candidate.gtin}` });
    }
  } else {
    push({ key: "gtin", label: "GTIN / EAN", status: "unknown", weight: 0, score: 0, detail: g1 ? "Listing has no barcode" : "No source barcode" });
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
  } else if (m1.explicit.length && m2.explicit.length) {
    differences.push(`Model number differs (${m1.explicit[0].toUpperCase()} vs ${m2.explicit[0].toUpperCase()})`);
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
    differences.push(`Doesn't look like the same product type ("${ts.productType}")`);
    caps.push({ cap: 50, reason: "Product type not found in listing" });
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
