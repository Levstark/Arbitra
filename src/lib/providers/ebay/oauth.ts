import { createHash } from "node:crypto";
import { ProviderError } from "../types";
import { EBAY_SCOPES, ebayEnvironmentConfig, type EbayEnvironment } from "./config";
import { recordToken } from "./health";
import { ebayHttp, type EbayHttpDeps } from "./http";

/**
 * eBay OAuth: client credentials grant (Application access token) for public data APIs.
 * https://developer.ebay.com/api-docs/static/oauth-client-credentials-grant.html
 *
 *   POST {apiBase}/identity/v1/oauth2/token
 *   Content-Type: application/x-www-form-urlencoded
 *   Authorization: Basic base64(client_id:client_secret)
 *   grant_type=client_credentials&scope=https://api.ebay.com/oauth/api_scope
 *   → { access_token, expires_in: 7200, token_type: "Application Access Token" }
 *
 * eBay allows ~1,000 client-credentials token requests per day, so tokens are cached in
 * memory per (environment, client id, scope), refreshed 5 minutes before expiry, and
 * concurrent callers share one in-flight request. Tokens are never logged or returned
 * to the browser.
 */

export interface EbayCredentials {
  clientId: string;
  clientSecret: string;
  environment: EbayEnvironment;
}

export { EBAY_SCOPES };

export function ebayApiBase(env: EbayEnvironment): string {
  return ebayEnvironmentConfig(env).apiBase;
}

/** Refresh this long before eBay's stated expiry. */
export const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;

interface CachedToken {
  token: string;
  expiresAt: number;
}

const g = globalThis as unknown as { __arbitraEbayTokens?: Map<string, CachedToken>; __arbitraEbayTokenFlights?: Map<string, Promise<CachedToken>> };
g.__arbitraEbayTokens ??= new Map();
g.__arbitraEbayTokenFlights ??= new Map();
const tokens = g.__arbitraEbayTokens;
const inFlight = g.__arbitraEbayTokenFlights;

function cacheKey(creds: EbayCredentials, scope: string) {
  // hash the client id so the key never contains credentials verbatim
  return `${creds.environment}:${createHash("sha256").update(creds.clientId).digest("hex").slice(0, 16)}:${scope}`;
}

async function requestToken(creds: EbayCredentials, scope: string, deps: EbayHttpDeps): Promise<CachedToken> {
  const basic = Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString("base64");
  const res = await ebayHttp<{ access_token?: string; expires_in?: number; token_type?: string }>(
    {
      url: `${ebayApiBase(creds.environment)}/identity/v1/oauth2/token`,
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${basic}`, Accept: "application/json" },
      body: new URLSearchParams({ grant_type: "client_credentials", scope }).toString(),
      environment: creds.environment,
      service: "eBay OAuth",
      timeoutMs: 15_000,
      retries: 2,
    },
    deps,
  );
  if (!res.access_token) {
    throw new ProviderError("AUTH_FAILED", "eBay OAuth didn't return an access token. Check the App ID (Client ID) and Cert ID (Client Secret).", "ebay");
  }
  const lifetimeSec = Number.isFinite(res.expires_in) && (res.expires_in ?? 0) > 0 ? res.expires_in! : 7200;
  return { token: res.access_token, expiresAt: Date.now() + lifetimeSec * 1000 };
}

/** Application access token for `scope`, from cache when still valid. */
export async function getEbayAppToken(creds: EbayCredentials, scope: string = EBAY_SCOPES.public, deps: EbayHttpDeps = {}): Promise<string> {
  if (!creds.clientId?.trim() || !creds.clientSecret?.trim()) {
    throw new ProviderError("NOT_CONFIGURED", "eBay API credentials are not configured (EBAY_CLIENT_ID / EBAY_CLIENT_SECRET).", "ebay");
  }
  const key = cacheKey(creds, scope);
  const cached = tokens.get(key);
  if (cached && cached.expiresAt - TOKEN_REFRESH_MARGIN_MS > Date.now()) return cached.token;

  let flight = inFlight.get(key);
  if (!flight) {
    flight = requestToken(creds, scope, deps)
      .then((t) => {
        tokens.set(key, t);
        recordToken(creds.environment, t.expiresAt, true);
        return t;
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, flight);
  }
  return (await flight).token;
}

/** Drop a cached token (e.g. after a 401) so the next call re-authenticates. */
export function invalidateEbayToken(creds: EbayCredentials, scope: string = EBAY_SCOPES.public) {
  tokens.delete(cacheKey(creds, scope));
  recordToken(creds.environment, null, false);
}

/** Test helper: forget every cached token. */
export function resetEbayTokenCache() {
  tokens.clear();
  inFlight.clear();
}
