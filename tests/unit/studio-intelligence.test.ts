import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { productAutopsy } from "@/lib/intelligence/autopsy";
import { analyseBehaviour, detectDarkPatterns, ETHICAL_GUARDRAILS, violatesGuardrails } from "@/lib/intelligence/behavioural";
import { factsFromAnalysis, marketContextFromAnalysis } from "@/lib/intelligence/context";
import { computeConfidence, emptyDraft, type ListingDraft, type MarketContext, type ProductFacts } from "@/lib/intelligence/core";
import { creativePrompts, EMPTY_CHECKS, NEGATIVE_BASE, scoreImage, type ImageMetrics } from "@/lib/intelligence/creative";
import { crossAnalyse } from "@/lib/intelligence/cross-analysis";
import { competitorListingQuality, draftFromGenerated, EBAY_TITLE_LIMIT, generateListing, scoreTitle } from "@/lib/intelligence/listing-studio";
import { detectProductRisks } from "@/lib/intelligence/product-risk";
import { analyseReviews, parseReviews } from "@/lib/intelligence/reviews";
import { ukTrustGuidance } from "@/lib/intelligence/uk-trust";
import { demoAnalysis, liveLikeAnalysisWithoutSales } from "../helpers/analysis-fixture";

const NOW = new Date("2026-10-05T10:00:00Z");

const facts = (over: Partial<ProductFacts> = {}): ProductFacts => ({
  title: "Breezo Portable Desk Fan, USB Rechargeable 4000mAh Quiet Mini Fan with 3 Speeds, Black",
  brand: "Breezo",
  model: "BZ-400",
  mpn: "BZ-400",
  gtin: null,
  category: "Home, Furniture & DIY",
  colour: "Black",
  size: null,
  material: null,
  specs: { Colour: "Black", "Battery capacity": "4000mAh" },
  features: ["3 speed settings", "USB-C rechargeable 4000mAh battery", "90° tilt head"],
  source: "user",
  ...over,
});

const market = (over: Partial<MarketContext> = {}): MarketContext => ({
  currency: "GBP",
  competitorTitles: ["Breezo Portable Desk Fan USB Rechargeable Quiet Black", "Mini Desk Fan Rechargeable USB Cooling Fan Office Home Turbo Breeze", "Portable USB Fan Rechargeable Desk Fan Quiet Turbo Breeze Silent"],
  competitorAspectKeys: [["Brand", "Colour"], ["Brand"], []],
  medianPrice: 21,
  lowestPrice: 19.99,
  breakEvenPrice: 15,
  minViablePrice: 18,
  freeShippingPct: 80,
  competitorCount: 3,
  isDemo: false,
  ...over,
});

const deepClean = (v: unknown) => !/\bNaN\b|\bundefined\b|Infinity|\[object Object\]/.test(JSON.stringify(v));

describe("data confidence levels", () => {
  it("maps evidence to VERY HIGH → INSUFFICIENT DATA", () => {
    expect(computeConfidence({ freshnessHours: 2, supportingPoints: 8, providerReliability: 1, matchQuality: 95, observations: 5 }).level).toBe("VERY_HIGH");
    expect(computeConfidence({ freshnessHours: 2, supportingPoints: 0, providerReliability: 1 }).level).toBe("INSUFFICIENT_DATA");
    const stale = computeConfidence({ freshnessHours: 24 * 30, supportingPoints: 2, providerReliability: 0.8, matchQuality: 70, observations: 1 });
    expect(["LOW", "MEDIUM"]).toContain(stale.level);
    const conflicted = computeConfidence({ freshnessHours: 2, supportingPoints: 8, providerReliability: 1, conflictingSignals: 3 });
    expect(conflicted.score).toBeLessThan(computeConfidence({ freshnessHours: 2, supportingPoints: 8, providerReliability: 1 }).score);
    // estimates/demo can never give top confidence
    expect(computeConfidence({ freshnessHours: 1, supportingPoints: 20, providerReliability: 0.3, matchQuality: 100 }).score).toBeLessThanOrEqual(55);
  });
});

describe("Listing Studio", () => {
  const out = generateListing(facts(), market());

  it("keeps the supplier's leading material/modifier in front of the product type", () => {
    const plain = { brand: null, model: null, mpn: null, gtin: null, category: null, colour: null, size: null, material: null, specs: {}, features: [], source: "user" as const };
    expect(generateListing({ ...plain, title: "Steel Desktop Pen Holder" }, null).titles.balanced.text).toBe("Steel Desktop Pen Holder");
    expect(generateListing({ ...plain, title: "Bamboo Bath Mat Non Slip 60x40cm", material: "Bamboo", size: "60x40cm" }, null).titles.balanced.text).toMatch(/^Bamboo Bath Mat/);
  });

  it("keeps every title within 80 characters and never repeats a word", () => {
    for (const t of [out.titles.balanced, out.titles.searchFocused, out.titles.conversionFocused, ...out.titles.alternates]) {
      expect(t.text.length).toBeLessThanOrEqual(EBAY_TITLE_LIMIT);
      const w = t.text.toLowerCase().split(/\s+/).filter((x) => x.length > 2);
      expect(new Set(w).size).toBe(w.length);
    }
  });

  it("never adds a popular competitor term the product's own data doesn't support, and copies no competitor phrase", () => {
    // "Turbo Breeze" appears in 2/3 competitor titles but nowhere in the product data
    for (const t of [out.titles.balanced, out.titles.searchFocused, out.titles.conversionFocused]) {
      expect(t.text.toLowerCase()).not.toContain("turbo");
      expect(t.text.toLowerCase()).not.toContain("silent");
    }
    const own = facts().title.toLowerCase();
    for (const comp of market().competitorTitles) {
      const w = comp.toLowerCase().split(/\s+/);
      for (let i = 0; i + 4 <= w.length; i++) {
        const seq = w.slice(i, i + 4).join(" ");
        if (own.includes(seq)) continue;
        expect(out.description.text.toLowerCase()).not.toContain(seq);
        expect(out.titles.balanced.text.toLowerCase()).not.toContain(seq);
      }
    }
  });

  it("warns about a missing GTIN and uses placeholders instead of inventing seller details", () => {
    expect(out.warnings.join(" ")).toMatch(/GTIN|EAN|barcode/i);
    expect(out.description.placeholders.length).toBeGreaterThan(0);
    expect(out.description.text).not.toMatch(/\b\d+(\.\d+)?\s?kg\b/); // weight never invented
  });

  it("pricing warns when the minimum viable price is above the market median", () => {
    const p = generateListing(facts(), market({ minViablePrice: 30, medianPrice: 21 })).pricing;
    expect(p.status).toBe("BELOW_MIN_VIABLE");
    expect(generateListing(facts(), null).pricing.status).toBe("INSUFFICIENT_DATA");
  });

  it("penalises spam, caps and stuffing in titles", () => {
    const good = scoreTitle("Breezo BZ-400 Portable Desk Fan USB Rechargeable 4000mAh 3 Speed Black", facts(), market()).score!;
    const spam = scoreTitle("L@@K!!! BEST CHEAP FAN FAN FAN DESK FAN WOW", facts(), market()).score!;
    expect(spam).toBeLessThan(good - 20);
  });

  it("scores the draft's CURRENT title — empty is unscored, edits rescore, never the generated title's score", () => {
    const base = draftFromGenerated(out, facts(), market());
    const empty = generateListing(facts(), market(), { ...base, title: "" });
    expect(empty.scoredOn).toBe("draft");
    expect(empty.scores.title.score).toBeNull();
    expect(empty.scores.title.summary).toMatch(/Enter a title/);
    expect(empty.scores.searchRelevance.score).toBeNull();
    const short = generateListing(facts(), market(), { ...base, title: "Fan" });
    expect(short.scores.title.score).toBe(scoreTitle("Fan", facts(), market()).score);
    expect(short.scores.title.score!).toBeLessThan(out.titles.balanced.score.score! - 30);
    const edited = generateListing(facts(), market(), { ...base, title: "Breezo BZ-400 Portable Desk Fan USB Rechargeable 4000mAh 3 Speed Black" });
    expect(edited.scores.title.score).toBe(scoreTitle("Breezo BZ-400 Portable Desk Fan USB Rechargeable 4000mAh 3 Speed Black", facts(), market()).score);
    // without a draft the scores describe the generated balanced listing
    expect(out.scoredOn).toBe("generated");
    expect(out.scores.title.score).toBe(out.titles.balanced.score.score);
  });

  it("keeps a count with its compound word: '4 Way', '4-Way', '2 Gang' never lose the number", () => {
    const plain = { brand: "STATUS", model: "4WS1M20", mpn: null, gtin: null, category: null, colour: "White", size: null, material: null, specs: {}, features: [], source: "user" as const };
    const titles = (title: string) => {
      const g = generateListing({ ...plain, title }, null);
      return [g.titles.balanced, g.titles.searchFocused, g.titles.conversionFocused, ...g.titles.alternates].map((t) => t.text);
    };
    for (const t of titles("STATUS 4 Way Socket Extension Lead, 1m Cable, White (4WS1M20)")) expect(t).toMatch(/\b4 Way Socket Extension Lead\b/);
    for (const t of titles("STATUS 4-Way Socket Extension Lead 1m White")) expect(t).toMatch(/\b4-Way Socket Extension Lead\b/);
    for (const t of titles("STATUS 2 Gang Extension Lead 5m")) expect(t).toMatch(/\b2 Gang Extension Lead\b/);
    // a plain material modifier is unchanged
    expect(titles("STATUS Steel Desk Lamp")[0]).toMatch(/^STATUS Steel Desk Lamp/);
  });

  it("works on real analyses, without sold data, and produces a draft", async () => {
    const a = await liveLikeAnalysisWithoutSales("B0DEMO0002", NOW);
    const o = generateListing(factsFromAnalysis(a), marketContextFromAnalysis(a, DEFAULT_SETTINGS));
    expect(deepClean(o)).toBe(true);
    const d = draftFromGenerated(o, factsFromAnalysis(a), marketContextFromAnalysis(a, DEFAULT_SETTINGS));
    expect(d.title).toBe(o.titles.balanced.text);
    expect(d.itemLocationCountry).toBeNull(); // seller facts stay unknown
    expect(competitorListingQuality(market({ competitorTitles: [], competitorAspectKeys: [], competitorCount: 0 })).score).toBeNull();
  });
});

describe("UK trust guidance", () => {
  it("never suggests UK claims for non-UK stock and flags misleading wording", () => {
    const draft: ListingDraft = { ...emptyDraft(), title: "Desk fan - UK seller, fast UK delivery", itemLocationCountry: "CN" };
    const r = ukTrustGuidance(draft);
    expect(r.warnings.join(" ")).toMatch(/misleading/i);
    for (const rec of r.recommendations) expect(`${rec.title} ${rec.detail}`).not.toMatch(/\b(add|use|mention|write)\s+["'“]?uk (seller|stock|dispatch)/i);
    expect(r.recommendations.find((x) => x.id === "location")?.title).toMatch(/CN/);
  });

  it("asks for the basics when unknown and flags typed-in badges", () => {
    const r = ukTrustGuidance({ ...emptyDraft(), title: "Fan", description: "Top Rated Seller — 100% genuine" });
    expect(r.recommendations.filter((x) => x.status === "unknown").length).toBeGreaterThanOrEqual(3);
    expect(r.warnings.join(" ")).toMatch(/badge/i);
  });
});

describe("Behavioural commerce", () => {
  const rich: ListingDraft = {
    ...emptyDraft(),
    title: "Breezo BZ-400 Portable Desk Fan USB Rechargeable 4000mAh 3 Speed Black",
    description: "A compact rechargeable desk fan. Dimensions: 15 x 12 x 20 cm. In the box: fan, USB-C cable. Runs on a 4000mAh battery.",
    bullets: ["3 speed settings", "USB-C rechargeable", "90° tilt head"],
    itemSpecifics: { Brand: "Breezo", Model: "BZ-400", Colour: "Black", "Power Source": "Battery", Dimensions: "15 x 12 x 20 cm" },
    imageCount: 8,
    price: 21,
    postagePrice: 0,
    dispatchDays: 1,
    trackedPostage: true,
    returnsAccepted: true,
    returnWindowDays: 30,
    freeReturns: true,
    itemLocationCountry: "GB",
    condition: "New",
    variationCount: 1,
    sellerFeedbackScore: 2500,
    sellerFeedbackPct: 99.6,
  };

  it("returns nulls (not zeros) for an empty draft and keeps psychology separate from search visibility", () => {
    const empty = analyseBehaviour(emptyDraft(), null);
    expect(deepClean(empty)).toBe(true);
    expect(empty.subScores.some((s) => s.score === null && s.confidence.level === "INSUFFICIENT_DATA")).toBe(true);
    const r = analyseBehaviour(rich, market());
    expect(r.conversionPsychology.score!).toBeGreaterThan(empty.conversionPsychology.score ?? 0);
    expect(r.searchVisibility.key).not.toBe(r.conversionPsychology.key);
    expect(r.disclaimer).toMatch(/ranking/i);
    // changing only seller feedback must not change search visibility
    const v1 = analyseBehaviour({ ...rich, sellerFeedbackScore: 10 }, market()).searchVisibility.score;
    expect(analyseBehaviour({ ...rich, sellerFeedbackScore: 90_000 }, market()).searchVisibility.score).toBe(v1);
  });

  it("never recommends dark patterns, across many drafts", () => {
    expect(ETHICAL_GUARDRAILS.length).toBeGreaterThan(5);
    expect(violatesGuardrails("Add a countdown timer and say only 2 left to create urgency").length).toBeGreaterThan(0);
    const drafts: ListingDraft[] = [emptyDraft(), rich, { ...rich, imageCount: 1, returnsAccepted: false, trackedPostage: false, dispatchDays: 10 }, { ...rich, itemLocationCountry: "CN", sellerFeedbackScore: 0 }, { ...rich, price: 99, postagePrice: 9.99 }];
    for (const d of drafts) for (const rec of analyseBehaviour(d, market()).recommendations) expect(violatesGuardrails(`${rec.title}. ${rec.detail}`)).toEqual([]);
  });

  it("detects dark patterns and false UK claims in the seller's own text", () => {
    const w = detectDarkPatterns({ ...rich, title: "HURRY only 1 left!! UK seller", description: "Ends tonight. Was £49.99 now £19.99", itemLocationCountry: "CN" });
    expect(w.length).toBeGreaterThanOrEqual(3);
  });
});

describe("Creative Studio", () => {
  it("builds prompts only from facts and always excludes text, watermarks and logos", () => {
    const p = creativePrompts(facts({ colour: null, specs: {} }));
    expect(p.map((x) => x.shot)).toEqual(["hero", "lifestyle", "close_up", "scale_reference", "use_case", "clean_ecommerce"]);
    for (const x of p) {
      expect(x.negativePrompt).toBe(NEGATIVE_BASE);
      expect(x.prompt).not.toMatch(/\b(red|blue|white|black|green|pink|grey|silver|gold)\b(?! background)/i);
      expect(x.notes.join(" ")).toMatch(/rights/);
    }
  });

  const good: ImageMetrics = { width: 2000, height: 2000, meanLuminance: 200, contrast: 55, clippedHighlightsPct: 20, clippedShadowsPct: 1, edgeUniformity: 0.95, backgroundWhiteness: 0.95, subjectFillRatio: 0.78, edgeDensity: 0.06, subjectTouchesEdge: false };
  const allNo = { hasAddedText: false, hasWatermark: false, hasBorder: false, hasAddedLogoOrBadge: false, hasFlag: false, showsScaleReference: true, isAiGenerated: false, accuratelyRepresentsItem: true };

  it("scores a clean, large image highly and flags small or policy-breaking images", () => {
    expect(scoreImage({ ...good, ...allNo }).score.score!).toBeGreaterThanOrEqual(80);
    const small = scoreImage({ ...good, width: 400, height: 300, ...allNo });
    expect(small.score.score!).toBeLessThanOrEqual(40);
    expect(small.assessments.find((a) => a.key === "resolution")?.detail).toMatch(/500px/);
    const policy = scoreImage({ ...good, ...allNo, hasAddedText: true, hasWatermark: true });
    expect(policy.policyRisk).toBe("high");
  });

  it("treats unanswered checks as unknown — lower confidence, not assumed failures", () => {
    const unknown = scoreImage({ ...good, ...EMPTY_CHECKS });
    expect(unknown.policyRisk).toBe("unknown");
    expect(unknown.assessments.find((a) => a.key === "realism")?.score).toBeNull();
    expect(unknown.score.confidence.score).toBeLessThan(scoreImage({ ...good, ...allNo }).score.confidence.score);
  });
});

describe("Review intelligence + cross-analysis", () => {
  const raw = [
    "Much smaller than expected, didn't realise how tiny it is. Sent it back.",
    "Lovely fan but smaller than I expected — wish the listing said the size.",
    "Great value and very quiet. Love it.",
    "It is not good, stopped working after a week.",
    "Smaller than expected but works well.",
    "Arrived quickly, works as described, quiet.",
  ].join("\n");

  it("parses lines, blocks and CSV, and never invents themes for zero reviews", () => {
    expect(parseReviews(raw, "Pasted by you").reviews).toHaveLength(6);
    expect(parseReviews('text,rating\n"Great, quiet fan",5\n"Too small",2', "CSV").reviews.map((r) => r.rating)).toEqual([5, 2]);
    const none = analyseReviews([]);
    expect(none.customersLove).toEqual([]);
    expect(none.customersComplainAbout).toEqual([]);
    expect(none.confidence.level).toBe("INSUFFICIENT_DATA");
  });

  it("finds recurring size complaints with verbatim examples and provenance", () => {
    const reviews = parseReviews(raw, "Pasted by you — Amazon reviews").reviews;
    const a = analyseReviews(reviews);
    const size = [...a.customersComplainAbout, ...a.unmetInformationNeeds].find((t) => t.theme === "size_fit");
    expect(size).toBeTruthy();
    expect(size!.mentions).toBeGreaterThanOrEqual(3);
    for (const e of size!.examples) expect(reviews.some((r) => r.text.includes(e.snippet))).toBe(true);
    expect(size!.provenance[0].source).toBe("Pasted by you — Amazon reviews");
    expect(a.returnRiskSignals.length).toBeGreaterThan(0);
  });

  it("flags an UNMET BUYER INFORMATION NEED only when competitors don't show the information", () => {
    const a = analyseReviews(parseReviews(raw, "Pasted").reviews);
    const gap = crossAnalyse(a, market());
    const need = gap.find((g) => g.theme === "size_fit");
    expect(need?.kind).toBe("UNMET_BUYER_INFORMATION_NEED");
    expect(need?.competitorGap.share).toBe(0);
    expect(need?.caveat).not.toMatch(/(?<!n't )guarantee(s|d)? (more|higher)|will increase/i);
    expect(need?.caveat).toMatch(/doesn't guarantee/);
    const covered = crossAnalyse(a, market({ competitorTitles: ["Desk Fan 15cm Black", "Desk Fan 20 x 12 cm", "Fan 18cm tall"], competitorAspectKeys: [["Dimensions"], [], []] }));
    expect(covered.find((g) => g.theme === "size_fit")).toBeUndefined();
    expect(crossAnalyse(analyseReviews([]), market())).toEqual([]);
  });
});

describe("Product autopsy", () => {
  it("never calls demand low when sold data is simply missing", async () => {
    const a = await liveLikeAnalysisWithoutSales("B0DEMO0002", NOW);
    const r = productAutopsy({ analysis: a, now: NOW });
    const demand = r.diagnoses.find((d) => d.category === "LOW_DEMAND")!;
    expect(demand.status).toBe("UNKNOWN");
    expect(JSON.stringify(r)).toMatch(/HISTORICAL SALES DATA UNAVAILABLE/);
    expect(JSON.stringify(r)).not.toMatch(/\b(because of|caused by)\b/i);
    expect(deepClean(r)).toBe(true);
  });

  it("uses imported Product Research for demand and competition — query-level, so it can suggest but never prove a cause", async () => {
    const a = await liveLikeAnalysisWithoutSales("B0DEMO0002", NOW);
    const noListings = { ...a, listings: [] };
    const weak = productAutopsy({ analysis: noListings, research: { query: "portable desk fan", sold30: 1, sellThroughPct: 12, sellerCount: 40, observedAt: NOW.toISOString() }, now: NOW });
    const demand = weak.diagnoses.find((d) => d.category === "LOW_DEMAND")!;
    expect(demand.status).toBe("POSSIBLE"); // never LIKELY from a search-level figure
    expect(demand.evidence.join(" ")).toMatch(/eBay Product Research for “portable desk fan”.*may include similar items/);
    const comp = weak.diagnoses.find((d) => d.category === "COMPETITION_PROBLEM")!;
    expect(comp.status).toBe("POSSIBLE");
    expect(comp.summary).toMatch(/40 sellers/);
    const healthy = productAutopsy({ analysis: noListings, research: { query: "portable desk fan", sold30: 60, sellThroughPct: 55, sellerCount: 8, observedAt: NOW.toISOString() }, now: NOW });
    expect(healthy.diagnoses.find((d) => d.category === "LOW_DEMAND")!.status).toBe("NOT_INDICATED");
    expect(healthy.diagnoses.find((d) => d.category === "COMPETITION_PROBLEM")!.status).toBe("NOT_INDICATED");
    expect(deepClean(healthy)).toBe(true);
  });

  it("an overpriced listing points to pricing; many views but no sales and few photos point to the listing", async () => {
    const a = await demoAnalysis("B0DEMO0002", DEFAULT_SETTINGS, NOW);
    const priced = productAutopsy({ analysis: a, performance: { price: (a.competition.medianPrice ?? 20) * 1.6 }, now: NOW });
    expect(priced.diagnoses.find((d) => d.category === "PRICING_PROBLEM")!.status).toBe("LIKELY");
    const listing = productAutopsy({ analysis: a, performance: { views: 900, sales: 0, imageCount: 1, itemSpecificsCount: 2, daysListed: 30 }, now: NOW });
    expect(["LIKELY", "POSSIBLE"]).toContain(listing.diagnoses.find((d) => d.category === "LISTING_PROBLEM")!.status);
  });

  it("a closed seasonal window points to timing; no input at all is INSUFFICIENT DATA", async () => {
    const a = await demoAnalysis("B0DEMO0003", DEFAULT_SETTINGS, NOW);
    const t = productAutopsy({ analysis: a, seasonal: { name: "Halloween", phase: "closed", daysRemaining: 0 }, now: NOW });
    expect(["LIKELY", "POSSIBLE"]).toContain(t.diagnoses.find((d) => d.category === "TIMING_PROBLEM")!.status);
    const empty = productAutopsy({});
    expect(empty.diagnoses.find((d) => d.category === "INSUFFICIENT_DATA")!.status).toBe("LIKELY");
  });
});

describe("Product risk detection", () => {
  it("flags compliance, IP, shipping and return risks from the product's own data only", () => {
    const codes = (title: string, extra: Partial<ProductFacts> = {}) => detectProductRisks({ facts: facts({ title, brand: null, specs: {}, features: [], ...extra }) }).map((f) => f.code);
    expect(codes("Kids Toy Building Blocks for Toddlers")).toContain("SAFETY_COMPLIANCE");
    expect(codes("Electric Heated Throw Blanket Mains Powered")).toContain("SAFETY_COMPLIANCE");
    expect(codes("Wireless Earbuds", { brand: "Apple" })).toContain("IP_VERO");
    expect(codes("Replica designer handbag")).toContain("IP_VERO");
    expect(codes("Women's Running Shoes Size 6")).toContain("RETURN_RISK");
    expect(codes("Glass Vase Large")).toContain("DIFFICULT_SHIPPING");
    expect(codes("Plain wooden spoon")).not.toContain("SAFETY_COMPLIANCE");
    // weight-based shipping risk only when a weight spec says so — never guessed
    expect(codes("Garden storage box")).not.toContain("DIFFICULT_SHIPPING");
    expect(codes("Garden storage box", { specs: { "Item Weight": "32 kg" } })).toContain("DIFFICULT_SHIPPING");
  });
});
