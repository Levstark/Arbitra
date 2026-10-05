import { clamp, computeConfidence, type ExplainedScore, type ProductFacts, type Reason } from "./core";

/**
 * Creative Studio (section 13): image prompts built only from product facts, and an
 * IMAGE QUALITY SCORE from metrics measured locally in the browser plus the user's own
 * declarations. Nothing is invented: unknown checks stay unknown (and lower confidence).
 */

export type ShotType = "hero" | "lifestyle" | "close_up" | "scale_reference" | "use_case" | "clean_ecommerce";

export interface CreativePrompt {
  shot: ShotType;
  title: string;
  prompt: string;
  negativePrompt: string;
  notes: string[];
}

export const SHOT_LABELS: Record<ShotType, string> = {
  hero: "Hero product shot",
  lifestyle: "Lifestyle shot",
  close_up: "Close-up",
  scale_reference: "Scale-reference shot",
  use_case: "Use-case image",
  clean_ecommerce: "Clean ecommerce image",
};

/** Always excluded — marketplaces don't allow added text, borders or watermarks on listing photos. */
export const NEGATIVE_BASE = "no added text, no captions, no watermarks, no logos or brand marks that are not on the real product, no trust badges, no flags, no borders, no stickers, no price tags, no people's faces";

export const CREATIVE_NOTES = [
  "Use your own photos, or images you have the rights to. Never copy another seller's or a manufacturer's copyrighted images without permission.",
  "Any generated or edited image must accurately show the real item you will send — same colour, parts and proportions.",
  "Don't add text, logos, flags or badges to listing photos.",
];

function productPhrase(f: ProductFacts): string {
  const type = f.title.split(/[,(|–-]/)[0].trim().replace(/\s+/g, " ");
  const bits = [f.colour, f.material ? `${f.material.toLowerCase()}` : null].filter(Boolean);
  return `${bits.length ? `${bits.join(" ")} ` : ""}${type}`.trim();
}

function factsLine(f: ProductFacts): string {
  const parts: string[] = [];
  if (f.size) parts.push(`size ${f.size}`);
  const dims = Object.entries(f.specs).find(([k]) => /dimension|size/i.test(k) && k.toLowerCase() !== "size");
  if (dims) parts.push(`${dims[0].toLowerCase()} ${dims[1]}`);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

export function creativePrompts(facts: ProductFacts): CreativePrompt[] {
  const p = productPhrase(facts);
  const scaleInfo = factsLine(facts);
  const feature = facts.features[0]?.replace(/\.$/, "") ?? null;
  const mk = (shot: ShotType, prompt: string, notes: string[] = []): CreativePrompt => ({
    shot,
    title: SHOT_LABELS[shot],
    prompt,
    negativePrompt: NEGATIVE_BASE,
    notes: [...notes, ...CREATIVE_NOTES],
  });
  return [
    mk("hero", `Professional studio photograph of the ${p}${scaleInfo}, three-quarter angle, soft even lighting, subtle shadow, neutral light-grey background, product sharp and fully in frame, true-to-life colours.`),
    mk("lifestyle", `Natural lifestyle photograph of the ${p} in a realistic, tidy setting where it would normally be used, soft daylight, product clearly the focus and unobstructed, true-to-life colours.`, ["Keep the setting believable and uncluttered; the product must stay the clear subject."]),
    mk("close_up", `Macro close-up photograph of the ${p} showing real surface texture, materials and build details, shallow depth of field, even lighting.${feature ? ` Focus on: ${feature}.` : ""}`, feature ? [] : ["No feature list was supplied — choose a real detail of the item to show."]),
    mk("scale_reference", `Photograph of the ${p}${scaleInfo} beside a common everyday object of known size (for example a mug or a smartphone) on a plain surface, straight-on angle, so the real size is obvious.`, ["Only state measurements that appear in your product data."]),
    mk("use_case", `Photograph showing the ${p} being used for its intended purpose, hands only (no faces), realistic environment, clear view of how it works.`),
    mk("clean_ecommerce", `Clean ecommerce photograph of the ${p} centred on a pure white background, product filling about 80% of the frame, soft shadowless lighting, front view, sharp focus, true-to-life colours.`, ["A plain white or light background with the item filling most of the frame suits marketplace main images."]),
  ];
}

// ---------------------------------------------------------------------------
// Image quality
// ---------------------------------------------------------------------------

/** Measured from the user's own image in the browser (see components/intelligence/creative/measure-image). */
export interface ImageMetrics {
  width: number;
  height: number;
  /** 0–255 */
  meanLuminance: number;
  /** Standard deviation of luminance, 0–~128. */
  contrast: number;
  clippedHighlightsPct: number;
  clippedShadowsPct: number;
  /** 0–1: how uniform the outer border pixels are. */
  edgeUniformity: number;
  /** 0–1: how close the border pixels are to white. */
  backgroundWhiteness: number;
  /** 0–1: bounding box of non-background pixels ÷ frame area. */
  subjectFillRatio: number;
  /** 0–1: share of pixels on strong edges (clutter proxy). */
  edgeDensity: number;
  subjectTouchesEdge: boolean;
}

/** The user's own declarations — null means "not answered". */
export interface ImageChecks {
  hasAddedText: boolean | null;
  hasWatermark: boolean | null;
  hasBorder: boolean | null;
  hasAddedLogoOrBadge: boolean | null;
  hasFlag: boolean | null;
  showsScaleReference: boolean | null;
  isAiGenerated: boolean | null;
  accuratelyRepresentsItem: boolean | null;
}

export const EMPTY_CHECKS: ImageChecks = {
  hasAddedText: null,
  hasWatermark: null,
  hasBorder: null,
  hasAddedLogoOrBadge: null,
  hasFlag: null,
  showsScaleReference: null,
  isAiGenerated: null,
  accuratelyRepresentsItem: null,
};

export const IMAGE_SIZE_RULES = { minLongestSide: 500, recommendedLongestSide: 1600 } as const;

export interface ImageAssessment {
  key: "visibility" | "crop" | "clutter" | "lighting" | "realism" | "background" | "scale" | "resolution" | "policy";
  label: string;
  score: number | null;
  detail: string;
}

export interface ImageQualityResult {
  score: ExplainedScore;
  assessments: ImageAssessment[];
  policyRisk: "none" | "low" | "high" | "unknown";
  policyIssues: string[];
}

const WEIGHTS: Record<ImageAssessment["key"], number> = { visibility: 0.16, crop: 0.1, clutter: 0.1, lighting: 0.14, realism: 0.1, background: 0.1, scale: 0.05, resolution: 0.15, policy: 0.1 };

export function scoreImage(input: ImageMetrics & ImageChecks): ImageQualityResult {
  const a: ImageAssessment[] = [];
  const longest = Math.max(input.width, input.height);

  const resolution = longest >= IMAGE_SIZE_RULES.recommendedLongestSide ? 100 : longest >= IMAGE_SIZE_RULES.minLongestSide ? Math.round(55 + (45 * (longest - 500)) / 1100) : Math.round((longest / 500) * 30);
  a.push({
    key: "resolution",
    label: "Resolution",
    score: resolution,
    detail:
      longest < IMAGE_SIZE_RULES.minLongestSide
        ? `${input.width}×${input.height}px — below eBay's 500px minimum on the longest side`
        : longest < IMAGE_SIZE_RULES.recommendedLongestSide
          ? `${input.width}×${input.height}px — meets the 500px minimum; 1600px+ is recommended for zoom`
          : `${input.width}×${input.height}px — large enough for zoom`,
  });

  const fill = input.subjectFillRatio;
  const visibility = fill >= 0.55 && fill <= 0.92 ? 100 : fill < 0.55 ? Math.round(clamp((fill / 0.55) * 100, 0, 100)) : 75;
  a.push({ key: "visibility", label: "Product visibility", score: visibility, detail: `Product fills about ${Math.round(fill * 100)}% of the frame${fill < 0.4 ? " — too small" : fill > 0.92 ? " — very tight" : ""}` });

  a.push({ key: "crop", label: "Crop", score: input.subjectTouchesEdge ? 45 : 95, detail: input.subjectTouchesEdge ? "The product touches the edge of the frame — part of it may be cut off" : "The product sits inside the frame" });

  const clutter = Math.round(clamp(100 - Math.max(0, input.edgeDensity - 0.08) * 400, 0, 100));
  a.push({ key: "clutter", label: "Clutter", score: clutter, detail: input.edgeDensity > 0.2 ? "Busy image — lots of competing detail" : input.edgeDensity > 0.12 ? "Some background detail" : "Clean and uncluttered" });

  const lumOk = input.meanLuminance >= 110 && input.meanLuminance <= 225 ? 1 : input.meanLuminance < 110 ? input.meanLuminance / 110 : (255 - input.meanLuminance) / 30;
  const contrastOk = clamp(input.contrast / 45, 0, 1);
  const clipPenalty = clamp((input.clippedHighlightsPct + input.clippedShadowsPct - 8) / 40, 0, 0.6);
  // white backgrounds legitimately clip highlights — only penalise clipping when the background isn't white
  const lighting = Math.round(100 * clamp(0.55 * lumOk + 0.45 * contrastOk - (input.backgroundWhiteness > 0.85 ? clipPenalty * 0.3 : clipPenalty), 0, 1));
  a.push({ key: "lighting", label: "Lighting", score: lighting, detail: input.meanLuminance < 90 ? "Image looks dark" : lumOk < 0.7 ? "Exposure looks off" : contrastOk < 0.5 ? "Flat, low contrast" : "Bright and even" });

  const background = Math.round(100 * (0.5 * input.edgeUniformity + 0.5 * input.backgroundWhiteness));
  a.push({ key: "background", label: "Background", score: background, detail: background >= 80 ? "Clean, light background" : input.edgeUniformity >= 0.7 ? "Plain but not white/light" : "Busy or uneven background" });

  a.push({
    key: "realism",
    label: "Realism",
    score: input.accuratelyRepresentsItem === null ? null : input.accuratelyRepresentsItem ? 100 : 0,
    detail: input.accuratelyRepresentsItem === null ? "Not answered — confirm the image shows the real item" : input.accuratelyRepresentsItem ? `Confirmed to show the real item${input.isAiGenerated ? " (AI-assisted)" : ""}` : "Doesn't accurately show the real item — don't use it",
  });

  a.push({
    key: "scale",
    label: "Scale communication",
    score: input.showsScaleReference === null ? null : input.showsScaleReference ? 100 : 40,
    detail: input.showsScaleReference === null ? "Not answered" : input.showsScaleReference ? "Shows a scale reference" : "No scale reference — add one image that shows real size",
  });

  const declared = [input.hasAddedText, input.hasWatermark, input.hasBorder, input.hasAddedLogoOrBadge, input.hasFlag];
  const issues: string[] = [];
  if (input.hasAddedText) issues.push("Added text or captions");
  if (input.hasWatermark) issues.push("Watermark");
  if (input.hasBorder) issues.push("Border");
  if (input.hasAddedLogoOrBadge) issues.push("Added logo or badge");
  if (input.hasFlag) issues.push("Flag graphic");
  if (input.accuratelyRepresentsItem === false) issues.push("Doesn't show the real item");
  const answered = declared.filter((d) => d !== null).length;
  const policyRisk: ImageQualityResult["policyRisk"] = issues.length >= 2 || input.accuratelyRepresentsItem === false ? "high" : issues.length === 1 ? "low" : answered === declared.length ? "none" : "unknown";
  a.push({
    key: "policy",
    label: "Policy risk",
    score: policyRisk === "unknown" ? null : policyRisk === "none" ? 100 : policyRisk === "low" ? 50 : 0,
    detail: policyRisk === "unknown" ? "Answer the checklist to assess policy risk" : issues.length ? `Remove: ${issues.join(", ")}` : "No added text, watermarks, borders, logos or flags declared",
  });

  const scored = a.filter((x) => x.score !== null);
  const totalW = scored.reduce((t, x) => t + WEIGHTS[x.key], 0);
  let score = Math.round(scored.reduce((t, x) => t + WEIGHTS[x.key] * (x.score as number), 0) / totalW);
  const reasons: Reason[] = a.map((x) => ({ label: x.label, detail: x.score === null ? `${x.detail} (not scored)` : `${x.detail} — ${x.score}/100`, impact: x.score === null ? "neutral" : x.score >= 70 ? "positive" : x.score < 50 ? "negative" : "neutral" }));
  if (longest < IMAGE_SIZE_RULES.minLongestSide) {
    score = Math.min(score, 40);
    reasons.push({ label: "Cap", detail: "Images below 500px can't score above 40", impact: "negative" });
  }
  if (policyRisk === "high") {
    score = Math.min(score, 35);
    reasons.push({ label: "Cap", detail: "High policy risk caps the score at 35", impact: "negative" });
  }
  const unknowns = a.length - scored.length;
  return {
    score: {
      key: "imageQuality",
      label: "Image quality",
      score,
      direction: "higher-better",
      summary: score >= 75 ? "Strong listing image" : score >= 50 ? "Usable — a few improvements possible" : "Needs work before listing",
      reasons,
      confidence: computeConfidence({ freshnessHours: 0, supportingPoints: scored.length, pointsForFullSupport: a.length, minimumPoints: 3, providerReliability: unknowns ? 0.75 : 0.9 }),
    },
    assessments: a,
    policyRisk,
    policyIssues: issues,
  };
}
