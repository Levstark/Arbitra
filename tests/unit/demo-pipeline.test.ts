import { describe, expect, it } from "vitest";
import { AMAZON_MARKETPLACES } from "@/lib/domain/amazon-url";
import { runAnalysis } from "@/lib/domain/analysis";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { DEMO_CATALOG } from "@/lib/providers/demo/catalog";
import { DemoMarketplaceProvider, DemoSalesProvider, DemoSourceProvider } from "@/lib/providers/demo/demoProviders";
import { findCandidates } from "@/lib/providers/productMatcher";

async function analyse(asin: string) {
  const product = await new DemoSourceProvider().getProduct(asin, AMAZON_MARKETPLACES[0]);
  const search = await findCandidates(product, new DemoMarketplaceProvider());
  const sales = await new DemoSalesProvider().getListingSales(search.candidates);
  return runAnalysis({ product, queryPlan: search.plan, candidates: search.candidates, salesByListing: sales, priceHistory: [], settings: DEFAULT_SETTINGS, competitorDataFetchedAt: new Date().toISOString() });
}

describe("demo pipeline", () => {
  it("produces a spread of verdicts across the demo catalogue", async () => {
    const verdicts = new Set<string>();
    for (const a of DEMO_CATALOG) verdicts.add((await analyse(a.asin)).verdict.code);
    for (const v of ["STRONG", "OVERSATURATED", "LOW_DEMAND", "INSUFFICIENT_DATA"]) expect(verdicts).toContain(v);
  });

  it("tags every demo figure with the demo source", async () => {
    const r = await analyse("B0DEMO0002");
    expect(r.isDemo).toBe(true);
    expect(r.product.source).toBe("demo");
    expect(r.sales.source).toBe("demo");
    expect(r.listings.every((l) => l.listing.source === "demo")).toBe(true);
  });

  it("never attaches demo sales to real listings", async () => {
    const real = { ...(await new DemoMarketplaceProvider().search("desk fan")).listings[0], source: "ebay_api" as const };
    const sales = await new DemoSalesProvider().getListingSales([real]);
    expect(sales.size).toBe(0);
  });

  it("excludes accessories and variations from competitors", async () => {
    const r = await analyse("B0DEMO0001");
    const competitors = r.listings.filter((l) => l.role === "competitor").map((l) => l.listing.title.toLowerCase());
    expect(competitors.some((t) => t.includes("replacement"))).toBe(false);
    expect(competitors.some((t) => t.includes("2 pack"))).toBe(false);
    expect(competitors.some((t) => t.includes("16 inch"))).toBe(false);
  });
});
