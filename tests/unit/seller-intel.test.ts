import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONFIDENCE_ORDER, DAY_MS } from "@/lib/intelligence/core";
import {
  PERFORMANCE_LABELS,
  buildSellerDossier,
  compareSellers,
  formatObservedDate,
  groupThousands,
  observedSinceLabel,
  sellerProductPerformance,
  type SellerDossier,
  type SellerListingInput,
  type SellerMatchedProductInput,
  type SellerObservationInput,
  type SellerProfileInput,
  type SellerSnapshotInput,
} from "@/lib/intelligence/seller-intel";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const NOW = new Date("2026-10-04T12:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * DAY_MS).toISOString();

function P(over: Partial<SellerProfileInput> = {}): SellerProfileInput {
  return {
    sellerKey: "seller-1",
    username: "seller_one",
    marketplace: "EBAY_GB",
    feedbackScore: 2500,
    feedbackPercentage: 99.2,
    topRated: false,
    accountType: "BUSINESS",
    isDemo: false,
    source: "ebay_api",
    ...over,
  };
}

function L(over: Partial<SellerListingInput> = {}): SellerListingInput {
  return {
    listingId: "v1|1|0",
    title: "Bamboo kitchen organiser",
    categoryName: "Kitchen Storage",
    price: 20,
    shipping: 0,
    currency: "GBP",
    condition: "New",
    brand: "Acme",
    firstSeenAt: ago(30),
    lastSeenAt: ago(0.1),
    active: true,
    itemCreationDate: null,
    lifetimeSoldQuantity: null,
    source: "ebay_api",
    snapshots: [],
    soldHistory: null,
    matchedProduct: null,
    ...over,
  };
}

function MP(productId: string, marketMedian: number | null, marketLowest: number | null, role: "competitor" | "similar" = "competitor", matchScore = 90): SellerMatchedProductInput {
  return { productId, title: `Product ${productId}`, role, matchScore, marketMedian, marketLowest };
}

const snap = (daysAgo: number, soldCounter: number | null, price: number | null = 20): SellerSnapshotInput => ({ capturedAt: ago(daysAgo), price, soldCounter });

function O(daysAgo: number, feedbackScore: number | null, listingIds: string[]): SellerObservationInput {
  return { observedAt: ago(daysAgo), feedbackScore, activeListingsSeen: listingIds.length, listingIds };
}

function demoSeller() {
  const profile = P({ sellerKey: "s-demo", username: "homeharbour_uk", isDemo: true, source: "demo", feedbackScore: 12840, feedbackPercentage: 99.6, topRated: true });
  const listings = [
    L({ listingId: "d1", price: 17, shipping: 0, source: "demo", matchedProduct: MP("p1", 20, 16.5, "competitor", 92) }),
    L({ listingId: "d2", price: 15, shipping: 0, source: "demo", matchedProduct: MP("p1", 20, 16.5, "competitor", 88) }),
    L({ listingId: "d3", price: 30, shipping: 2.99, source: "demo", matchedProduct: MP("p2", 36, 31, "similar", 74) }),
    L({ listingId: "d4", categoryName: "Garden", price: 12, shipping: null, source: "demo", brand: "Unbranded" }),
    L({ listingId: "d5", price: 9.99, shipping: 0, source: "demo", brand: "Kitchly" }),
    L({ listingId: "d6", categoryName: null, price: 22, shipping: 0, source: "demo" }),
  ];
  const ids = listings.map((l) => l.listingId);
  const observations = [O(30, 12500, ids.slice(0, 5)), O(15, 12700, ids), O(0.1, 12840, ids)];
  return { profile, listings, observations };
}

/** Every number is finite and no string carries a rendering bug. */
function assertClean(value: unknown, path = "root"): void {
  if (typeof value === "number") {
    expect(Number.isFinite(value), `${path} is ${value}`).toBe(true);
  } else if (typeof value === "string") {
    expect(value, path).not.toMatch(/NaN|undefined|Infinity|Invalid Date|\[object Object\]/);
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => assertClean(v, `${path}[${i}]`));
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) assertClean(v, `${path}.${k}`);
  } else {
    expect(value === null || typeof value === "boolean", `${path} is ${String(value)}`).toBe(true);
  }
}

const NO_TOP_SELLER_WORDING = /best[\s-]?sellers?/i;
const rank = (level: string) => CONFIDENCE_ORDER.indexOf(level as (typeof CONFIDENCE_ORDER)[number]);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

describe("formatting helpers", () => {
  it("formats dates deterministically in UTC and handles bad input", () => {
    expect(formatObservedDate("2026-10-04T23:30:00Z")).toBe("4 Oct 2026");
    expect(formatObservedDate(null)).toBe("—");
    expect(formatObservedDate("not a date")).toBe("—");
    expect(observedSinceLabel("2026-08-25T12:00:00Z")).toBe("Observed by Arbitra since 25 Aug 2026");
    expect(observedSinceLabel(null)).toBe("Not yet observed by Arbitra");
  });

  it("groups thousands without depending on the locale", () => {
    expect(groupThousands(12840)).toBe("12,840");
    expect(groupThousands(999)).toBe("999");
    expect(groupThousands(1234567)).toBe("1,234,567");
  });
});

// ---------------------------------------------------------------------------
// Dossier
// ---------------------------------------------------------------------------

describe("buildSellerDossier — demo-like seller", () => {
  const { profile, listings, observations } = demoSeller();
  const d = buildSellerDossier({ profile, listings, observations, now: NOW, researchedProductCount: 8 });

  it("keeps identity and feedback exactly as supplied", () => {
    expect(d.identity).toEqual({ username: "homeharbour_uk", marketplace: "EBAY_GB", sellerKey: "s-demo", accountType: "BUSINESS", source: "demo" });
    expect(d.feedback).toEqual({ score: 12840, percentage: 99.6, topRated: true });
  });

  it("labels demo data and caps its confidence", () => {
    expect(d.isDemo).toBe(true);
    expect(d.confidence.reasons[0]).toMatch(/demo/i);
    expect(d.confidence.score).toBeLessThanOrEqual(55);
    expect(rank(d.confidence.level)).toBeLessThanOrEqual(rank("MEDIUM"));
  });

  it("describes listings as seen in your research, never as eBay totals", () => {
    expect(d.activeResearchedListings.count).toBe(6);
    expect(d.activeResearchedListings.totalSeen).toBe(6);
    expect(d.activeResearchedListings.label).toBe("6 active listings seen in your research");
    expect(JSON.stringify(d)).not.toMatch(/total listings|listings on ebay/i);
  });

  it("computes categories, shares and concentration", () => {
    expect(d.categories).toEqual([
      { name: "Kitchen Storage", count: 4, share: 0.8 },
      { name: "Garden", count: 1, share: 0.2 },
    ]);
    expect(d.uncategorisedListings).toBe(1);
    expect(d.categoryConcentration?.label).toBe("focused");
    expect(d.categoryConcentration?.hhi).toBe(0.68);
    expect(d.categoryConcentration?.topCategory).toBe("Kitchen Storage");
  });

  it("counts brands, ignoring unbranded values", () => {
    expect(d.productDiversity.distinctBrands).toBe(2);
    expect(d.productDiversity.unbrandedListings).toBe(1);
    expect(d.productDiversity.distinctMatchedProducts).toBe(2);
    expect(d.productDiversity.label).toBe("narrow");
  });

  it("summarises matched products with price vs market", () => {
    expect(d.matchedProducts.map((m) => m.productId)).toEqual(["p1", "p2"]);
    const p1 = d.matchedProducts[0];
    expect(p1).toMatchObject({ role: "competitor", matchScore: 92, listingCount: 2, sellerPrice: 16, marketMedian: 20, marketLowest: 16.5, vsMarketMedian: -0.2, position: "discount", atOrBelowLowest: true });
    const p2 = d.matchedProducts[1];
    expect(p2).toMatchObject({ role: "similar", sellerPrice: 32.99, position: "discount", atOrBelowLowest: false });
  });

  it("positions the seller at a discount using total prices", () => {
    expect(d.pricePositioning?.label).toBe("discount");
    expect(d.pricePositioning?.productsCompared).toBe(2);
    expect(d.pricePositioning?.pct).toBeCloseTo(-14.2, 1);
    expect(d.pricePositioning?.text).toBe("Typically 14% below the market median across 2 matched products");
  });

  it("measures free postage only among listings with known postage", () => {
    expect(d.shippingStrategy).toMatchObject({ freeShare: 0.8, freeCount: 4, knownCount: 5, unknownCount: 1, medianPaidPostage: 2.99 });
  });

  it("reports overlap with the user's research", () => {
    expect(d.productOverlap).toMatchObject({ matchedProductCount: 2, competitorProductCount: 1, similarProductCount: 1, matchedListingCount: 3, shareOfSellerListings: 0.5, researchedProductCount: 8, shareOfResearch: 0.25, current: true });
    expect(d.productOverlap.label).toBe("Competes on 2 of your researched products (of 8)");
  });

  it("explains strength, aggressiveness and threat with reasons and confidence", () => {
    for (const s of [d.sellerStrength, d.pricingAggressiveness, d.threatScore]) {
      expect(s.score).not.toBeNull();
      expect(s.score).toBeGreaterThanOrEqual(0);
      expect(s.score).toBeLessThanOrEqual(100);
      expect(s.reasons.length).toBeGreaterThanOrEqual(3);
      expect(s.summary.length).toBeGreaterThan(10);
      expect(s.confidence.score).toBeLessThanOrEqual(55); // demo
    }
    expect(d.sellerStrength.score).toBeGreaterThan(60);
    expect(d.pricingAggressiveness.direction).toBe("lower-better");
    expect(d.threatScore.direction).toBe("lower-better");
  });

  it("summarises behaviour over time from observations", () => {
    expect(d.behaviourOverTime.observationCount).toBe(3);
    expect(d.behaviourOverTime.feedbackGrowth).toMatchObject({ from: 12500, to: 12840, change: 340 });
    expect(d.behaviourOverTime.feedbackGrowth?.perDay).toBeCloseTo(11.4, 1);
    expect(d.behaviourOverTime.listingsSeen).toMatchObject({ first: 5, latest: 6 });
    expect(d.behaviourOverTime.summary.join(" ")).toMatch(/not a sales figure/);
    expect(d.behaviourOverTime.label).toBe(observedSinceLabel(ago(30)));
  });

  it("makes provenance explicit", () => {
    expect(d.provenance.label).toBe(`Observed by Arbitra since ${formatObservedDate(ago(30))}`);
    expect(d.observedActivity.label).toBe(d.provenance.label);
    expect(d.provenance.observationCount).toBe(3);
  });

  it("never produces NaN, Infinity or broken strings", () => assertClean(d));
});

describe("buildSellerDossier — price positioning", () => {
  const dossierFor = (price: number, shipping: number | null, median: number | null, lowest: number | null = null) =>
    buildSellerDossier({ profile: P(), listings: [L({ listingId: "a", price, shipping, matchedProduct: MP("p1", median, lowest) })], observations: [], now: NOW });

  it("labels discount, market and premium", () => {
    expect(dossierFor(17, 0, 20).pricePositioning).toMatchObject({ label: "discount", pct: -15, ratio: 0.85 });
    expect(dossierFor(23, 0, 20).pricePositioning).toMatchObject({ label: "premium", pct: 15 });
    expect(dossierFor(23, 0, 20).pricePositioning?.text).toBe("Typically 15% above the market median across 1 matched product");
    expect(dossierFor(20.3, 0, 20).pricePositioning?.label).toBe("market");
  });

  it("includes postage in the seller's price, like the market figures", () => {
    expect(dossierFor(18, 2, 20).pricePositioning?.label).toBe("market");
  });

  it("is null without matched market data", () => {
    expect(dossierFor(17, 0, null).pricePositioning).toBeNull();
    expect(buildSellerDossier({ profile: P(), listings: [L()], observations: [], now: NOW }).pricePositioning).toBeNull();
  });

  it("aggressiveness rises when priced at the market low", () => {
    const cheap = dossierFor(16, 0, 20, 16);
    const dear = dossierFor(24, 0, 20, 16);
    expect(cheap.pricingAggressiveness.score).not.toBeNull();
    expect(dear.pricingAggressiveness.score).not.toBeNull();
    expect(cheap.pricingAggressiveness.score as number).toBeGreaterThan(dear.pricingAggressiveness.score as number);
  });

  it("aggressiveness is null without market comparison", () => {
    const d = buildSellerDossier({ profile: P(), listings: [L()], observations: [], now: NOW });
    expect(d.pricingAggressiveness.score).toBeNull();
    expect(d.pricingAggressiveness.confidence.level).toBe("INSUFFICIENT_DATA");
  });
});

describe("buildSellerDossier — postage", () => {
  it("is null when postage is unknown on every listing", () => {
    const d = buildSellerDossier({ profile: P(), listings: [L({ listingId: "a", shipping: null }), L({ listingId: "b", shipping: null })], observations: [], now: NOW });
    expect(d.shippingStrategy).toBeNull();
  });

  it("reports charged postage without treating unknown as free", () => {
    const d = buildSellerDossier({
      profile: P(),
      listings: [L({ listingId: "a", shipping: 3.5 }), L({ listingId: "b", shipping: 2.5 }), L({ listingId: "c", shipping: null })],
      observations: [],
      now: NOW,
    });
    expect(d.shippingStrategy).toMatchObject({ freeShare: 0, freeCount: 0, knownCount: 2, unknownCount: 1, medianPaidPostage: 3 });
    expect(d.shippingStrategy?.text).toBe("Charges postage on every listing with known postage");
  });
});

describe("buildSellerDossier — observed additions, removals and price changes", () => {
  const all = ["A", "B", "C", "D", "E", "F"];
  const listings = [
    L({ listingId: "A", firstSeenAt: ago(40), lastSeenAt: ago(1) }),
    L({ listingId: "B", firstSeenAt: ago(20), lastSeenAt: ago(1) }),
    L({ listingId: "C", firstSeenAt: ago(3), lastSeenAt: ago(1) }),
    L({ listingId: "D", firstSeenAt: ago(40), lastSeenAt: ago(10), active: false }),
    L({ listingId: "E", firstSeenAt: ago(40), lastSeenAt: ago(5) }), // active flag, but missing from the latest observation
    L({ listingId: "F", firstSeenAt: ago(40), lastSeenAt: ago(1), snapshots: [snap(20, null, 20), snap(10, null, 19), snap(5, null, 18), snap(1, null, 18.5)] }),
  ];
  const observations = [O(40, 1000, ["A", "D", "E", "F"]), O(20, 1100, ["A", "B", "D", "E", "F"]), O(1, 1200, all.filter((x) => x !== "D" && x !== "E"))];
  const d = buildSellerDossier({ profile: P(), listings, observations, now: NOW });

  it("counts additions after the baseline within 7 and 30 days", () => {
    expect(d.observedActivity.changeTracking).toBe(true);
    expect(d.observedActivity.additions7).toBe(1);
    expect(d.observedActivity.additions30).toBe(2);
  });

  it("counts inactive and no-longer-seen listings as removals", () => {
    expect(d.observedActivity.removals7).toBe(1);
    expect(d.observedActivity.removals30).toBe(2);
    expect(d.observedActivity.removalsTotal).toBe(2);
    expect(d.activeResearchedListings.count).toBe(4);
    expect(d.activeResearchedListings.totalSeen).toBe(6);
  });

  it("counts observed price changes from snapshots", () => {
    expect(d.observedActivity.priceChanges).toEqual({ total: 3, cuts: 2, rises: 1, cuts30: 2, listingsWithCuts: 1, listingsWithHistory: 1 });
  });

  it("labels activity as observed by Arbitra since the first observation", () => {
    expect(d.observedActivity.label).toBe(`Observed by Arbitra since ${formatObservedDate(ago(40))}`);
    expect(d.observedActivity.trackingDays).toBe(40);
  });

  it("does not report additions or removals after a single look", () => {
    const single = buildSellerDossier({
      profile: P(),
      listings: [L({ listingId: "a", firstSeenAt: ago(2), lastSeenAt: ago(2) }), L({ listingId: "b", firstSeenAt: ago(2), lastSeenAt: ago(2) })],
      observations: [O(2, 1000, ["a", "b"])],
      now: NOW,
    });
    expect(single.observedActivity.changeTracking).toBe(false);
    expect(single.observedActivity.additions7).toBeNull();
    expect(single.observedActivity.additions30).toBeNull();
    expect(single.observedActivity.removalsTotal).toBeNull();
    expect(single.observedActivity.notes.join(" ")).toMatch(/only looked at this seller once/);
    expect(single.observedActivity.priceChanges).toBeNull();
  });

  it("counts eBay creation dates separately and only when known", () => {
    const withDates = buildSellerDossier({
      profile: P(),
      listings: [L({ listingId: "a", itemCreationDate: ago(5) }), L({ listingId: "b", itemCreationDate: ago(90) }), L({ listingId: "c" })],
      observations: [],
      now: NOW,
    });
    expect(withDates.observedActivity.createdOnEbay30).toBe(1);
    expect(d.observedActivity.createdOnEbay30).toBeNull();
  });
});

describe("buildSellerDossier — overlap and threat", () => {
  it("threat is null with no overlap", () => {
    const d = buildSellerDossier({ profile: P(), listings: [L({ listingId: "a" }), L({ listingId: "b" })], observations: [], now: NOW });
    expect(d.threatScore.score).toBeNull();
    expect(d.threatScore.summary).toMatch(/no overlap with your research/i);
    expect(d.threatScore.confidence.level).toBe("INSUFFICIENT_DATA");
    expect(d.productOverlap.label).toBe("No overlap with your research");
    expect(d.productOverlap.matchedProductCount).toBe(0);
  });

  it("threat is null when the only overlapping listings have ended", () => {
    const d = buildSellerDossier({ profile: P(), listings: [L({ listingId: "a", active: false, matchedProduct: MP("p1", 20, 18) })], observations: [], now: NOW });
    expect(d.basis.kind).toBe("all_seen");
    expect(d.basis.note).toMatch(/currently active/);
    expect(d.productOverlap.current).toBe(false);
    expect(d.productOverlap.label).toMatch(/^Previously competed/);
    expect(d.threatScore.score).toBeNull();
  });

  it("a strong, cheap seller on many of your products is a bigger threat than a weak premium one", () => {
    const strong = buildSellerDossier({
      profile: P({ feedbackScore: 45000, feedbackPercentage: 99.9, topRated: true }),
      listings: ["p1", "p2", "p3"].map((p, i) => L({ listingId: `s${i}`, price: 15, matchedProduct: MP(p, 20, 15.5) })),
      observations: [],
      now: NOW,
    });
    const weak = buildSellerDossier({
      profile: P({ sellerKey: "w", feedbackScore: 40, feedbackPercentage: 97, topRated: false }),
      listings: [L({ listingId: "w1", price: 26, matchedProduct: MP("p1", 20, 15.5, "similar", 70) })],
      observations: [],
      now: NOW,
    });
    expect(strong.threatScore.score as number).toBeGreaterThan(weak.threatScore.score as number);
    expect(strong.threatScore.score as number).toBeGreaterThanOrEqual(70);
    expect(weak.threatScore.score as number).toBeLessThan(45);
  });

  it("strength is null (not zero) when feedback is unavailable", () => {
    const d = buildSellerDossier({ profile: P({ feedbackScore: null, feedbackPercentage: null, topRated: null }), listings: [L({ matchedProduct: MP("p1", 20, 18) })], observations: [], now: NOW });
    expect(d.sellerStrength.score).toBeNull();
    expect(d.sellerStrength.confidence.level).toBe("INSUFFICIENT_DATA");
    // threat still scores on overlap + aggressiveness, and says strength was left out
    expect(d.threatScore.score).not.toBeNull();
    expect(d.threatScore.reasons.some((r) => r.label === "Seller strength" && /left out/.test(r.detail))).toBe(true);
  });
});

describe("buildSellerDossier — empty and degenerate input", () => {
  const d = buildSellerDossier({
    profile: P({ feedbackScore: null, feedbackPercentage: null, topRated: null, accountType: null }),
    listings: [],
    observations: [],
    now: NOW,
  });

  it("reports insufficient data instead of zeros", () => {
    expect(d.confidence.level).toBe("INSUFFICIENT_DATA");
    expect(d.activeResearchedListings.count).toBe(0);
    expect(d.categoryConcentration).toBeNull();
    expect(d.pricePositioning).toBeNull();
    expect(d.shippingStrategy).toBeNull();
    expect(d.priceSummary).toBeNull();
    expect(d.productOverlap.shareOfSellerListings).toBeNull();
    expect(d.observedActivity.additions30).toBeNull();
    expect(d.observedActivity.trackingSince).toBeNull();
    expect(d.provenance.label).toBe("Not yet observed by Arbitra");
    expect(d.sellerStrength.score).toBeNull();
    expect(d.threatScore.score).toBeNull();
    expect(d.behaviourOverTime.summary[0]).toMatch(/No seller-level observations/);
  });

  it("stays finite with odd values", () => {
    const odd = buildSellerDossier({
      profile: P({ feedbackScore: Number.NaN, feedbackPercentage: Number.POSITIVE_INFINITY }),
      listings: [L({ listingId: "x", price: null, shipping: Number.NaN, firstSeenAt: "garbage", lastSeenAt: "garbage", matchedProduct: MP("p1", 0, 0) })],
      observations: [{ observedAt: "garbage", feedbackScore: null, activeListingsSeen: 3, listingIds: [] }],
      now: NOW,
    });
    assertClean(d);
    assertClean(odd);
    expect(odd.feedback.score).toBeNull();
    expect(odd.feedback.percentage).toBeNull();
    expect(odd.pricePositioning).toBeNull();
  });

  it("is deterministic and independent of input order", () => {
    const { profile, listings, observations } = demoSeller();
    const a = buildSellerDossier({ profile, listings, observations, now: NOW });
    const b = buildSellerDossier({ profile, listings: [...listings].reverse(), observations: [...observations].reverse(), now: NOW });
    expect(b).toEqual(a);
  });
});

// ---------------------------------------------------------------------------
// Comparison
// ---------------------------------------------------------------------------

describe("compareSellers", () => {
  const a = buildSellerDossier({
    profile: P({ sellerKey: "a", username: "alpha", feedbackScore: 30000, feedbackPercentage: 99.8, topRated: true }),
    listings: [
      L({ listingId: "a1", price: 15, matchedProduct: MP("p1", 20, 15) }),
      L({ listingId: "a2", price: 16, categoryName: "Garden", matchedProduct: MP("p2", 20, 16) }),
      L({ listingId: "a3", price: 9 }),
    ],
    observations: [],
    now: NOW,
  });
  const b = buildSellerDossier({
    profile: P({ sellerKey: "b", username: "bravo", feedbackScore: 800, feedbackPercentage: 98.5 }),
    listings: [L({ listingId: "b1", price: 24, shipping: 3, matchedProduct: MP("p1", 20, 15) }), L({ listingId: "b2", price: 22, categoryName: "Garden", shipping: 2 })],
    observations: [],
    now: NOW,
  });
  const c = buildSellerDossier({
    profile: P({ sellerKey: "c", username: "charlie", feedbackScore: null, feedbackPercentage: null, topRated: null }),
    listings: [L({ listingId: "c1", categoryName: "Toys", shipping: null })],
    observations: [],
    now: NOW,
  });
  const cmp = compareSellers([a, b, c]);
  const row = (key: string) => {
    const r = cmp.rows.find((x) => x.key === key);
    if (!r) throw new Error(`missing row ${key}`);
    return r;
  };

  it("has the expected metric rows aligned to sellers", () => {
    expect(cmp.sellers.map((s) => s.username)).toEqual(["alpha", "bravo", "charlie"]);
    expect(cmp.rows.map((r) => r.key)).toEqual(["feedback", "feedback_pct", "listings_seen", "categories", "median_price", "positioning", "free_postage", "strength", "aggressiveness", "threat", "additions_30d"]);
    for (const r of cmp.rows) expect(r.cells).toHaveLength(3);
  });

  it("shows missing data as a dash, never 0", () => {
    expect(row("feedback").cells[2]).toEqual({ value: null, display: "—" });
    expect(row("feedback_pct").cells[2]).toEqual({ value: null, display: "—" });
    expect(row("strength").cells[2]).toEqual({ value: null, display: "—" });
    expect(row("free_postage").cells[2]).toEqual({ value: null, display: "—" });
    expect(row("positioning").cells[2].display).toBe("—");
    expect(row("threat").cells[2].display).toBe("—");
    expect(row("additions_30d").cells.every((x) => x.display === "—")).toBe(true);
  });

  it("picks leaders among sellers with data", () => {
    expect(row("feedback").leaders).toEqual([0]);
    expect(row("feedback").cells[0].display).toBe("30,000");
    expect(row("feedback_pct").leaders).toEqual([0]);
    expect(row("listings_seen").leaders).toEqual([0]);
    expect(row("positioning").leaders).toEqual([0]); // alpha is the cheaper of the two with market data
    expect(row("positioning").cells[0].display).toBe("23% below market"); // median ratio 0.775 → 22.5% rounds to 23%
    expect(row("positioning").cells[1].display).toBe("35% above market");
    expect(row("categories").leaders).toEqual([]); // no meaningful leader
    expect(row("additions_30d").leaders).toEqual([]); // nobody has data
  });

  it("has no leader when everyone ties", () => {
    const tie = compareSellers([b, buildSellerDossier({ profile: P({ sellerKey: "b2", username: "bravo2", feedbackScore: 800, feedbackPercentage: 98.5 }), listings: [L({ listingId: "z1" }), L({ listingId: "z2" })], observations: [], now: NOW })]);
    expect(tie.rows.find((r) => r.key === "feedback")?.leaders).toEqual([]);
    expect(tie.rows.find((r) => r.key === "listings_seen")?.leaders).toEqual([]);
  });

  it("computes pairwise product and category overlap", () => {
    expect(cmp.overlaps).toHaveLength(3);
    const ab = cmp.overlaps.find((o) => o.a === "a" && o.b === "b");
    expect(ab?.sharedProducts).toEqual([{ productId: "p1", title: "Product p1" }]);
    expect(ab?.sharedCategories).toEqual(["Garden", "Kitchen Storage"]);
    expect(ab?.categoryJaccard).toBe(1);
    const ac = cmp.overlaps.find((o) => o.a === "a" && o.b === "c");
    expect(ac?.sharedProducts).toEqual([]);
    expect(ac?.sharedCategories).toEqual([]);
    expect(ac?.categoryJaccard).toBe(0);
  });

  it("summarises each seller, naming missing data", () => {
    expect(cmp.summaries).toHaveLength(3);
    expect(cmp.summaries[0].leads).toContain("Most feedback");
    expect(cmp.summaries[2].missing).toEqual(expect.arrayContaining(["feedback score", "positive feedback"]));
    expect(cmp.summaries[2].text).toMatch(/No overlap with your research/);
    expect(cmp.summaries[2].text).toMatch(/Unavailable: feedback score/);
  });

  it("handles too few and too many sellers", () => {
    expect(compareSellers([a]).notes.join(" ")).toMatch(/at least two sellers/);
    const seven = Array.from({ length: 7 }, (_, i) => ({ ...a, sellerKey: `k${i}` }));
    const big = compareSellers(seven);
    expect(big.truncated).toBe(true);
    expect(big.sellers).toHaveLength(6);
    expect(big.overlaps).toHaveLength(15);
  });

  it("propagates demo labelling and the weakest confidence", () => {
    const { profile, listings, observations } = demoSeller();
    const withDemo = compareSellers([a, buildSellerDossier({ profile, listings, observations, now: NOW })]);
    expect(withDemo.isDemo).toBe(true);
    expect(cmp.isDemo).toBe(false);
    expect(rank(cmp.confidenceLevel)).toBeLessThanOrEqual(rank(c.confidence.level));
  });

  it("is clean and deterministic", () => {
    assertClean(cmp);
    expect(compareSellers([a, b, c])).toEqual(cmp);
  });
});

// ---------------------------------------------------------------------------
// Product performance
// ---------------------------------------------------------------------------

const real = (sold30: number | null, sold90: number | null, source: "ebay_insights" | "csv_import" = "ebay_insights") => ({ source, sold30, sold90, lastSoldAt: ago(1) });

describe("sellerProductPerformance — evidence modes", () => {
  it("REAL sold history → BEST/WEAKEST OBSERVED PRODUCTS, ranked on sales not price", () => {
    const listings = [
      L({ listingId: "r1", price: 5, soldHistory: real(30, 80) }),
      L({ listingId: "r2", price: 50, soldHistory: real(3, 9) }),
      L({ listingId: "r3", price: 25, soldHistory: real(12, 40) }),
      L({ listingId: "r4", price: 15, soldHistory: real(null, 18, "csv_import") }),
      L({ listingId: "x", price: 99 }), // no evidence: not ranked
    ];
    const p = sellerProductPerformance(listings, NOW);
    expect(p.mode).toBe("real");
    expect(p.evidence).toBe("REAL");
    expect(p.labels.best).toBe("BEST OBSERVED PRODUCTS");
    expect(p.labels.weakest).toBe("WEAKEST OBSERVED PRODUCTS");
    expect(p.best.map((e) => e.listingId)).toEqual(["r1", "r3"]);
    expect(p.weakest.map((e) => e.listingId)).toEqual(["r2", "r4"]);
    expect(p.best[0].ratePerDay).toBe(1);
    expect(p.best[0].metric).toBe("1 sold/day · 30 sold in the last 30 days (eBay Insights)");
    expect(p.best.every((e) => e.evidence === "REAL")).toBe(true);
    expect(p.weakest[1].signals[0]).toBe("18 sold in the last 90 days (CSV import)");
    expect(p.rankedCount).toBe(4);
    expect(p.notRankedCount).toBe(1);
    expect(p.message).toBeNull();
    expect(p.notes.join(" ")).toMatch(/never price/);
    expect(atLeastMedium(p.confidence.level)).toBe(true);
  });

  it("OBSERVED counter deltas → STRONGEST/WEAKEST OBSERVED LISTINGS", () => {
    const listings = [
      L({ listingId: "o1", snapshots: [snap(10, 100), snap(5, 110), snap(0.5, 130)] }),
      L({ listingId: "o2", snapshots: [snap(10, 50), snap(0.5, 52)] }),
      L({ listingId: "o3", snapshots: [snap(10, 40), snap(5, 50), snap(0.5, 51)] }),
    ];
    const p = sellerProductPerformance(listings, NOW);
    expect(p.mode).toBe("observed");
    expect(p.evidence).toBe("OBSERVED");
    expect(p.labels.best).toBe("STRONGEST OBSERVED LISTINGS");
    expect(p.labels.weakest).toBe("WEAKEST OBSERVED LISTINGS");
    expect(p.best.map((e) => e.listingId)).toEqual(["o1", "o3"]);
    expect(p.weakest.map((e) => e.listingId)).toEqual(["o2"]);
    expect(p.best[0].signals[0]).toMatch(/rose by 30 over 9\.5 days across 3 snapshots \(observed by Arbitra\)/);
    expect(p.notes[0]).toMatch(/Arbitra's own snapshots/);
    // o3's counter growth slowed sharply between halves
    expect(p.declining.map((e) => e.listingId)).toEqual(["o3"]);
    expect(p.declining[0].signals[0]).toMatch(/slowed/);
  });

  it("lifetime counter only → ESTIMATED, labelled and lower confidence", () => {
    const est = [
      L({ listingId: "e1", lifetimeSoldQuantity: 365, itemCreationDate: ago(365) }),
      L({ listingId: "e2", lifetimeSoldQuantity: 30, itemCreationDate: ago(300) }),
      L({ listingId: "e3", lifetimeSoldQuantity: 50, itemCreationDate: null }), // no listing date → no estimate
    ];
    const p = sellerProductPerformance(est, NOW);
    expect(p.mode).toBe("estimated");
    expect(p.evidence).toBe("ESTIMATED");
    expect(p.labels.best).toBe("STRONGEST OBSERVED LISTINGS");
    expect(p.labels.weakest).toBe("WEAKEST OBSERVED LISTINGS");
    expect(p.notes).toContain("ESTIMATED — lifetime counter ÷ listing age");
    expect(p.best.map((e) => e.listingId)).toEqual(["e1"]);
    expect(p.weakest.map((e) => e.listingId)).toEqual(["e2"]);
    expect(p.best[0].evidence).toBe("ESTIMATED");
    expect(p.best[0].signals).toContain(PERFORMANCE_LABELS.estimatedNote);
    expect(p.best[0].metric).toMatch(/^≈1 sold\/day/);
    expect(p.confidence.score).toBeLessThanOrEqual(55);

    const observed = sellerProductPerformance(
      [L({ listingId: "o1", snapshots: [snap(10, 100), snap(0.5, 130)] }), L({ listingId: "o2", snapshots: [snap(10, 50), snap(0.5, 52)] })],
      NOW,
    );
    expect(observed.confidence.score).toBeGreaterThan(p.confidence.score);
  });

  it("no evidence → insufficient with the exact message and empty lists", () => {
    const p = sellerProductPerformance(
      [
        L({ listingId: "n1", price: 10 }),
        L({ listingId: "n2", price: 90, lifetimeSoldQuantity: 500 }), // no creation date → no estimate from first-seen
        L({ listingId: "n3", snapshots: [snap(0.6, 10), snap(0.1, 12)] }), // under a day apart
        L({ listingId: "n4", snapshots: [snap(10, 40), snap(1, 3)] , itemCreationDate: null }), // counter reset
        L({ listingId: "n5", active: false, soldHistory: real(10, 30) }), // inactive listings aren't ranked
      ],
      NOW,
    );
    expect(p.mode).toBe("insufficient");
    expect(p.evidence).toBeNull();
    expect(p.message).toBe("HISTORICAL SALES DATA UNAVAILABLE — not enough observed evidence to rank this seller's listings");
    expect(p.best).toEqual([]);
    expect(p.weakest).toEqual([]);
    expect(p.emerging).toEqual([]);
    expect(p.declining).toEqual([]);
    expect(p.confidence.level).toBe("INSUFFICIENT_DATA");
    expect(sellerProductPerformance([], NOW).mode).toBe("insufficient");
  });

  it("ranks within one evidence tier, preferring the strongest tier with at least two listings", () => {
    const mixed = [
      L({ listingId: "r1", soldHistory: real(10, 30) }),
      L({ listingId: "r2", soldHistory: real(2, 6) }),
      ...[1, 2, 3].map((i) => L({ listingId: `o${i}`, snapshots: [snap(10, 10), snap(0.5, 10 + i * 5)] })),
    ];
    const p = sellerProductPerformance(mixed, NOW);
    expect(p.mode).toBe("real");
    expect(p.rankedCount).toBe(2);
    expect(p.notRankedCount).toBe(3);
    expect([...p.best, ...p.weakest].every((e) => e.evidence === "REAL")).toBe(true);
    expect(p.notes.join(" ")).toMatch(/3 active listings with weaker or no sales evidence are not mixed/);

    const oneReal = sellerProductPerformance([L({ listingId: "r1", soldHistory: real(10, 30) }), ...mixed.slice(2)], NOW);
    expect(oneReal.mode).toBe("observed");
    expect(oneReal.labels.best).toBe("STRONGEST OBSERVED LISTINGS");

    const single = sellerProductPerformance([L({ listingId: "r1", soldHistory: real(10, 30) })], NOW);
    expect(single.mode).toBe("real");
    expect(single.best).toHaveLength(1);
    expect(single.weakest).toHaveLength(0);
    expect(single.notes.join(" ")).toMatch(/nothing to compare/);
  });

  it("caps each section at five entries without overlap between best and weakest", () => {
    const many = Array.from({ length: 14 }, (_, i) => L({ listingId: `m${String(i).padStart(2, "0")}`, soldHistory: real(i + 1, (i + 1) * 3) }));
    const p = sellerProductPerformance(many, NOW);
    expect(p.best).toHaveLength(5);
    expect(p.weakest).toHaveLength(5);
    const ids = new Set([...p.best, ...p.weakest].map((e) => e.listingId));
    expect(ids.size).toBe(10);
    expect(p.best[0].listingId).toBe("m13");
    expect(p.weakest[0].listingId).toBe("m00");
  });
});

function atLeastMedium(level: string) {
  return rank(level) >= rank("MEDIUM");
}

describe("sellerProductPerformance — emerging and declining", () => {
  it("emerging needs recency AND positive counter growth", () => {
    const listings = [
      L({ listingId: "base1", firstSeenAt: ago(40), snapshots: [snap(20, 10), snap(1, 20)] }),
      L({ listingId: "base2", firstSeenAt: ago(40), snapshots: [snap(20, 5), snap(1, 6)] }),
      L({ listingId: "new1", firstSeenAt: ago(5), snapshots: [snap(4, 0), snap(0.2, 6)] }),
      L({ listingId: "new2", firstSeenAt: ago(40), itemCreationDate: ago(10), lifetimeSoldQuantity: 6 }),
      L({ listingId: "new3", firstSeenAt: ago(3) }), // recent but no growth evidence
      L({ listingId: "old", firstSeenAt: ago(40), itemCreationDate: ago(200), lifetimeSoldQuantity: 100 }),
    ];
    const p = sellerProductPerformance(listings, NOW);
    expect(p.mode).toBe("observed");
    const em = new Map(p.emerging.map((e) => [e.listingId, e]));
    expect([...em.keys()].sort()).toEqual(["new1", "new2"]);
    expect(em.get("new1")?.evidence).toBe("OBSERVED");
    expect(em.get("new1")?.signals[0]).toBe("First seen by Arbitra 5 days ago");
    expect(em.get("new2")?.evidence).toBe("ESTIMATED");
    expect(em.get("new2")?.signals).toEqual(["Listed on eBay 10 days ago (eBay creation date)", "6 sold since it was listed 10 days ago (eBay lifetime counter)", PERFORMANCE_LABELS.estimatedNote]);
  });

  it("listings seen on Arbitra's first look are not 'recently first seen'", () => {
    const listings = ["a", "b", "c"].map((id, i) => L({ listingId: id, firstSeenAt: ago(5), snapshots: [snap(4.9, 0), snap(0.2, 4 + i)] }));
    const p = sellerProductPerformance(listings, NOW);
    expect(p.mode).toBe("observed");
    expect(p.emerging).toEqual([]);
  });

  it("declining: slowed real sales, inactive listings, and repeated cuts with a flat counter", () => {
    const listings = [
      L({ listingId: "r1", soldHistory: real(20, 60) }),
      L({ listingId: "r2", soldHistory: real(8, 24) }),
      L({ listingId: "d1", soldHistory: real(2, 30) }),
      L({ listingId: "d2", active: false, lastSeenAt: ago(8) }),
      L({ listingId: "d3", snapshots: [snap(10, 5, 20), snap(6, 5, 18), snap(1, 5, 16)] }),
      L({ listingId: "ok", snapshots: [snap(10, 5, 20), snap(6, 5, 18), snap(1, 9, 16)] }), // cuts, but the counter grew
    ];
    const p = sellerProductPerformance(listings, NOW);
    expect(p.mode).toBe("real");
    expect(p.declining.map((e) => e.listingId)).toEqual(["d1", "d3", "d2"]);
    const [d1, d3, d2] = p.declining;
    expect(d1.evidence).toBe("REAL");
    expect(d1.signals[0]).toMatch(/Sales slowed: 0\.07\/day in the last 30 days vs 0\.47\/day in the 60 days before \(eBay Insights\)/);
    expect(d3.evidence).toBe("OBSERVED");
    expect(d3.signals[0]).toBe("2 price cuts with no sold-counter growth over 9 days (observed by Arbitra)");
    expect(d2.signals[0]).toMatch(/^No longer active — last seen /);
    expect(d2.ratePerDay).toBeNull();
    expect(p.best.some((e) => e.listingId === "d2")).toBe(false);
  });
});

describe("sellerProductPerformance — honesty guarantees", () => {
  const fixtures: SellerListingInput[][] = [
    [L({ listingId: "r1", soldHistory: real(30, 80) }), L({ listingId: "r2", soldHistory: real(3, 9) }), L({ listingId: "d", active: false })],
    [L({ listingId: "o1", snapshots: [snap(10, 1), snap(1, 9)] }), L({ listingId: "o2", snapshots: [snap(10, 1), snap(1, 2)] })],
    [L({ listingId: "e1", lifetimeSoldQuantity: 10, itemCreationDate: ago(50) }), L({ listingId: "e2", lifetimeSoldQuantity: 1, itemCreationDate: ago(50) })],
    [L({ listingId: "n1" })],
    [],
  ];

  it("never uses top-seller wording in any output", () => {
    for (const f of fixtures) {
      const p = sellerProductPerformance(f, NOW);
      expect(JSON.stringify(p)).not.toMatch(NO_TOP_SELLER_WORDING);
      assertClean(p);
    }
    const { profile, listings, observations } = demoSeller();
    const d = buildSellerDossier({ profile, listings, observations, now: NOW });
    expect(JSON.stringify(d)).not.toMatch(NO_TOP_SELLER_WORDING);
    expect(JSON.stringify(compareSellers([d, d]))).not.toMatch(NO_TOP_SELLER_WORDING);
  });

  it("never uses top-seller wording in the module or its components", () => {
    const root = process.cwd();
    const files = [join(root, "src/lib/intelligence/seller-intel.ts")];
    const dir = join(root, "src/components/intelligence/sellers");
    try {
      for (const f of readdirSync(dir)) files.push(join(dir, f));
    } catch {
      // components not present — module check still applies
    }
    for (const f of files) expect(readFileSync(f, "utf8"), f).not.toMatch(NO_TOP_SELLER_WORDING);
  });

  it("labels demo listings and caps confidence", () => {
    const p = sellerProductPerformance([L({ listingId: "a", source: "demo", soldHistory: real(9, 20) }), L({ listingId: "b", source: "demo", soldHistory: real(3, 9) })], NOW);
    expect(p.isDemo).toBe(true);
    expect(p.best[0].isDemo).toBe(true);
    expect(p.confidence.reasons[0]).toMatch(/demo/i);
    expect(p.confidence.score).toBeLessThanOrEqual(55);
  });

  it("is deterministic with a fixed now and independent of input order", () => {
    for (const f of fixtures) {
      expect(sellerProductPerformance([...f].reverse(), NOW)).toEqual(sellerProductPerformance(f, NOW));
    }
  });
});

// Type-level guard: the dossier shape the UI depends on stays exported.
export type _DossierCheck = SellerDossier["threatScore"];
