import type { MarketplaceCode } from "@/lib/domain/types";
import { DemoMarketplaceProvider } from "./demo/demoProviders";
import { EbayProvider } from "./ebay/browseProvider";
import { EbayInsightsSalesProvider } from "./ebay/insightsProvider";
import type { EbayCredentials } from "./ebay/oauth";
import type {
  MarketplaceProvider,
  SalesDataProvider,
} from "./types";

/**
 * eBay provider factory. Live = official Browse API; demo = generated data.
 * Swap or add implementations here (e.g. a licensed sold-data feed) without
 * touching the services.
 */

export type { EbayCredentials };
function createUnavailableEbayProvider(
  marketplace: MarketplaceCode,
): MarketplaceProvider {
  const warning =
    "eBay live marketplace data is not configured. Using other available real data sources.";

  return {
    info: {
      id: "ebay",
      label: "eBay",
      source: "unavailable",
      configured: false,
      note: warning,
    },

    marketplace,

    async search() {
      return {
        listings: [],
        total: null,
        warnings: [warning],
      };
    },

    async getListing() {
      return null;
    },

    async getListings() {
      return new Map();
    },

    async searchBySeller() {
      return {
        listings: [],
        total: null,
        warnings: [warning],
        seller: null,
      };
    },

    async listCategories() {
      return [];
    },
  };
}
export function createEbayProvider(opts: {
  mode: "demo" | "live";
  credentials?: EbayCredentials | null;
  marketplace: MarketplaceCode;
  deliveryPostcode?: string | null;
}): MarketplaceProvider {
  if (opts.mode === "demo") return new DemoMarketplaceProvider();
  if (!opts.credentials) {
    return createUnavailableEbayProvider(opts.marketplace);
  }
  const live = new EbayProvider(opts.credentials, opts.marketplace, { deliveryPostcode: opts.deliveryPostcode });
  const unavailable = { listings: [], total: null, warnings: ["eBay API unavailable. Captured, imported and stored evidence remain available; no marketplace values were invented."] };
  return {
    info: live.info, marketplace: live.marketplace,
    search: async (...args) => { try { return await live.search(...args); } catch { return unavailable; } },
    searchBySeller: async (...args) => { try { return await live.searchBySeller(...args); } catch { return { ...unavailable, seller: null }; } },
    getListing: async (...args) => { try { return await live.getListing(...args); } catch { return null; } },
    getListings: async (...args) => { try { return await live.getListings(...args); } catch { return new Map(); } },
    listCategories: async () => { try { return await live.listCategories(); } catch { return []; } },
  };
}

export function createEbayInsightsProvider(opts: { credentials: EbayCredentials | null; marketplace: MarketplaceCode; enabled: boolean }): SalesDataProvider | null {
  if (!opts.credentials || !opts.enabled) return null;
  return new EbayInsightsSalesProvider(opts.credentials, opts.marketplace, opts.enabled);
}
