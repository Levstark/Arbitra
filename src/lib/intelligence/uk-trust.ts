import { computeConfidence, type ExplainedScore, type ListingDraft, type ProductFacts, type Reason } from "./core";

/**
 * UK trust & conversion guidance (section 14).
 *
 * Legitimate trust improvements only: accurate item location, realistic delivery, tracked
 * postage, clear returns, complete item specifics, clear dimensions, professional images,
 * accurate descriptions. Never recommends implying UK origin or UK dispatch that isn't true,
 * and never suggests trust badges the seller hasn't earned.
 */

export type TrustStatus = "missing" | "ok" | "unknown";

export interface TrustRecommendation {
  id: string;
  title: string;
  detail: string;
  priority: "high" | "medium" | "low";
  status: TrustStatus;
}

export interface UkTrustResult {
  recommendations: TrustRecommendation[];
  warnings: string[];
  score: ExplainedScore;
}

const UK_CODES = new Set(["GB", "UK"]);
const UK_CLAIM = /\b(uk seller|uk stock|uk based|uk[- ]?business|ships? from (the )?uk|dispatched from (the )?uk|fast uk delivery|uk warehouse|british seller|made in (the )?uk|made in britain)\b/i;
const BADGE_CLAIM = /\b(top[- ]rated seller|ebay guaranteed|official (ebay )?partner|verified seller|trusted seller|100% genuine)\b/i;
const DIMENSION_TEXT = /\b\d+(\.\d+)?\s?(cm|mm|m|in|inch|inches|ft)\b|\bdimensions?\b/i;

const has = (v: string | null | undefined) => Boolean(v && v.trim());

export function ukTrustGuidance(draft: ListingDraft, facts?: ProductFacts | null): UkTrustResult {
  const recs: TrustRecommendation[] = [];
  const warnings: string[] = [];
  const reasons: Reason[] = [];
  const text = [draft.title, draft.description ?? "", ...draft.bullets].join(" \n ");
  const loc = draft.itemLocationCountry?.trim().toUpperCase() || null;
  const inUk = loc ? UK_CODES.has(loc) : null;

  // 1. Accurate item location
  if (loc === null) {
    recs.push({ id: "location", title: "State the real item location", detail: "Buyers see where an item ships from. Set it to where the stock actually is — your supplier's warehouse if you dropship.", priority: "high", status: "unknown" });
  } else if (inUk) {
    recs.push({ id: "location", title: "UK item location set", detail: "Keep it accurate: only use a UK location when the item genuinely ships from the UK.", priority: "low", status: "ok" });
    reasons.push({ label: "Item location", detail: "Ships from the UK", impact: "positive" });
  } else {
    recs.push({
      id: "location",
      title: `Show the real location (${loc}) and realistic delivery times`,
      detail: "The item ships from outside the UK. Say so clearly, give honest delivery estimates and mention any import charges — don't imply UK stock or UK dispatch.",
      priority: "high",
      status: "ok",
    });
    reasons.push({ label: "Item location", detail: `Ships from ${loc} — clear expectations matter more`, impact: "neutral" });
  }
  if (UK_CLAIM.test(text)) {
    const claim = UK_CLAIM.exec(text)?.[0] ?? "UK claim";
    if (inUk === false) warnings.push(`"${claim}" is misleading: the item location is ${loc}. Remove it — it misrepresents where the item ships from.`);
    else if (inUk === null) warnings.push(`"${claim}" — only keep this if it is true. Set the item location so buyers can verify it.`);
  }
  if (BADGE_CLAIM.test(text)) {
    warnings.push(`"${BADGE_CLAIM.exec(text)?.[0]}" typed into the listing looks like a trust badge. Only eBay can award badges — remove claims you can't verify.`);
  }

  // 2. Realistic delivery
  if (draft.dispatchDays === null) {
    recs.push({ id: "delivery", title: "Set a realistic dispatch time", detail: "Use your supplier's real handling time plus a buffer; late deliveries hurt trust and seller performance.", priority: "high", status: "unknown" });
  } else {
    const ok = draft.dispatchDays <= 3;
    recs.push({ id: "delivery", title: ok ? `Dispatch within ${draft.dispatchDays} day${draft.dispatchDays === 1 ? "" : "s"}` : `Dispatch time is ${draft.dispatchDays} days — make it prominent`, detail: ok ? "Keep it achievable every time." : "Long handling times are fine if they're honest — state them clearly up front.", priority: ok ? "low" : "medium", status: "ok" });
    reasons.push({ label: "Dispatch time", detail: `${draft.dispatchDays} day(s)`, impact: ok ? "positive" : "neutral" });
  }

  // 3. Tracked postage
  if (draft.trackedPostage === null) recs.push({ id: "tracked", title: "Consider tracked postage", detail: "Tracking gives buyers confidence and protects you in 'item not received' cases.", priority: "medium", status: "unknown" });
  else if (!draft.trackedPostage) recs.push({ id: "tracked", title: "Use tracked postage", detail: "Untracked services make delivery disputes hard to resolve.", priority: "medium", status: "missing" });
  else reasons.push({ label: "Tracked postage", detail: "Yes", impact: "positive" });

  // 4. Clear returns
  if (draft.returnsAccepted === null) recs.push({ id: "returns", title: "Show a clear returns policy", detail: "State the returns window and who pays return postage. Business sellers must also honour UK consumer rights (most distance purchases can be cancelled within 14 days).", priority: "high", status: "unknown" });
  else if (!draft.returnsAccepted) recs.push({ id: "returns", title: "Accept returns", detail: "Business sellers in the UK must honour statutory cancellation rights anyway (14 days for most distance sales) — a clear policy builds trust.", priority: "high", status: "missing" });
  else {
    reasons.push({ label: "Returns", detail: `${draft.returnWindowDays ? `${draft.returnWindowDays}-day ` : ""}returns accepted${draft.freeReturns ? ", free" : ""}`, impact: "positive" });
    if (draft.returnWindowDays !== null && draft.returnWindowDays < 30) recs.push({ id: "returns", title: "Consider a 30-day returns window", detail: "Only offer what you can honour with your supplier.", priority: "low", status: "ok" });
  }

  // 5. Complete item specifics
  const filled = Object.values(draft.itemSpecifics).filter(has).length;
  if (filled < 5) recs.push({ id: "specifics", title: "Complete the item specifics", detail: `Only ${filled} item specific${filled === 1 ? "" : "s"} filled. Brand, model/MPN, EAN, colour, size, material and dimensions help buyers trust what they're getting.`, priority: "high", status: "missing" });
  else reasons.push({ label: "Item specifics", detail: `${filled} filled`, impact: "positive" });

  // 6. Clear dimensions
  const dimsKnown = DIMENSION_TEXT.test(text) || Object.keys(draft.itemSpecifics).some((k) => /dimension|size|length|width|height/i.test(k) && has(draft.itemSpecifics[k])) || Boolean(facts && Object.keys(facts.specs).some((k) => /dimension/i.test(k)));
  if (!dimsKnown) recs.push({ id: "dimensions", title: "State the dimensions", detail: "'Smaller than expected' is a common return reason — give exact measurements from the product data (never estimate them).", priority: "medium", status: "missing" });

  // 7. Professional images
  if (draft.imageCount === null) recs.push({ id: "images", title: "Add several clear photos", detail: "Show the real item from several angles on a clean background, plus a scale reference. Use photos you have the rights to.", priority: "medium", status: "unknown" });
  else if (draft.imageCount < 4) recs.push({ id: "images", title: `Add more photos (you have ${draft.imageCount})`, detail: "Several angles, a close-up and a scale shot help buyers judge the item.", priority: "medium", status: "missing" });
  else reasons.push({ label: "Photos", detail: `${draft.imageCount} images`, impact: "positive" });

  // 8. Accurate description
  if (!has(draft.description) || (draft.description ?? "").trim().length < 80) recs.push({ id: "description", title: "Write an accurate description", detail: "Describe exactly what the buyer receives using the product's real specifications — no exaggerated claims.", priority: "medium", status: "missing" });
  else reasons.push({ label: "Description", detail: "Present", impact: "positive" });

  // score: share of the eight trust checks that are in place
  const checks = ["location", "delivery", "tracked", "returns", "specifics", "dimensions", "images", "description"];
  const known = checks.filter((id) => !recs.some((r) => r.id === id && r.status === "unknown"));
  const ok = checks.filter((id) => !recs.some((r) => r.id === id && (r.status === "missing" || r.status === "unknown")));
  const misleading = warnings.length;
  const score = known.length < 3 ? null : Math.max(0, Math.round((ok.length / checks.length) * 100) - misleading * 15);
  if (misleading) reasons.push({ label: "Misleading wording", detail: `${misleading} claim${misleading === 1 ? "" : "s"} to remove (−${misleading * 15})`, impact: "negative" });
  for (const r of recs.filter((x) => x.status !== "ok")) reasons.push({ label: r.title, detail: r.status === "unknown" ? "Not set yet" : "Missing", impact: r.status === "missing" ? "negative" : "neutral" });

  const order = { high: 0, medium: 1, low: 2 } as const;
  return {
    recommendations: recs.sort((a, b) => order[a.priority] - order[b.priority]),
    warnings,
    score: {
      key: "ukTrust",
      label: "UK trust",
      score,
      direction: "higher-better",
      summary: score === null ? "Fill in location, postage and returns to assess trust" : `${ok.length} of ${checks.length} trust basics in place${misleading ? `, ${misleading} misleading claim${misleading === 1 ? "" : "s"}` : ""}`,
      reasons,
      confidence: computeConfidence({ freshnessHours: 0, supportingPoints: known.length, pointsForFullSupport: checks.length, minimumPoints: 3, providerReliability: 0.85 }),
    },
  };
}
