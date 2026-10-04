import { ProviderError, type ProviderErrorCode } from "../types";
import { rateLimitRemaining, recordCall, recordFailure, recordSuccess } from "./health";

/**
 * HTTP for eBay APIs: timeouts, bounded retries with backoff, Retry-After handling,
 * a fail-fast window after eBay says "too many requests", and eBay error mapping.
 *
 *   network error / timeout / 500 / 502 / 503 / 504 → retried (exponential backoff + jitter)
 *   429 → retried when eBay's Retry-After is short; otherwise RATE_LIMITED and further calls
 *         fail fast until the window passes (so we don't burn the daily call allowance)
 *   400 / 401 / 403 / 404 / 409 → not retried here (401 is handled by the caller: refresh token once)
 */

export class EbayApiError extends ProviderError {
  constructor(
    code: ProviderErrorCode,
    message: string,
    public status: number | null,
    public errorId: number | null,
    retryAfterSeconds?: number,
  ) {
    super(code, message, "ebay", retryAfterSeconds);
    this.name = "EbayApiError";
  }
}

export interface EbayHttpRequest {
  url: string;
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  /** Per-attempt timeout. */
  timeoutMs?: number;
  /** Extra attempts after the first (default 2). */
  retries?: number;
  /** Longest Retry-After we are willing to wait inside one request (default 10s). */
  maxRetryAfterMs?: number;
  environment: string;
  service?: string;
}

export interface EbayHttpDeps {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const RETRYABLE_STATUS = new Set([500, 502, 503, 504]);

export interface EbayErrorBody {
  errors?: Array<{ errorId?: number; message?: string; longMessage?: string; domain?: string; category?: string }>;
  error?: string;
  error_description?: string;
}

export function ebayErrorDetail(data: unknown): { message: string | null; errorId: number | null; oauthError: string | null } {
  if (!data || typeof data !== "object") return { message: null, errorId: null, oauthError: null };
  const d = data as EbayErrorBody;
  if (Array.isArray(d.errors) && d.errors.length) {
    const e = d.errors[0];
    return { message: (e.longMessage ?? e.message ?? null)?.slice(0, 240) ?? null, errorId: typeof e.errorId === "number" ? e.errorId : null, oauthError: null };
  }
  if (typeof d.error === "string") return { message: d.error_description?.slice(0, 240) ?? d.error, errorId: null, oauthError: d.error };
  return { message: null, errorId: null, oauthError: null };
}

function parseRetryAfter(header: string | null): number | null {
  if (!header) return null;
  const secs = Number(header);
  if (Number.isFinite(secs) && secs >= 0) return secs;
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, Math.ceil((date - Date.now()) / 1000)) : null;
}

function errorFor(status: number, data: unknown, service: string, retryAfter?: number): EbayApiError {
  const { message, errorId, oauthError } = ebayErrorDetail(data);
  const detail = message ? `: ${message}` : "";
  const id = errorId ? ` [eBay error ${errorId}]` : "";
  switch (status) {
    case 400:
    case 409:
      if (oauthError === "invalid_scope" || oauthError === "unauthorized_client") {
        return new EbayApiError("ACCESS_DENIED", `${service} hasn't granted this application the requested access${detail}${id}.`, status, errorId);
      }
      if (oauthError === "invalid_client" || oauthError === "invalid_grant") {
        return new EbayApiError("AUTH_FAILED", `${service} rejected the App ID / Cert ID${detail}. Check EBAY_CLIENT_ID and EBAY_CLIENT_SECRET, and that they belong to the configured EBAY_ENVIRONMENT (sandbox and production keys differ).`, status, errorId);
      }
      return new EbayApiError("BAD_RESPONSE", `${service} rejected the request${detail}${id}.`, status, errorId);
    case 401:
      return new EbayApiError(
        "AUTH_FAILED",
        oauthError
          ? `${service} rejected the App ID / Cert ID${detail}. Check EBAY_CLIENT_ID and EBAY_CLIENT_SECRET for this environment.`
          : `${service} rejected the access token${detail}${id}.`,
        status,
        errorId,
      );
    case 403:
      return new EbayApiError("ACCESS_DENIED", `Your ${service} application doesn't have access to this API${detail}${id}.`, status, errorId);
    case 404:
      return new EbayApiError("NOT_FOUND", `${service} couldn't find that item${detail}${id}.`, status, errorId);
    case 429:
      return new EbayApiError(
        "RATE_LIMITED",
        `${service} call limit reached${retryAfter ? ` — try again in about ${retryAfter}s` : " — try again later"}${id}.`,
        status,
        errorId,
        retryAfter,
      );
    default:
      return new EbayApiError("UNAVAILABLE", `${service} returned an error (HTTP ${status})${detail}${id}.`, status, errorId);
  }
}

export async function ebayHttp<T>(req: EbayHttpRequest, deps: EbayHttpDeps = {}): Promise<T> {
  const doFetch = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? defaultSleep;
  const random = deps.random ?? Math.random;
  const service = req.service ?? "eBay";
  const retries = req.retries ?? 2;
  const maxRetryAfterMs = req.maxRetryAfterMs ?? 10_000;

  for (let attempt = 0; ; attempt++) {
    const wait = rateLimitRemaining(req.environment);
    if (wait > 0) {
      throw new EbayApiError("RATE_LIMITED", `${service} call limit reached — waiting about ${wait}s before calling again.`, 429, null, wait);
    }
    recordCall(req.environment);
    const backoff = () => Math.round(300 * 3 ** attempt * (0.75 + random() * 0.5));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), req.timeoutMs ?? 15_000);
    let res: Response;
    try {
      res = await doFetch(req.url, { method: req.method ?? "GET", headers: req.headers, body: req.body, signal: controller.signal, cache: "no-store" });
    } catch (err) {
      clearTimeout(timer);
      const aborted = err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
      if (attempt < retries) {
        await sleep(backoff());
        continue;
      }
      const e = new EbayApiError(
        "UNAVAILABLE",
        aborted ? `${service} didn't respond in time (after ${attempt + 1} attempts).` : `Couldn't reach ${service} (after ${attempt + 1} attempts). Check the internet connection or eBay's status page.`,
        null,
        null,
      );
      recordFailure(req.environment, e.code, e.message);
      throw e;
    }
    clearTimeout(timer);

    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (res.ok) {
      if (data === null && text) {
        const e = new EbayApiError("BAD_RESPONSE", `${service} returned a response that isn't valid JSON.`, res.status, null);
        recordFailure(req.environment, e.code, e.message);
        throw e;
      }
      recordSuccess(req.environment);
      return (data ?? {}) as T;
    }

    if (res.status === 429) {
      const ra = parseRetryAfter(res.headers.get("retry-after"));
      const waitMs = (ra ?? 2 * (attempt + 1)) * 1000;
      if (attempt < retries && waitMs <= maxRetryAfterMs) {
        await sleep(waitMs);
        continue;
      }
      const e = errorFor(429, data, service, ra ?? 60);
      recordFailure(req.environment, e.code, e.message, ra ?? 60);
      throw e;
    }
    if (RETRYABLE_STATUS.has(res.status) && attempt < retries) {
      await sleep(backoff());
      continue;
    }
    const e = errorFor(res.status, data, service);
    // 404s are normal ("listing ended") and say nothing about the integration's health.
    if (e.code !== "NOT_FOUND") recordFailure(req.environment, e.code, e.message);
    throw e;
  }
}
