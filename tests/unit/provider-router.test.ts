import { describe, expect, it } from "vitest";
import { routeCapability, sellerResearchRoute, type RouteAvailability } from "@/lib/providers/router";

/**
 * The router must work with NO official eBay API and never mark a source available without a
 * reason. When the API is connected it is preferred; when it isn't, the public-page path is primary.
 */

const bare: RouteAvailability = { dataMode: "auto", ebayApiConfigured: false, ebayInsightsEnabled: false };
const withApi: RouteAvailability = { dataMode: "auto", ebayApiConfigured: true, ebayInsightsEnabled: false };
const withInsights: RouteAvailability = { dataMode: "auto", ebayApiConfigured: true, ebayInsightsEnabled: true };

describe("routeCapability", () => {
  it("never leaves a seller capability without a source — the public page is always available", () => {
    for (const cap of ["seller_profile", "seller_active_listings", "seller_sold_results"] as const) {
      const route = routeCapability(cap, bare);
      expect(route.primary).toBe("browser_observed");
      const browser = route.options.find((o) => o.source === "browser_observed")!;
      expect(browser.available).toBe(true);
      expect(browser.why).toMatch(/companion/i);
      expect(route.limitations.length).toBeGreaterThan(0);
    }
  });

  it("prefers the official API for active listings and profile when it is configured", () => {
    expect(routeCapability("seller_active_listings", withApi).primary).toBe("ebay_api");
    expect(routeCapability("seller_profile", withApi).primary).toBe("ebay_api");
    // sold history stays on the public page unless the Insights API is approved and enabled
    expect(routeCapability("seller_sold_results", withApi).primary).toBe("browser_observed");
  });

  it("uses the Insights API for sold history only when it is enabled", () => {
    expect(routeCapability("seller_sold_results", withInsights).primary).toBe("ebay_insights");
  });

  it("marks an unconfigured official source unavailable rather than guessing", () => {
    const api = routeCapability("seller_active_listings", bare).options.find((o) => o.source === "ebay_api")!;
    expect(api.available).toBe(false);
  });

  it("routes supplier cost and own sales to sources the user controls", () => {
    expect(routeCapability("supplier_cost", bare).primary).toBe("supplier_observation");
    expect(routeCapability("own_sales", bare).primary).toBe("seller_hub");
  });

  it("in demo mode routes everything to demo and says so", () => {
    const route = routeCapability("product_market", { ...bare, dataMode: "demo" });
    expect(route.primary).toBe("demo");
    expect(route.options).toHaveLength(1);
    expect(route.options[0].source).toBe("demo");
  });
});

describe("sellerResearchRoute", () => {
  it("says the feature needs no official API when nothing is configured", () => {
    const route = sellerResearchRoute(bare);
    expect(route.soldResults.primary).toBe("browser_observed");
    expect(route.preferredSources).toEqual(["browser_observed"]);
    expect(route.summary).toMatch(/No official eBay API needed/i);
  });

  it("summarises a mixed official + public route when the API is connected", () => {
    const route = sellerResearchRoute(withApi);
    expect(route.preferredSources).toContain("ebay_api");
    expect(route.preferredSources).toContain("browser_observed");
    expect(route.summary).toMatch(/official eBay API/i);
  });
});
