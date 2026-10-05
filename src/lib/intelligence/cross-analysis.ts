import { computeConfidence, type Confidence, type ListingDraft, type MarketContext } from "./core";
import type { ReviewAnalysis, ReviewExample, ThemeItem, ThemeKey } from "./reviews";

/**
 * Psychology + Review cross-analysis (section 12).
 *
 * Cross-references what customers actually complain about (or say they didn't know) with
 * what competing listings make visible. When the same information gap recurs in reviews
 * AND most competitors don't address it, that's an UNMET BUYER INFORMATION NEED.
 * Never promises conversion gains — it points at information buyers are missing.
 */

export interface CrossInsight {
  kind: "UNMET_BUYER_INFORMATION_NEED";
  theme: ThemeKey;
  label: string;
  customerEvidence: { mentions: number; share: number; examples: ReviewExample[]; sources: Array<{ source: string; count: number }> };
  competitorGap: { covered: number; total: number; share: number | null; detail: string };
  /** Whether the user's own draft already covers the information (null = no draft given). */
  draftCovers: boolean | null;
  recommendation: string;
  confidence: Confidence;
  caveat: string;
}

/** Which listing information answers each review theme, and how to detect it in titles / item specifics. */
interface InfoNeed {
  label: string;
  /** Regex over competitor titles + draft text. */
  text: RegExp;
  /** Item-specific names that expose the information. */
  aspects: RegExp;
  recommendation: string;
}

const INFO_NEEDS: Partial<Record<ThemeKey, InfoNeed>> = {
  size_fit: {
    label: "Size and dimensions",
    text: /\b\d+(\.\d+)?\s?(cm|mm|m|in|inch|inches|"|ft|litre|liter|l|ml)\b|\b(dimensions?|measures?|size guide|uk size)\b/i,
    aspects: /dimension|size|length|width|height|depth|diameter|capacity/i,
    recommendation: "State exact dimensions (and capacity, if relevant) in the title or item specifics and show the item next to a familiar object for scale.",
  },
  compatibility: {
    label: "Compatibility",
    text: /\b(compatible with|fits|for (iphone|samsung|ipad|model)|works with)\b/i,
    aspects: /compatib|model|fits/i,
    recommendation: "List exactly which models or devices it works with — and any it doesn't — in the item specifics and the first lines of the description.",
  },
  packaging: {
    label: "What's in the box",
    text: /\b(pack of|set of|\d+\s?(pcs|pieces|pack)|includes|in the box|bundle)\b/i,
    aspects: /number of (items|pieces)|quantity|includes|unit|set/i,
    recommendation: "Spell out what's in the box (quantity and every included part) so expectations match what arrives.",
  },
  missing_parts: {
    label: "Included parts",
    text: /\b(includes|in the box|comes with|\d+\s?(pcs|pieces))\b/i,
    aspects: /includes|number of (items|pieces)|accessor/i,
    recommendation: "List every included part and accessory, and state clearly anything that must be bought separately.",
  },
  battery: {
    label: "Battery and power",
    text: /\b(\d+\s?mah|battery|rechargeable|usb|mains|plug|hours? (of )?(use|battery))\b/i,
    aspects: /battery|power|voltage|charging/i,
    recommendation: "State the power source, battery capacity and realistic run time — and whether batteries are included.",
  },
  material: {
    label: "Material",
    text: /\b(stainless steel|cotton|wood|wooden|bamboo|plastic|abs|silicone|glass|ceramic|leather|polyester|aluminium|metal)\b/i,
    aspects: /material|fabric/i,
    recommendation: "Name the material accurately (and thickness or weight if known) so buyers can judge quality before buying.",
  },
  quality: {
    label: "Build quality details",
    text: /\b(stainless steel|solid|heavy[- ]duty|thick|reinforced|cotton|wood|metal)\b/i,
    aspects: /material|weight|thickness/i,
    recommendation: "Describe materials and construction factually and show close-up photos of the real item.",
  },
  instructions: {
    label: "Setup and instructions",
    text: /\b(easy (to )?(install|assemble|set ?up)|instructions?|no tools|setup)\b/i,
    aspects: /assembly|installation|instructions/i,
    recommendation: "Explain setup in a few plain steps and say whether instructions (and in which language) are included.",
  },
  appearance: {
    label: "Colour and appearance",
    text: /\b(black|white|grey|gray|silver|gold|blue|red|green|pink|natural|clear|colou?r)\b/i,
    aspects: /colou?r|finish|pattern/i,
    recommendation: "Name the exact colour/finish and use true-to-life photos of the actual item in natural light.",
  },
  noise: {
    label: "Noise level",
    text: /\b(quiet|silent|\d+\s?db|low noise)\b/i,
    aspects: /noise|decibel/i,
    recommendation: "If the noise level is known, state it (e.g. in dB) rather than vague claims; otherwise avoid 'silent' wording.",
  },
};

/** Minimum recurring customer evidence before we call it a need. */
export const CROSS_THRESHOLDS = { minMentions: 2, minShare: 0.05, lowCoverage: 0.5 } as const;

const CAVEAT = "Based on the reviews you provided and the competitor listings Arbitra matched. Clearer information may reduce questions and returns; it doesn't guarantee more sales.";

function coverage(need: InfoNeed, market: MarketContext): { covered: number; total: number } {
  const total = market.competitorTitles.length;
  let covered = 0;
  for (let i = 0; i < total; i++) {
    const title = market.competitorTitles[i] ?? "";
    const aspects = market.competitorAspectKeys[i] ?? [];
    if (need.text.test(title) || aspects.some((a) => need.aspects.test(a))) covered++;
  }
  return { covered, total };
}

function draftCovers(need: InfoNeed, draft: ListingDraft): boolean {
  const text = [draft.title, draft.description ?? "", ...draft.bullets].join(" \n ");
  return need.text.test(text) || Object.keys(draft.itemSpecifics).some((k) => need.aspects.test(k) && Boolean(draft.itemSpecifics[k]?.trim()));
}

/** Combine complaint + unmet-need evidence per theme (distinct reviews counted once). */
function evidenceByTheme(analysis: ReviewAnalysis): Map<ThemeKey, ThemeItem[]> {
  const out = new Map<ThemeKey, ThemeItem[]>();
  for (const item of [...analysis.unmetInformationNeeds, ...analysis.customersComplainAbout, ...analysis.returnRiskSignals, ...analysis.buyerObjections]) {
    const arr = out.get(item.theme) ?? [];
    arr.push(item);
    out.set(item.theme, arr);
  }
  return out;
}

export function crossAnalyse(analysis: ReviewAnalysis, market: MarketContext | null, draft?: ListingDraft | null): CrossInsight[] {
  if (!analysis.totalReviews) return [];
  const insights: CrossInsight[] = [];
  for (const [theme, items] of evidenceByTheme(analysis)) {
    const need = INFO_NEEDS[theme];
    if (!need) continue;
    const ids = new Set(items.flatMap((i) => i.reviewRefs.map((r) => r.id)));
    const mentions = ids.size;
    const share = mentions / analysis.totalReviews;
    if (mentions < CROSS_THRESHOLDS.minMentions || share < CROSS_THRESHOLDS.minShare) continue;

    let gap: CrossInsight["competitorGap"];
    if (!market || market.competitorTitles.length === 0) {
      gap = { covered: 0, total: 0, share: null, detail: "Competitor coverage unknown — no matched competitor listings to compare" };
    } else {
      const c = coverage(need, market);
      const s = c.covered / c.total;
      if (s >= CROSS_THRESHOLDS.lowCoverage) continue; // competitors already address it — not an unmet need
      gap = { covered: c.covered, total: c.total, share: s, detail: `${c.covered} of ${c.total} matched competitor listing${c.total === 1 ? "" : "s"} show ${need.label.toLowerCase()} in the title or item specifics` };
    }

    const examples: ReviewExample[] = [];
    const seen = new Set<string>();
    for (const i of items) {
      for (const e of i.examples) {
        if (seen.has(e.reviewId) || examples.length >= 3) continue;
        seen.add(e.reviewId);
        examples.push(e);
      }
    }
    const sources = new Map<string, number>();
    for (const i of items) for (const p of i.provenance) sources.set(p.source, Math.max(sources.get(p.source) ?? 0, p.count));

    const confidence = computeConfidence({
      freshnessHours: null,
      supportingPoints: mentions,
      pointsForFullSupport: 8,
      minimumPoints: CROSS_THRESHOLDS.minMentions,
      providerReliability: gap.share === null ? 0.5 : 0.85,
    });
    insights.push({
      kind: "UNMET_BUYER_INFORMATION_NEED",
      theme,
      label: need.label,
      customerEvidence: { mentions, share: Math.round(share * 1000) / 1000, examples, sources: [...sources.entries()].map(([source, count]) => ({ source, count })) },
      competitorGap: gap,
      draftCovers: draft ? draftCovers(need, draft) : null,
      recommendation: need.recommendation,
      confidence,
      caveat: CAVEAT,
    });
  }
  return insights.sort((a, b) => b.customerEvidence.mentions - a.customerEvidence.mentions);
}
