import { AMAZON_MARKETPLACES } from "@/lib/domain/amazon-url";
import { runAnalysis, type AnalysisResult } from "@/lib/domain/analysis";
import { DEFAULT_SETTINGS, type ResearchSettings } from "@/lib/domain/settings";
import { DemoMarketplaceProvider, DemoSalesProvider, DemoSourceProvider } from "@/lib/providers/demo/demoProviders";
import { findCandidates } from "@/lib/providers/productMatcher";

/**
 * A real AnalysisResult produced by the demo pipeline (every figure tagged `demo`).
 * Demo ASINs: B0DEMO0001 … see src/lib/providers/demo/catalog.ts.
 */
export async function demoAnalysis(asin = "B0DEMO0002", settings: ResearchSettings = DEFAULT_SETTINGS, now = new Date()): Promise<AnalysisResult> {
  const product = await new DemoSourceProvider().getProduct(asin, AMAZON_MARKETPLACES[0]);
  const search = await findCandidates(product, new DemoMarketplaceProvider());
  const sales = await new DemoSalesProvider().getListingSales(search.candidates);
  return runAnalysis({
    product,
    queryPlan: search.plan,
    candidates: search.candidates,
    salesByListing: sales,
    priceHistory: [],
    settings,
    competitorDataFetchedAt: now.toISOString(),
    now,
  });
}

/** Same analysis re-labelled as live eBay data with NO sold data at all (the pre-Insights reality). */
export async function liveLikeAnalysisWithoutSales(asin = "B0DEMO0002", now = new Date()): Promise<AnalysisResult> {
  const demo = await demoAnalysis(asin, DEFAULT_SETTINGS, now);
  const product = { ...demo.product, source: "user" as const, price: { ...demo.product.price, source: "user" as const } };
  const candidates = demo.listings.map((l) => ({ ...l.listing, source: "ebay_api" as const, lifetimeSoldQuantity: null }));
  return runAnalysis({
    product,
    queryPlan: demo.queryPlan,
    candidates,
    salesByListing: new Map(),
    priceHistory: [],
    settings: DEFAULT_SETTINGS,
    competitorDataFetchedAt: now.toISOString(),
    now,
  });
}
