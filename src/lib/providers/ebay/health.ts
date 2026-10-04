import type { ProviderErrorCode } from "../types";

/**
 * In-memory health of the eBay integration (per server instance), for Settings and
 * /api/providers/health. Holds no secrets: never the token, client id or secret.
 */

export type EbayHealthStatus = "unconfigured" | "unknown" | "ok" | "degraded" | "rate_limited" | "auth_error" | "access_denied" | "down";

export interface EbayHealth {
  status: EbayHealthStatus;
  environment: string | null;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: { code: ProviderErrorCode; message: string } | null;
  rateLimitedUntil: string | null;
  consecutiveFailures: number;
  callsToday: number;
  callsDay: string;
  token: { cached: boolean; expiresAt: string | null; lastIssuedAt: string | null; requestsToday: number };
}

const fresh = (): EbayHealth => ({
  status: "unknown",
  environment: null,
  lastSuccessAt: null,
  lastErrorAt: null,
  lastError: null,
  rateLimitedUntil: null,
  consecutiveFailures: 0,
  callsToday: 0,
  callsDay: today(),
  token: { cached: false, expiresAt: null, lastIssuedAt: null, requestsToday: 0 },
});

function today() {
  return new Date().toISOString().slice(0, 10);
}

const g = globalThis as unknown as { __arbitraEbayHealth?: Map<string, EbayHealth> };
g.__arbitraEbayHealth ??= new Map();
const store = g.__arbitraEbayHealth;

function rollDay(h: EbayHealth) {
  const d = today();
  if (h.callsDay !== d) {
    h.callsDay = d;
    h.callsToday = 0;
    h.token.requestsToday = 0;
  }
}

/** Health record for one eBay environment (keyed by environment, never by credential). */
export function ebayHealth(environment: string): EbayHealth {
  let h = store.get(environment);
  if (!h) {
    h = { ...fresh(), environment };
    store.set(environment, h);
  }
  rollDay(h);
  return h;
}

export function recordCall(environment: string) {
  ebayHealth(environment).callsToday++;
}

export function recordSuccess(environment: string) {
  const h = ebayHealth(environment);
  h.lastSuccessAt = new Date().toISOString();
  h.consecutiveFailures = 0;
  if (!h.rateLimitedUntil || Date.parse(h.rateLimitedUntil) <= Date.now()) {
    h.rateLimitedUntil = null;
    h.status = "ok";
  }
}

export function recordFailure(environment: string, code: ProviderErrorCode, message: string, retryAfterSeconds?: number) {
  const h = ebayHealth(environment);
  h.lastErrorAt = new Date().toISOString();
  h.lastError = { code, message: message.slice(0, 300) };
  h.consecutiveFailures++;
  if (code === "RATE_LIMITED") {
    h.status = "rate_limited";
    h.rateLimitedUntil = new Date(Date.now() + Math.max(1, retryAfterSeconds ?? 60) * 1000).toISOString();
  } else if (code === "AUTH_FAILED" || code === "NOT_CONFIGURED") h.status = code === "NOT_CONFIGURED" ? "unconfigured" : "auth_error";
  else if (code === "ACCESS_DENIED") h.status = "access_denied";
  else if (code === "UNAVAILABLE") h.status = h.consecutiveFailures >= 3 ? "down" : "degraded";
  else h.status = h.lastSuccessAt ? "degraded" : h.status;
}

/** Seconds left on a known rate-limit window, or 0. */
export function rateLimitRemaining(environment: string): number {
  const until = ebayHealth(environment).rateLimitedUntil;
  if (!until) return 0;
  return Math.max(0, Math.ceil((Date.parse(until) - Date.now()) / 1000));
}

export function recordToken(environment: string, expiresAt: number | null, issued: boolean) {
  const h = ebayHealth(environment);
  h.token.cached = expiresAt !== null;
  h.token.expiresAt = expiresAt ? new Date(expiresAt).toISOString() : null;
  if (issued) {
    h.token.lastIssuedAt = new Date().toISOString();
    h.token.requestsToday++;
  }
}

/** Test helper. */
export function resetEbayHealth() {
  store.clear();
}
