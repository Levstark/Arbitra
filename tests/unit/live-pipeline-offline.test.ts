import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { DemandPanel } from "@/components/product/demand-panel";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AMAZON_MARKETPLACES } from "@/lib/domain/amazon-url";
import { runAnalysis } from "@/lib/domain/analysis";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { productFromManualInput } from "@/lib/providers/amazon/manualProvider";
import { EbayProvider, resetEbayProviderCaches } from "@/lib/providers/ebay/browseProvider";
import { resetEbayHealth } from "@/lib/providers/ebay/health";
import { resetEbayTokenCache } from "@/lib/providers/ebay/oauth";
import { findCandidates } from "@/lib/providers/productMatcher";
import { CompositeSalesProvider, LifetimeAverageSalesProvider, ObservedSnapshotSalesProvider } from "@/lib/providers/salesProvider";
import { fixture, json, mockFetch, noSleep, SEARCH_PATH, TOKEN_PATH } from "../helpers/ebay-mock";

/**
 * The live analysis path end to end, offline: a user-supplied source product → EbayProvider (mocked
 * eBay responses shaped like the official API) → matcher → sold-data chain → analysis → demand panel.
 * Proves the pipeline works on eBay-shaped data and that nothing demo or fabricated sneaks in.
 */

beforeEach(() => {
  resetEbayTokenCache();
  resetEbayHealth();
  resetEbayProviderCaches();
});

async function analyse() {
  const product = productFromManualInput(
    "B0TEST0001",
    AMAZON_MARKETPLACES[0],
    { title: "Kelvora KX-125A Atomic Wall Clock 12.5 Inch Radio Controlled Digital Display, Black", price: 19.99, shipping: 0, brand: "Kelvora", model: "KX-125A", gtin: "5060123456783", colour: "Black" },
    "https://www.amazon.co.uk/dp/B0TEST0001",
  );
  const detail = fixture<Record<string, unknown>>("item-kelvora-black.json");
  const m = mockFetch({
    [TOKEN_PATH]: () => json(fixture("oauth-token.json")),
    [SEARCH_PATH]: () => json(fixture("search-kelvora-clock.json")),
    // getItems returns full detail for the top candidates; only the black listing has a detail fixture
    "GET /buy/browse/v1/item/": (c) => json({ items: c.url.searchParams.get("item_ids")!.split(",").includes("v1|176543210987|0") ? [detail] : [] }),
  });
  const ebay = new EbayProvider({ clientId: "id", clientSecret: "secret", environment: "production" }, "EBAY_GB", { deps: { fetch: m.fetch, sleep: noSleep } });
  const search = await findCandidates(product, ebay);
  const sales = new CompositeSalesProvider([new ObservedSnapshotSalesProvider(async () => new Map()), new LifetimeAverageSalesProvider()]);
  const { sales: salesByListing } = await sales.getListingSales(search.candidates);
  const result = runAnalysis({
    product,
    queryPlan: search.plan,
    candidates: search.candidates,
    salesByListing,
    priceHistory: [],
    settings: DEFAULT_SETTINGS,
    competitorDataFetchedAt: new Date().toISOString(),
  });
  return { result, search, calls: m.calls };
}

describe("live analysis pipeline on eBay-shaped data (offline)", () => {
  it("runs barcode + keyword searches and enriches top candidates in one batch call", async () => {
    const { search, calls } = await analyse();
    expect(search.queriesRun[0]).toMatchObject({ strategy: "barcode" });
    const searchCalls = calls.filter((c) => c.url.pathname.endsWith("/item_summary/search"));
    expect(searchCalls[0].url.searchParams.get("gtin")).toBe("5060123456783");
    expect(calls.filter((c) => c.url.pathname === "/buy/browse/v1/item/").length).toBe(1);
  });

  it("classifies competitors correctly and keeps variants/accessories/used out of the competitor set", async () => {
    const { result } = await analyse();
    expect(result.isDemo).toBe(false);
    const role = (suffix: string) => result.listings.find((l) => l.listing.listingId.includes(suffix))?.role;
    expect(role("210987")).toBe("competitor"); // same GTIN
    expect(role("210992")).toBe("competitor"); // same brand + model
    expect(role("210988")).not.toBe("competitor"); // 3-pack
    expect(role("210990")).not.toBe("competitor"); // accessory
    expect(role("210989")).not.toBe("competitor"); // used
    expect(role("210991")).not.toBe("competitor"); // white variant
    expect(result.listings.every((l) => l.listing.source === "ebay_api")).toBe(true);
    const exact = result.listings.find((l) => l.listing.listingId.includes("210987"))!;
    expect(exact.listing.seller.username).toBe("clockhub_uk"); // seller intelligence kept
    expect(exact.match.band).toBe("exact");
  });

  it("uses only eBay's lifetime counter as an ESTIMATE, never as reported sales, and shows the banner", async () => {
    const { result } = await analyse();
    // only the enriched listing has eBay's lifetime sold counter → an estimate for that one listing
    expect(result.sales.source).toBe("estimated");
    expect(result.sales.listingsWithData).toBe(1);
    expect(result.sales.lastSoldAt.value).toBeNull();
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(DemandPanel, { result })));
    expect(html).toContain("HISTORICAL SALES DATA UNAVAILABLE");
    expect(html).toContain("ESTIMATED");
  });

  it("with no lifetime counters at all, demand shows UNAVAILABLE instead of zeros", async () => {
    const { result } = await analyse();
    const stripped = runAnalysis({
      product: result.product,
      queryPlan: result.queryPlan,
      candidates: result.listings.map((l) => ({ ...l.listing, lifetimeSoldQuantity: null })),
      salesByListing: new Map(),
      priceHistory: [],
      settings: DEFAULT_SETTINGS,
      competitorDataFetchedAt: new Date().toISOString(),
    });
    expect(Object.values(stripped.sales.windows).every((w) => w.value === null)).toBe(true);
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(DemandPanel, { result: stripped })));
    expect(html).toContain("HISTORICAL SALES DATA UNAVAILABLE");
    expect(html).not.toMatch(/Sales last 30 days[^<]*<\/[^>]+>\s*<[^>]+>0</);
  });
});
