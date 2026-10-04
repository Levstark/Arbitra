import type { Currency, MarketplaceCode } from "@/lib/domain/types";

/**
 * eBay environment + marketplace configuration (no secrets here).
 *
 * Sources (checked against eBay's official OpenAPI contracts, Browse API v1.20.x):
 *  - API hosts:    production https://api.ebay.com, sandbox https://api.sandbox.ebay.com
 *  - OAuth token:  POST {apiBase}/identity/v1/oauth2/token (client credentials grant)
 *  - Browse API:   {apiBase}/buy/browse/v1
 *  - Notification: {apiBase}/commerce/notification/v1 (public keys for push-notification signatures)
 *  - Headers:      X-EBAY-C-MARKETPLACE-ID is required outside the US (eBay silently defaults to EBAY_US otherwise);
 *                  X-EBAY-C-ENDUSERCTX contextualLocation=country%3DGB[%2Czip%3D…] improves shipping estimates.
 */

export type EbayEnvironment = "production" | "sandbox";

export interface EbayEnvironmentConfig {
  environment: EbayEnvironment;
  apiBase: string;
  /** Public website for item/seller links (sandbox listings live on sandbox.ebay.com). */
  webBase: (marketplace: MarketplaceCode) => string;
}

export function ebayEnvironmentConfig(environment: EbayEnvironment): EbayEnvironmentConfig {
  if (environment === "sandbox") {
    return { environment, apiBase: "https://api.sandbox.ebay.com", webBase: () => "https://sandbox.ebay.com" };
  }
  return { environment, apiBase: "https://api.ebay.com", webBase: (m) => `https://${EBAY_MARKETPLACES[m].site}` };
}

export interface MarketplaceConfig {
  id: MarketplaceCode;
  country: string;
  currency: Currency;
  language: string;
  site: string;
}

export const EBAY_MARKETPLACES: Record<MarketplaceCode, MarketplaceConfig> = {
  EBAY_GB: { id: "EBAY_GB", country: "GB", currency: "GBP", language: "en-GB", site: "www.ebay.co.uk" },
  EBAY_US: { id: "EBAY_US", country: "US", currency: "USD", language: "en-US", site: "www.ebay.com" },
  EBAY_DE: { id: "EBAY_DE", country: "DE", currency: "EUR", language: "de-DE", site: "www.ebay.de" },
  EBAY_FR: { id: "EBAY_FR", country: "FR", currency: "EUR", language: "fr-FR", site: "www.ebay.fr" },
  EBAY_IT: { id: "EBAY_IT", country: "IT", currency: "EUR", language: "it-IT", site: "www.ebay.it" },
  EBAY_ES: { id: "EBAY_ES", country: "ES", currency: "EUR", language: "es-ES", site: "www.ebay.es" },
  EBAY_CA: { id: "EBAY_CA", country: "CA", currency: "CAD", language: "en-CA", site: "www.ebay.ca" },
  EBAY_AU: { id: "EBAY_AU", country: "AU", currency: "AUD", language: "en-AU", site: "www.ebay.com.au" },
};

/** Value for the X-EBAY-C-ENDUSERCTX header (URL-encoded as eBay requires). */
export function endUserContext(marketplace: MarketplaceCode, postcode?: string | null): string {
  const parts = [`country=${EBAY_MARKETPLACES[marketplace].country}`];
  const zip = postcode?.replace(/[^A-Za-z0-9 ]/g, "").trim();
  if (zip) parts.push(`zip=${zip}`);
  return `contextualLocation=${encodeURIComponent(parts.join(","))}`;
}

/** Browse API search limits (eBay contract): limit 1–200, offset a multiple of limit, ≤ 10,000 results. */
export const BROWSE_LIMITS = { maxLimit: 200, defaultLimit: 50, maxOffset: 9999, maxResults: 10_000, maxGetItemsIds: 20 } as const;

export const EBAY_SCOPES = {
  public: "https://api.ebay.com/oauth/api_scope",
  insights: "https://api.ebay.com/oauth/api_scope/buy.marketplace.insights",
} as const;
