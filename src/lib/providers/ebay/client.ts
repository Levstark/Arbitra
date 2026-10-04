import type { MarketplaceCode } from "@/lib/domain/types";
import { EBAY_MARKETPLACES, EBAY_SCOPES, ebayEnvironmentConfig, endUserContext } from "./config";
import { EbayApiError, ebayHttp, type EbayHttpDeps } from "./http";
import { getEbayAppToken, invalidateEbayToken, type EbayCredentials } from "./oauth";

/**
 * Authenticated eBay REST client. Every request carries:
 *   Authorization: Bearer <application token>   (refreshed once automatically after a 401)
 *   X-EBAY-C-MARKETPLACE-ID: EBAY_GB            (eBay defaults to EBAY_US when this is missing)
 *   X-EBAY-C-ENDUSERCTX: contextualLocation=country%3DGB[%2Czip%3D…]
 *   Accept-Language: en-GB
 * Retries, timeouts and rate-limit handling live in ./http.ts.
 */

export interface EbayClientOptions {
  credentials: EbayCredentials;
  marketplace: MarketplaceCode;
  /** Optional delivery postcode for more accurate shipping costs (EBAY_DELIVERY_POSTCODE). */
  deliveryPostcode?: string | null;
  deps?: EbayHttpDeps;
}

export class EbayClient {
  readonly apiBase: string;
  constructor(readonly opts: EbayClientOptions) {
    this.apiBase = ebayEnvironmentConfig(opts.credentials.environment).apiBase;
  }

  get environment() {
    return this.opts.credentials.environment;
  }

  get marketplace() {
    return this.opts.marketplace;
  }

  async get<T>(path: string, query?: URLSearchParams, init: { scope?: string; timeoutMs?: number; service?: string; marketplaceHeaders?: boolean } = {}): Promise<T> {
    const scope = init.scope ?? EBAY_SCOPES.public;
    const url = `${this.apiBase}${path}${query && [...query.keys()].length ? `?${query.toString()}` : ""}`;
    const attempt = async () => {
      const token = await getEbayAppToken(this.opts.credentials, scope, this.opts.deps);
      const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
      if (init.marketplaceHeaders !== false) {
        headers["X-EBAY-C-MARKETPLACE-ID"] = this.opts.marketplace;
        headers["X-EBAY-C-ENDUSERCTX"] = endUserContext(this.opts.marketplace, this.opts.deliveryPostcode);
        headers["Accept-Language"] = EBAY_MARKETPLACES[this.opts.marketplace].language;
      }
      return ebayHttp<T>({ url, headers, timeoutMs: init.timeoutMs, environment: this.environment, service: init.service ?? "eBay" }, this.opts.deps);
    };
    try {
      return await attempt();
    } catch (err) {
      // An expired or revoked application token: drop it and try once with a fresh one.
      if (err instanceof EbayApiError && err.code === "AUTH_FAILED" && err.status === 401) {
        invalidateEbayToken(this.opts.credentials, scope);
        return attempt();
      }
      throw err;
    }
  }
}
