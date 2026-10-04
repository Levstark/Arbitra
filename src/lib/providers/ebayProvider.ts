import type { MarketplaceCode } from "@/lib/domain/types";
import { DemoMarketplaceProvider } from "./demo/demoProviders";
import { EbayProvider } from "./ebay/browseProvider";
import { EbayInsightsSalesProvider } from "./ebay/insightsProvider";
import type { EbayCredentials } from "./ebay/oauth";
import type { MarketplaceProvider, SalesDataProvider } from "./types";

/**
 * eBay provider factory. Live = official Browse API; demo = generated data.
 * Swap or add implementations here (e.g. a licensed sold-data feed) without
 * touching the services.
 */

export type { EbayCredentials };

export function createEbayProvider(opts: {
  mode: "demo" | "live";
  credentials?: EbayCredentials | null;
  marketplace: MarketplaceCode;
  deliveryPostcode?: string | null;
}): MarketplaceProvider {
  if (opts.mode === "demo") return new DemoMarketplaceProvider();
  if (!opts.credentials) throw new Error("eBay credentials required for live mode");
  return new EbayProvider(opts.credentials, opts.marketplace, { deliveryPostcode: opts.deliveryPostcode });
}

export function createEbayInsightsProvider(opts: { credentials: EbayCredentials | null; marketplace: MarketplaceCode; enabled: boolean }): SalesDataProvider | null {
  if (!opts.credentials || !opts.enabled) return null;
  return new EbayInsightsSalesProvider(opts.credentials, opts.marketplace, opts.enabled);
}
