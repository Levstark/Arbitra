import { describe, expect, it } from "vitest";
import { subjectFromListing } from "@/lib/domain/analysis";
import { MATCH_BANDS, bandFor, matchProducts, type MatchSubject } from "@/lib/domain/matcher";
import { parseEbayItem, parseSearchResponse, type EbayItemDetail, type EbaySearchResponse } from "@/lib/providers/ebay/parse";
import { fixture } from "../helpers/ebay-mock";

const ctx = { marketplace: "EBAY_GB" as const, environment: "production" as const };
const source: MatchSubject = {
  title: "Kelvora Atomic Wall Clock 12.5 Inch Radio Controlled Digital Display, Black",
  brand: "Kelvora",
  model: "KX-125A",
  gtin: "5060123456783",
  color: "Black",
  condition: "new",
  aspects: {},
};
const listings = parseSearchResponse(fixture<EbaySearchResponse>("search-kelvora-clock.json"), ctx).listings;
const byId = (suffix: string) => listings.find((l) => l.listingId.includes(suffix))!;
const match = (suffix: string) => matchProducts(source, subjectFromListing(byId(suffix)));

describe("match tiers", () => {
  it("has the five tiers with the documented thresholds", () => {
    expect(MATCH_BANDS.map((b) => [b.min, b.long])).toEqual([
      [90, "EXACT / VERY HIGH CONFIDENCE"],
      [75, "HIGH CONFIDENCE"],
      [60, "LIKELY MATCH"],
      [40, "SIMILAR"],
      [0, "LOW CONFIDENCE"],
    ]);
    expect([90, 89, 75, 74, 60, 59, 40, 39, 0].map((s) => bandFor(s).band)).toEqual(["exact", "high", "high", "likely", "likely", "similar", "similar", "low", "low"]);
  });
});

describe("matching real-shaped eBay results against a source product", () => {
  it("item detail with the same GTIN → EXACT", () => {
    const detail = parseEbayItem(fixture<EbayItemDetail>("item-kelvora-black.json"), ctx)!;
    const m = matchProducts(source, subjectFromListing(detail));
    expect(m.band).toBe("exact");
    expect(m.score).toBeGreaterThanOrEqual(95);
    expect(m.matched).toContain("Same GTIN/EAN barcode");
  });

  it("same brand + model number in the title (no barcode in the summary) → EXACT", () => {
    const m = match("210987");
    expect(m.band).toBe("exact");
    expect(m.matched.some((x) => /model number/i.test(x))).toBe(true);
  });

  it("a 3-pack never matches the single item", () => {
    const m = match("210988");
    expect(m.score).toBeLessThanOrEqual(50);
    expect(["similar", "low"]).toContain(m.band);
    expect(m.variationConflict).toBe(true);
    expect(m.differences.some((d) => /pack/i.test(d))).toBe(true);
  });

  it("a different colour is at most LIKELY, flagged as a variant", () => {
    const m = match("210991");
    expect(m.score).toBeLessThanOrEqual(65);
    expect(m.variationConflict).toBe(true);
    expect(m.differences.some((d) => /colour/i.test(d))).toBe(true);
  });

  it("used stock is capped below new-stock competitors", () => {
    const m = match("210989");
    expect(m.score).toBeLessThanOrEqual(55);
    expect(m.differences.some((d) => /used/i.test(d))).toBe(true);
  });

  it("an accessory/part is LOW confidence", () => {
    const m = match("210990");
    expect(m.band).toBe("low");
    expect(m.isAccessory).toBe(true);
  });

  it("a generic product of a different size is not a match", () => {
    const m = match("210994");
    expect(m.score).toBeLessThan(60);
  });

  it("a multi-variation listing without identifiers can't be EXACT", () => {
    const m = match("376500000001");
    expect(m.score).toBeLessThan(90);
  });
});

describe("matcher signals", () => {
  const base: MatchSubject = { title: "Acme Steel Water Bottle 750ml", brand: "Acme", condition: "new" };

  it("UPC-A and EAN-13 forms of the same barcode match", () => {
    const m = matchProducts({ ...base, gtin: "012345678905" }, { ...base, gtin: "0012345678905" });
    expect(m.band).toBe("exact");
  });

  it("matches when any of the listing's barcodes equals the source barcode", () => {
    const m = matchProducts({ ...base, gtin: "5060123456783" }, { ...base, gtin: "5060987654325", gtins: ["5060987654325", "05060123456783"] });
    expect(m.matched).toContain("Same GTIN/EAN barcode");
  });

  it("different barcodes cap the score (likely a different variant)", () => {
    const m = matchProducts({ ...base, gtin: "5060123456783" }, { ...base, gtin: "5060123456790" });
    expect(m.score).toBeLessThanOrEqual(74);
  });

  it("explicit pack sizes that differ are capped hard", () => {
    const m = matchProducts({ ...base, title: "Acme Steel Water Bottle 750ml Pack of 2" }, { ...base, title: "Acme Steel Water Bottle 750ml Pack of 6" });
    expect(m.score).toBeLessThanOrEqual(45);
    expect(m.variationConflict).toBe(true);
  });

  it("different model numbers are capped", () => {
    const m = matchProducts({ ...base, model: "AB-750" }, { ...base, mpn: "AB-500" });
    expect(m.score).toBeLessThanOrEqual(60);
  });

  it("different materials (stated on both sides) are a variant", () => {
    const m = matchProducts({ ...base, material: "Stainless Steel" }, { ...base, aspects: { Material: "Plastic" } });
    expect(m.score).toBeLessThanOrEqual(65);
    expect(m.differences.some((d) => /material/i.test(d))).toBe(true);
  });

  it("different clothing sizes are a variant; the same size counts as evidence", () => {
    const tee: MatchSubject = { title: "Acme Organic Cotton T-Shirt Crew Neck Navy", brand: "Acme", condition: "new" };
    const diff = matchProducts({ ...tee, size: "Medium" }, { ...tee, aspects: { Size: "L" } });
    expect(diff.score).toBeLessThanOrEqual(50);
    const same = matchProducts({ ...tee, size: "M" }, { ...tee, aspects: { Size: "M" } });
    expect(same.matched.some((x) => /Same size \(M\)/.test(x))).toBe(true);
  });

  it("an unbranded listing against a branded source is capped", () => {
    const m = matchProducts(base, { ...base, title: "Steel Water Bottle 750ml", brand: "Unbranded" });
    expect(m.score).toBeLessThanOrEqual(65);
  });
});
