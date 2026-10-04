import { httpJson } from "../http";
import { ProviderError } from "../types";

/**
 * eBay OAuth — client credentials grant (Application access token).
 * Docs: https://developer.ebay.com/api-docs/static/oauth-client-credentials-grant.html
 *
 *   POST https://api.ebay.com/identity/v1/oauth2/token
 *   Authorization: Basic base64(client_id:client_secret)
 *   grant_type=client_credentials&scope=https://api.ebay.com/oauth/api_scope
 *
 * Tokens last ~2 hours; we cache per credential + scope and refresh 5 minutes early.
 */

export interface EbayCredentials {
  clientId: string;
  clientSecret: string;
  environment: "production" | "sandbox";
}

export const EBAY_SCOPES = {
  public: "https://api.ebay.com/oauth/api_scope",
  insights: "https://api.ebay.com/oauth/api_scope/buy.marketplace.insights",
} as const;

export function ebayApiBase(env: EbayCredentials["environment"]): string {
  return env === "sandbox" ? "https://api.sandbox.ebay.com" : "https://api.ebay.com";
}

const tokens = new Map<string, { token: string; expiresAt: number }>();

export async function getEbayAppToken(creds: EbayCredentials, scope: string = EBAY_SCOPES.public): Promise<string> {
  if (!creds.clientId || !creds.clientSecret) {
    throw new ProviderError("NOT_CONFIGURED", "eBay API credentials are not configured.", "ebay");
  }
  const key = `${creds.environment}:${creds.clientId}:${scope}`;
  const cached = tokens.get(key);
  if (cached && cached.expiresAt > Date.now() + 5 * 60_000) return cached.token;

  const basic = Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString("base64");
  const body = new URLSearchParams({ grant_type: "client_credentials", scope }).toString();
  const res = await httpJson<{ access_token: string; expires_in: number }>(`${ebayApiBase(creds.environment)}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${basic}` },
    body,
    provider: "ebay",
    service: "eBay",
  });
  if (!res.access_token) throw new ProviderError("AUTH_FAILED", "eBay did not return an access token. Check your App ID (Client ID) and Cert ID (Client Secret).", "ebay");
  tokens.set(key, { token: res.access_token, expiresAt: Date.now() + (res.expires_in ?? 7200) * 1000 });
  return res.access_token;
}

/** Drop a cached token (e.g. after a 401) so the next call re-authenticates. */
export function invalidateEbayToken(creds: EbayCredentials, scope: string = EBAY_SCOPES.public) {
  tokens.delete(`${creds.environment}:${creds.clientId}:${scope}`);
}
