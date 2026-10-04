import { describe, expect, it } from "vitest";
import { bandFor, matchProducts } from "@/lib/domain/matcher";
import { extractMeasurements, extractPack } from "@/lib/domain/attributes";

const source = {
  title: "Wallarge Atomic Clock Battery Operated 12.5 Inch Self Setting Digital Wall Clock, Black",
  brand: "Wallarge",
  gtin: "5060123456789",
  model: "WL-125A",
};

describe("matchProducts", () => {
  it("treats an identical GTIN as an exact match", () => {
    const r = matchProducts(source, { title: "Wallarge 12.5\" Atomic Digital Wall Clock Self Setting Black", brand: "Wallarge", gtin: "5060123456789" });
    expect(r.score).toBeGreaterThanOrEqual(95);
    expect(r.band).toBe("exact");
  });

  it("matches UPC-12 against the equivalent EAN-13", () => {
    const r = matchProducts({ title: "Foo Bar Lamp", brand: "Foo", gtin: "012345678905" }, { title: "Foo Bar Lamp", brand: "Foo", gtin: "0012345678905" });
    expect(r.signals.find((s) => s.key === "gtin")?.status).toBe("match");
  });

  it("never reaches EXACT on title alone", () => {
    const r = matchProducts(source, { title: "Wallarge 12.5 Inch Atomic Digital Wall Clock Self-Setting Black", brand: "Wallarge" });
    expect(r.score).toBeLessThan(90);
    expect(r.score).toBeGreaterThanOrEqual(75);
  });

  it("does not treat a multipack as the same product", () => {
    const r = matchProducts(source, { title: "3 Pack Wallarge Atomic Digital Wall Clock 12.5 Inch Black", brand: "Wallarge" });
    expect(r.score).toBeLessThanOrEqual(50);
    expect(r.variationConflict).toBe(true);
    expect(r.differences.join(" ")).toMatch(/pack/i);
  });

  it("separates different explicit pack sizes", () => {
    const r = matchProducts({ title: "Pack of 2 Cotton Bath Towels 70x130cm Grey" }, { title: "Pack of 4 Cotton Bath Towels 70x130cm Grey" });
    expect(r.score).toBeLessThanOrEqual(45);
  });

  it("separates different sizes", () => {
    const r = matchProducts(source, { title: "Wallarge Atomic Digital Wall Clock 16 Inch Black", brand: "Wallarge" });
    expect(r.score).toBeLessThanOrEqual(50);
    expect(r.differences.join(" ")).toMatch(/size/i);
  });

  it("flags colour variations", () => {
    const r = matchProducts(source, { title: "Wallarge Atomic Digital Wall Clock 12.5 Inch White", brand: "Wallarge" });
    expect(r.score).toBeLessThanOrEqual(65);
  });

  it("excludes accessories for the product", () => {
    const r = matchProducts(source, { title: "Replacement Battery Cover for Wallarge 12.5 Atomic Wall Clock" });
    expect(r.isAccessory).toBe(true);
    expect(r.score).toBeLessThanOrEqual(30);
  });

  it("caps a different brand at similar/likely", () => {
    const r = matchProducts(source, { title: "Clockora Atomic Digital Wall Clock 12.5 Inch Self Setting Black", brand: "Clockora" });
    expect(r.score).toBeLessThanOrEqual(60);
    expect(r.differences.join(" ")).toMatch(/brand differs/i);
  });

  it("penalises used items", () => {
    const r = matchProducts(source, { title: "Wallarge Atomic Wall Clock 12.5 Inch Black", brand: "Wallarge", condition: "Used" });
    expect(r.score).toBeLessThanOrEqual(55);
  });

  it("uses the documented classification bands", () => {
    expect(bandFor(95).label).toBe("Exact Match");
    expect(bandFor(80).label).toBe("High Confidence");
    expect(bandFor(65).label).toBe("Likely Match");
    expect(bandFor(45).label).toBe("Similar Product");
    expect(bandFor(10).label).toBe("Low Confidence");
  });
});

describe("attribute extraction", () => {
  it("reads pack sizes in common formats", () => {
    expect(extractPack("Pack of 3 Towels").quantity).toBe(3);
    expect(extractPack("Towels 4-Pack").quantity).toBe(4);
    expect(extractPack("Twin Pack Water Bottle").quantity).toBe(2);
    expect(extractPack("Towels x6").quantity).toBe(6);
    expect(extractPack("Desk Fan").explicit).toBe(false);
    expect(extractPack("30 x 40 x 10 cm box").quantity).toBe(1);
  });

  it("normalises measurements and ignores '3 in 1'", () => {
    expect(extractMeasurements("12.5 Inch clock")[0].value).toBeCloseTo(317.5);
    expect(extractMeasurements("12.5\" clock")[0].value).toBeCloseTo(317.5);
    expect(extractMeasurements("3 in 1 charger 5 in stock")).toHaveLength(0);
    expect(extractMeasurements("750ml bottle")[0]).toMatchObject({ dimension: "volume", value: 750 });
  });
});
