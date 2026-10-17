import { SOURCE_LABELS, type DataSource } from "@/lib/domain/types";

/**
 * Data-source router (pure — no server imports, no network).
 *
 * One capability can be supplied by several sources of very different trust, and the official
 * eBay API is only ever one of them and always optional. Given what is actually connected, this
 * answers the only question the services and UI need: "for this capability, which source should
 * we use, which are also possible, and what can none of them ever tell us?" It never invents a
 * source, never marks one available without a reason, and never lets a missing API block the
 * public-page path.
 */

export type DataCapability =
  | "seller_profile"
  | "seller_active_listings"
  | "seller_sold_results"
  | "product_market"
  | "supplier_cost"
  | "own_sales";

export interface RouteAvailability {
  dataMode: "auto" | "demo";
  /** eBay Browse API credentials are configured (env or the user's own). */
  ebayApiConfigured: boolean;
  /** eBay Marketplace Insights (official sold history) is enabled and the account can reach it. */
  ebayInsightsEnabled: boolean;
  /** The user has imported seller-scoped Product Research. */
  productResearchImported?: boolean;
}

export interface SourceOption {
  source: DataSource;
  label: string;
  available: boolean;
  /** Plain-language reason this source is (or isn't) usable for this capability. */
  why: string;
}

export interface CapabilityRoute {
  capability: DataCapability;
  /** Best available source, or null when the user must act first (no source can supply it yet). */
  primary: DataSource | null;
  options: SourceOption[];
  /** What this capability can never provide, whatever is connected. */
  limitations: string[];
}

const opt = (source: DataSource, available: boolean, why: string): SourceOption => ({ source, label: SOURCE_LABELS[source], available, why });

const LIMITS: Record<DataCapability, string[]> = {
  seller_profile: ["A public seller page shows the feedback score and what is listed now — never the seller's revenue or private sales."],
  seller_active_listings: [
    "Only the listings eBay puts on the pages you capture — a sample of the seller's catalogue, not their whole inventory.",
    "A listing being live is not a sale: no revenue, profit or conversion is inferred from active listings.",
  ],
  seller_sold_results: [
    "eBay's public sold search reaches back only about 90 days.",
    "A listing's “N sold” is a lifetime counter, not a dated sale, and is never counted as one.",
  ],
  product_market: ["Sold results reach back only about 90 days; lifetime sold counters are never treated as dated sales."],
  supplier_cost: ["Costs come only from a page the user captured or typed in — Arbitra never guesses a supplier price."],
  own_sales: ["Your own orders come only from a Seller Hub report or CSV you import; seller accounts are never signed into or scraped."],
};

/** Options per capability, best source first. `primary` is the first available in this order. */
function optionsFor(capability: DataCapability, a: RouteAvailability): SourceOption[] {
  switch (capability) {
    case "seller_profile":
      return [
        opt("ebay_api", a.ebayApiConfigured, "Official eBay user data for a username (feedback, registration)."),
        opt("browser_observed", true, "The public seller page (/usr/<name>) captured with the Browser Companion."),
        opt("user", true, "Values you can see on the public seller page and type in."),
      ];
    case "seller_active_listings":
      return [
        opt("ebay_api", a.ebayApiConfigured, "The official Browse API can return one seller's active listings."),
        opt("browser_observed", true, "eBay's public seller search page (_ssn) captured with the Browser Companion."),
        opt("ebay_product_research", !!a.productResearchImported, "Seller-scoped Product Research you have already imported."),
        opt("observed", true, "Anything already captured and stored for this seller is re-used."),
      ];
    case "seller_sold_results":
      return [
        opt("ebay_insights", a.ebayApiConfigured && a.ebayInsightsEnabled, "Official sold history from the Marketplace Insights API (opt-in; eBay must approve access)."),
        opt("browser_observed", true, "eBay's public sold search for the seller, captured with the Browser Companion (about 90 days)."),
        opt("ebay_product_research", !!a.productResearchImported, "Dated sold rows you have imported from Product Research."),
      ];
    case "product_market":
      return [
        opt("ebay_api", a.ebayApiConfigured, "The official Browse API can return active listings and item specifics."),
        opt("browser_observed", true, "Public eBay search pages captured with the Browser Companion."),
        opt("ebay_product_research", !!a.productResearchImported, "Product Research you have already imported."),
        opt("csv_import", true, "A Product Research CSV you exported and imported."),
      ];
    case "supplier_cost":
      return [
        opt("supplier_observation", true, "A supplier (e.g. Amazon) product page captured with the Browser Companion."),
        opt("amazon_api", false, "Reserved for an official supplier API; not configured."),
        opt("user", true, "A cost you enter manually."),
      ];
    case "own_sales":
      return [
        opt("seller_hub", true, "A Seller Hub orders report you export and import."),
        opt("csv_import", true, "Any CSV of your own orders you import."),
      ];
  }
}

export function routeCapability(capability: DataCapability, availability: RouteAvailability): CapabilityRoute {
  if (availability.dataMode === "demo") {
    return {
      capability,
      primary: "demo",
      options: [opt("demo", true, "Demo mode is on — generated sample data is used for every screen.")],
      limitations: LIMITS[capability],
    };
  }
  const options = optionsFor(capability, availability);
  const primary = options.find((o) => o.available)?.source ?? null;
  return { capability, primary, options, limitations: LIMITS[capability] };
}

export interface SellerResearchRoute {
  profile: CapabilityRoute;
  activeListings: CapabilityRoute;
  soldResults: CapabilityRoute;
  /** The sources the seller-research builder should prefer, in order. */
  preferredSources: DataSource[];
  /** One-line, user-facing summary for the seller page. */
  summary: string;
}

/**
 * The seller-research route: profile, active listings and sold results for one seller. The
 * official API is used when present, but the public-page route always exists, so the feature
 * works with no eBay developer account at all.
 */
export function sellerResearchRoute(availability: RouteAvailability): SellerResearchRoute {
  const profile = routeCapability("seller_profile", availability);
  const activeListings = routeCapability("seller_active_listings", availability);
  const soldResults = routeCapability("seller_sold_results", availability);
  const preferredSources = [...new Set([profile.primary, activeListings.primary, soldResults.primary].filter((s): s is DataSource => !!s))];
  const usesOfficialApi = preferredSources.some((s) => s === "ebay_api" || s === "ebay_insights");
  const summary =
    availability.dataMode === "demo"
      ? "Demo mode: seller pages use generated sample data."
      : usesOfficialApi
        ? "Using the official eBay API where it applies; public seller pages captured with the Browser Companion fill the rest."
        : "No official eBay API needed — this works from public seller pages captured with the Browser Companion.";
  return { profile, activeListings, soldResults, preferredSources, summary };
}
