import "server-only";
import { redactSecrets } from "./config";
import type { ExternalErrorCode, ExternalProviderId } from "./types";

/**
 * One HTTP path for every external connector:
 *   - finite per-attempt timeout (AbortController), default 8 s
 *   - at most 2 retries, only for network errors / timeouts / 5xx, with jittered backoff
 *   - 429: waits once if the provider's Retry-After is short, otherwise RATE LIMITED, and further
 *     calls fail fast until the window passes (no quota burning, no infinite retries)
 *   - optional minimum spacing between calls (GDELT asks for ≥ 5 s)
 *   - error messages are redacted: no key, token or Authorization header can appear in them
 */

export class ExternalError extends Error {
  constructor(
    public code: ExternalErrorCode,
    message: string,
    public provider: ExternalProviderId,
    public status: number | null = null,
    public retryAfterSeconds: number | null = null,
  ) {
    super(redactSecrets(message));
    this.name = "ExternalError";
  }
}

export interface RuntimeState {
  lastCallAt: number | null;
  lastSuccessAt: number | null;
  lastErrorAt: number | null;
  lastErrorCode: ExternalErrorCode | null;
  rateLimitedUntil: number | null;
  calls: number;
}

const runtime = new Map<ExternalProviderId, RuntimeState>();

export function runtimeState(provider: ExternalProviderId): RuntimeState {
  let s = runtime.get(provider);
  if (!s) {
    s = { lastCallAt: null, lastSuccessAt: null, lastErrorAt: null, lastErrorCode: null, rateLimitedUntil: null, calls: 0 };
    runtime.set(provider, s);
  }
  return s;
}

/** Tests only. */
export function resetRuntime() {
  runtime.clear();
}

export interface ExternalHttpDeps {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
}

export interface ExternalRequest {
  provider: ExternalProviderId;
  /** Friendly name for messages ("YouTube"). */
  service: string;
  url: string;
  headers?: Record<string, string>;
  /** Per-attempt timeout (ms). */
  timeoutMs?: number;
  /** Extra attempts after the first (0–2). */
  retries?: number;
  /** Longest Retry-After we'll wait inside one request (ms). */
  maxRetryAfterMs?: number;
  /** Minimum gap between two calls to this provider (ms). */
  minIntervalMs?: number;
  /** "json" parses JSON (a non-JSON body is BAD_RESPONSE unless `allowText`). */
  responseType?: "json" | "text";
  /** Fail-fast window after the provider says "too many requests" (s, default 60). */
  rateLimitWindowS?: number;
  /** Maps a provider-specific error body to a code (e.g. YouTube 403 quotaExceeded → RATE_LIMITED). */
  classify?: (status: number, body: unknown, text: string) => ExternalErrorCode | null;
}

export interface ExternalResponse<T> {
  status: number;
  data: T;
  text: string;
  headers: Headers;
}

const RETRYABLE = new Set([500, 502, 503, 504]);
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function retryAfterSeconds(h: string | null, now: number): number | null {
  if (!h) return null;
  const n = Number(h);
  if (Number.isFinite(n) && n >= 0) return n;
  const d = Date.parse(h);
  return Number.isFinite(d) ? Math.max(0, Math.ceil((d - now) / 1000)) : null;
}

function codeForStatus(status: number): ExternalErrorCode {
  if (status === 400) return "INVALID_INPUT";
  if (status === 401) return "AUTH_FAILED";
  if (status === 403) return "ACCESS_DENIED";
  if (status === 404) return "NOT_FOUND";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 500) return "UNAVAILABLE";
  return "BAD_RESPONSE";
}

const MESSAGES: Record<ExternalErrorCode, (s: string) => string> = {
  NOT_CONFIGURED: (s) => `${s} isn't configured on this server.`,
  AUTH_FAILED: (s) => `${s} rejected the server's credentials — check the key in the server environment.`,
  ACCESS_DENIED: (s) => `${s} refused access for this key or account.`,
  RATE_LIMITED: (s) => `${s} is rate-limiting requests — try again later.`,
  UNAVAILABLE: (s) => `${s} is unavailable right now.`,
  TIMEOUT: (s) => `${s} didn't respond in time.`,
  BAD_RESPONSE: (s) => `${s} returned a response Arbitra couldn't read.`,
  NOT_FOUND: (s) => `${s} has no record for that.`,
  INVALID_INPUT: (s) => `${s} rejected the request.`,
  NOT_IMPLEMENTED: (s) => `${s} live access isn't implemented.`,
};

export function externalMessage(code: ExternalErrorCode, service: string): string {
  return MESSAGES[code](service);
}

export async function externalRequest<T = unknown>(req: ExternalRequest, deps: ExternalHttpDeps = {}): Promise<ExternalResponse<T>> {
  const f = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? Date.now;
  const random = deps.random ?? Math.random;
  const state = runtimeState(req.provider);
  const retries = Math.max(0, Math.min(2, req.retries ?? 1));
  const timeoutMs = Math.max(500, Math.min(20_000, req.timeoutMs ?? 8_000));
  const maxRetryAfterMs = Math.min(5_000, req.maxRetryAfterMs ?? 3_000);

  const fail = (code: ExternalErrorCode, status: number | null = null, retryAfter: number | null = null, detail?: string): never => {
    state.lastErrorAt = now();
    state.lastErrorCode = code;
    throw new ExternalError(code, `${externalMessage(code, req.service)}${detail ? ` (${detail})` : ""}`, req.provider, status, retryAfter);
  };

  if (state.rateLimitedUntil && now() < state.rateLimitedUntil) {
    fail("RATE_LIMITED", 429, Math.ceil((state.rateLimitedUntil - now()) / 1000), "waiting for the provider's rate-limit window");
  }
  if (req.minIntervalMs && state.lastCallAt) {
    const wait = state.lastCallAt + req.minIntervalMs - now();
    if (wait > 0) {
      if (wait > 6_000) fail("RATE_LIMITED", null, Math.ceil(wait / 1000), "spacing requests as the provider asks");
      await sleep(wait);
    }
  }

  let lastErr: { code: ExternalErrorCode; status: number | null; retryAfter: number | null } = { code: "UNAVAILABLE", status: null, retryAfter: null };
  let waitedForRetryAfter = false;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(Math.min(2_000, 250 * 2 ** (attempt - 1)) + Math.floor(random() * 150));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    state.lastCallAt = now();
    state.calls++;
    let res: Response;
    try {
      res = await f(req.url, { method: "GET", headers: { Accept: "application/json", ...(req.headers ?? {}) }, signal: controller.signal, cache: "no-store" });
    } catch (err) {
      clearTimeout(timer);
      const aborted = err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
      lastErr = { code: aborted ? "TIMEOUT" : "UNAVAILABLE", status: null, retryAfter: null };
      continue;
    }
    let text = "";
    try {
      text = await res.text();
    } catch {
      clearTimeout(timer);
      lastErr = { code: "UNAVAILABLE", status: res.status, retryAfter: null };
      continue;
    }
    clearTimeout(timer);
    let data: unknown = null;
    let parsed = false;
    if (text) {
      try {
        data = JSON.parse(text);
        parsed = true;
      } catch {
        data = null;
      }
    }
    const custom = req.classify?.(res.status, data, text) ?? null;
    if (res.ok && !custom) {
      if ((req.responseType ?? "json") === "json" && !parsed) fail("BAD_RESPONSE", res.status);
      state.lastSuccessAt = now();
      state.rateLimitedUntil = null;
      return { status: res.status, data: data as T, text, headers: res.headers };
    }
    const code = custom ?? codeForStatus(res.status);
    if (code === "RATE_LIMITED") {
      const ra = retryAfterSeconds(res.headers.get("retry-after"), now());
      if (!waitedForRetryAfter && ra !== null && ra * 1000 <= maxRetryAfterMs && attempt < retries) {
        waitedForRetryAfter = true;
        await sleep(ra * 1000);
        lastErr = { code, status: res.status, retryAfter: ra };
        continue;
      }
      const windowS = Math.max(ra ?? 0, req.rateLimitWindowS ?? 60);
      state.rateLimitedUntil = now() + windowS * 1000;
      fail("RATE_LIMITED", res.status, windowS);
    }
    if (RETRYABLE.has(res.status) && code === "UNAVAILABLE") {
      lastErr = { code, status: res.status, retryAfter: null };
      continue;
    }
    fail(code, res.status);
  }
  return fail(lastErr.code, lastErr.status, lastErr.retryAfter);
}
