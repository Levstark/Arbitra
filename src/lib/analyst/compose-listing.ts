import { analystConfidence } from "./confidence";
import { buildCase, st, type Draft } from "./case";
import type { AnalystData, ListingBrief } from "./data";
import type { AnalystPlan } from "./planner";
import { EvidencePool, day, provenanceForSource, score } from "./provenance";
import type { DataSource } from "@/lib/domain/types";
import type { ProvenanceClass } from "./types";

/**
 * Listing psychology, title, description and image answers (pure). Built only from the
 * product's own data, your Seller Hub listing title when one is linked, and competitor term
 * popularity — never copied competitor text, never fake urgency, scarcity, badges or reviews.
 */

export function listingIds(l: ListingBrief, pool: EvidencePool, title: string, marketSource: DataSource | null) {
  const k = (x: string) => `l:${l.productId}:${x}`;
  const derived: ProvenanceClass = l.isDemo ? "DEMO" : "INFERRED";
  const base = { subject: title, productId: l.productId, href: `/studio/listing?product=${l.productId}` };
  const sc = (key: string, field: string, s: { score: number | null; summary: string }) => pool.add({ ...base, id: k(key), kind: "listing_quality", provenance: derived, source: "Arbitra Listing Studio / behavioural analysis", field, value: s.score, display: score(s.score), note: s.summary || null });
  return {
    title: pool.add({
      ...base,
      id: k("title"),
      kind: l.basis === "own_listing_title" ? "own_listing" : "listing_quality",
      provenance: l.basis === "own_listing_title" ? "OWN_STORE_VERIFIED" : derived,
      source: l.basis === "own_listing_title" ? "Your Seller Hub listing report" : "Listing Arbitra generates from your product data",
      field: "Title analysed",
      value: l.analysedTitle,
      display: `“${l.analysedTitle}” (${l.analysedTitle.length} chars)`,
      observedAt: l.basis === "own_listing_title" ? l.ownTitleObservedAt : null,
    }),
    titleScore: sc("title-score", "Title score", l.titleScore),
    psychology: sc("psychology", "Conversion psychology score", l.psychology),
    visibility: sc("visibility", "Search visibility score", l.searchVisibility),
    completeness: sc("completeness", "Listing completeness", l.description.completeness),
    readability: sc("readability", "Readability", l.description.readability),
    trust: sc("trust", "UK trust score", l.trust),
    terms: l.marketTerms.length
      ? pool.add({ ...base, id: k("terms"), kind: "listing_quality", provenance: l.isDemo ? "DEMO" : provenanceForSource(marketSource), source: `Word popularity in ${l.competitorCount} competitor titles (counted, never copied)`, field: "Common competitor title terms", value: l.marketTerms.slice(0, 5).map((t) => `${t.term} ${t.sharePct}%`).join(", ") })
      : null,
  };
}

export function listingAnswer(plan: AnalystPlan, data: AnalystData, pool: EvidencePool, draft: Draft) {
  const pid = plan.productIds[0];
  const d = data.dossiers.find((x) => x.productId === pid);
  const l = data.listings.find((x) => x.productId === pid);
  if (!d || (!l && plan.intent !== "IMAGE_CONCEPTS")) {
    draft.headline = "That product isn't in your analysed products.";
    draft.unavailable.push(st("Listing analysis works from a product you've analysed (its own title, specs and features).", [], "warning"));
    return;
  }
  const c = buildCase(d, pool, data);
  draft.format = "structured";
  draft.products = [{ productId: d.productId, title: d.title }];
  draft.isDemo = d.isDemo;
  const reviewProblems = d.evidence?.reviews ? [...d.evidence.reviews.recurringProblems, ...d.evidence.reviews.complaints].slice(0, 3) : [];
  const reviewIds = [c.ids.reviewProblems, c.ids.reviewComplaints].filter((x): x is string => Boolean(x));

  if (plan.intent === "IMAGE_CONCEPTS") {
    const cr = data.creative.find((x) => x.productId === pid);
    if (!cr) {
      draft.headline = "No product facts to build image concepts from.";
      return;
    }
    const factsId = pool.add({ id: `cr:${pid}:facts`, kind: "listing_quality", provenance: d.isDemo ? "DEMO" : provenanceForSource(cr.facts.source as DataSource), source: "Your product's own data", subject: d.title, productId: pid, field: "Product facts used", value: [cr.facts.brand, cr.facts.colour, cr.facts.size, cr.facts.material].filter(Boolean).join(", ") || `${cr.facts.featureCount} features`, href: `/studio/creative?product=${pid}` });
    draft.headline = `${cr.prompts.length} image concepts for “${d.title}”, built from its own facts`;
    draft.opportunity = cr.prompts.map((p) => st(`${p.title}: ${p.prompt.length > 180 ? `${p.prompt.slice(0, 177)}…` : p.prompt}`, [factsId]));
    if (reviewProblems.length) {
      draft.why.push(st(`Buyers raise: ${reviewProblems.join("; ")}. Show the answer visually — e.g. a scale/close-up shot that makes the issue clear.`, reviewIds, "warning"));
      if (reviewProblems.some((r) => /size|small|big|fit|dimension/i.test(r))) draft.next.push(st("Lead with the scale-reference shot: size complaints appear in captured reviews.", reviewIds));
    }
    draft.risks.push(st("Never add text, logos, trust badges, flags or fake “bestseller” stickers to product images — eBay prohibits them and they erode trust.", [factsId]));
    draft.assumptions.push(...cr.notes.slice(0, 3));
    draft.missing.push(st("Image quality of YOUR photos is unknown — measure them in Creative Studio (checked locally in your browser; eBay needs 500px minimum, 1600px recommended).", [], "warning"));
    draft.confidence = analystConfidence({ evidence: pool.cited([factsId, ...reviewIds]), contradictions: 0, missingCritical: ["Your actual photos"], now: data.now, isDemo: d.isDemo });
    draft.followUps = ["What psychological improvements would make this listing stronger?", "How should I structure this title?"];
    return;
  }

  const L = l!;
  const ids = listingIds(L, pool, d.title, d.marketSource);
  const basis = L.basis === "own_listing_title"
    ? st(`Analysed your live title from your Seller Hub listing report (${day(L.ownTitleObservedAt)}). Your description, photos and item specifics aren't in Arbitra, so those parts are judged on the listing Arbitra generates from your product data.`, [ids.title])
    : st("Your live listing isn't in Arbitra (import a Seller Hub listings report to link it), so this reviews the listing Arbitra generates from your product's own data.", [ids.title], "warning");

  switch (plan.intent) {
    case "TITLE_STRUCTURE": {
      draft.headline = `Title score ${score(L.titleScore.score)} — ${L.suggestedTitles.length ? "a stronger structure is available" : "no alternative needed"}`;
      draft.why = [basis, st(`Title: ${L.titleScore.summary}`, [ids.titleScore, ids.title]), ...L.titleScore.reasons.filter((r) => r.impact === "negative").slice(0, 3).map((r) => st(`${r.label}: ${r.detail}`, [ids.titleScore], "warning"))];
      draft.opportunity = L.suggestedTitles.slice(0, 3).map((t) => st(`${t.style}: “${t.text}” (${t.text.length}/80) — ${t.rationale}`, [ids.titleScore], "positive"));
      const add = L.marketTerms.filter((t) => t.supported && !t.inTitle).slice(0, 4);
      const skip = L.marketTerms.filter((t) => !t.supported).slice(0, 3);
      if (add.length) draft.next.push(st(`Consider adding ${add.map((t) => `“${t.term}” (${t.sharePct}% of competitor titles)`).join(", ")} — your product data supports them.`, [ids.terms]));
      if (skip.length) draft.risks.push(st(`Don't add ${skip.map((t) => `“${t.term}”`).join(", ")} just because competitors use ${skip.length === 1 ? "it" : "them"} — your product data doesn't support ${skip.length === 1 ? "it" : "them"}.`, [ids.terms], "warning"));
      draft.assumptions.push("Structure used: brand → product type → key spec/size → variant → compatibility, front-loaded in the first 40 characters, max 80. Competitor titles are only counted for word popularity, never copied.");
      draft.followUps = ["What weaknesses exist in this description?", "What psychological improvements would make this listing stronger?"];
      break;
    }
    case "DESCRIPTION_WEAKNESSES": {
      draft.headline = `${L.description.missingSpecifics.length + L.description.placeholders.length + L.trust.missing.length} gap${L.description.missingSpecifics.length + L.description.placeholders.length + L.trust.missing.length === 1 ? "" : "s"} in the listing content for “${d.title}”`;
      draft.why = [basis, st(`Completeness ${score(L.description.completeness.score)} — ${L.description.completeness.summary}`, [ids.completeness]), st(`Readability ${score(L.description.readability.score)} — ${L.description.readability.summary}`, [ids.readability])];
      if (L.description.placeholders.length) draft.missing.push(st(`Facts only you can supply (left as placeholders, never invented): ${L.description.placeholders.slice(0, 6).join(", ")}.`, [ids.completeness], "warning"));
      if (L.description.missingSpecifics.length) draft.missing.push(st(`Item specifics missing from your product data: ${L.description.missingSpecifics.slice(0, 8).join(", ")}.`, [ids.completeness], "warning"));
      draft.risks = [...L.description.warnings.map((w) => st(w, [ids.completeness], "warning")), ...L.trust.missing.slice(0, 4).map((t) => st(`${t.title}: ${t.detail}`, [ids.trust], "warning"))];
      if (reviewProblems.length) draft.next.push(st(`Address what buyers complain about directly in the description: ${reviewProblems.join("; ")}.`, reviewIds));
      draft.next.push(st("Open Listing Studio to edit the generated description with these fixes.", [ids.completeness]));
      draft.followUps = ["How should I structure this title?", "What image concepts would improve trust and click-through?"];
      break;
    }
    default: {
      // LISTING_PSYCHOLOGY
      draft.headline = `Conversion psychology ${score(L.psychology.score)} for “${d.title}” — ${L.psychology.recommendations.length} ethical improvement${L.psychology.recommendations.length === 1 ? "" : "s"}`;
      draft.why = [basis, st(L.psychology.summary, [ids.psychology]), ...L.psychology.weakest.map((w) => st(`${w.label} ${score(w.score)} — ${w.summary}`, [ids.psychology], "warning"))];
      const pri = { high: 0, medium: 1, low: 2 } as Record<string, number>;
      draft.opportunity = [...L.psychology.recommendations].sort((a, b) => (pri[a.priority] ?? 3) - (pri[b.priority] ?? 3)).slice(0, 6).map((r) => st(`${r.title} (${r.priority}): ${r.detail}`, [ids.psychology], "positive"));
      draft.risks = L.psychology.warnings.map((w) => st(`“${w.text}”: ${w.issue} — ${w.suggestion}`, [ids.psychology], "warning"));
      // cross: listing quality × trust signals
      const trustGap = L.trust.missing.length;
      draft.cross.push({ key: "listing_trust", dimensions: ["Listing quality", "Trust signals"], stance: (L.psychology.score ?? 0) >= 60 && trustGap <= 1 ? "supports" : trustGap >= 3 ? "warns" : "neutral", title: "Listing quality × trust", text: `Psychology ${score(L.psychology.score)} with ${trustGap} missing trust signal${trustGap === 1 ? "" : "s"}${trustGap ? ` (${L.trust.missing.slice(0, 3).map((t) => t.title).join(", ")})` : ""}.`, evidenceIds: [ids.psychology, ids.trust], missing: [], productId: d.productId });
      // cross: seller behaviour (competitor titles) × listing psychology
      if (ids.terms) draft.cross.push({ key: "competitors_psychology", dimensions: ["Seller behaviour", "Listing psychology"], stance: "neutral", title: "What competitors emphasise", text: `Competitor titles most often use ${L.marketTerms.slice(0, 4).map((t) => `“${t.term}”`).join(", ")}; use them only where your product data supports them.`, evidenceIds: [ids.terms], missing: [], productId: d.productId });
      if (reviewProblems.length) draft.cross.push({ key: "reviews_listing", dimensions: ["Review complaints", "Listing content"], stance: "warns", title: "Pre-empt buyer objections", text: `Captured reviews raise ${reviewProblems.join("; ")} — answer these in the title, bullets or photos.`, evidenceIds: reviewIds, missing: [], productId: d.productId });
      draft.why.push(st(`Search visibility (kept separate) ${score(L.searchVisibility.score)} — ${L.searchVisibility.summary}`, [ids.visibility]));
      draft.assumptions.push(L.psychology.disclaimer, "Ethical guardrails: no fake scarcity or urgency, no fake reviews or badges, no misleading UK-location or pricing claims.");
      draft.next.push(st("Apply the high-priority items in Listing Studio → Psychology, then re-check the score.", [ids.psychology]));
      draft.followUps = ["How should I structure this title?", "What image concepts would improve trust and click-through?"];
    }
  }
  if (d.isDemo) draft.notes.push("Product data is DEMO data — suggestions illustrate the method only.");
  draft.confidence = analystConfidence({ evidence: pool.all().filter((e) => e.id.startsWith(`l:${pid}:`) || reviewIds.includes(e.id)), contradictions: 0, missingCritical: L.basis === "generated" ? ["Your live listing text"] : [], now: data.now, isDemo: d.isDemo });
}
