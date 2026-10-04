import { describe, expect, it } from "vitest";
import { buildQueryPlan } from "@/lib/domain/query-builder";

describe("buildQueryPlan", () => {
  it("builds short identity-based queries instead of the full title", () => {
    const plan = buildQueryPlan({ title: "Wallarge Atomic Clock Battery Operated 12.5 Inch Self Setting Digital Wall Clock", brand: "Wallarge" });
    expect(plan.brand).toBe("Wallarge");
    expect(plan.size).toBe("12.5");
    expect(plan.productType).toBe("digital wall clock");
    expect(plan.keyFeature).toBe("atomic");
    const qs = plan.queries.map((q) => q.q);
    expect(qs).toContain("Wallarge 12.5 atomic wall clock");
    expect(qs).toContain("12.5 atomic digital wall clock");
    expect(qs.every((q) => q.length <= 100)).toBe(true);
  });

  it("uses brand + model when a model number is present", () => {
    const plan = buildQueryPlan({ title: "Lumina LED Strip Lights 10m RGB Colour Changing with Remote, Model LS-1020", brand: "Lumina" });
    expect(plan.queries[0].q).toBe("Lumina LS-1020");
  });

  it("keeps the pack size in queries for multipacks", () => {
    const plan = buildQueryPlan({ title: "Pack of 3 Egyptian Cotton Bath Towels 70 x 130 cm White" });
    expect(plan.packText).toBe("3 pack");
    expect(plan.queries[0].q).toContain("3 pack");
    expect(plan.productType).toContain("towel");
  });
});
