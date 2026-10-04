import { ProviderError } from "./types";

/**
 * Small fetch wrapper for provider adapters: timeouts, JSON parsing and mapping
 * HTTP failures to ProviderError codes with messages a user can act on.
 */

export interface HttpOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  provider: string;
  /** Friendly name used in error messages, e.g. "eBay". */
  service: string;
}

export async function httpJson<T>(url: string, opts: HttpOptions): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15_000);
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? "GET",
      headers: opts.headers,
      body: opts.body,
      signal: controller.signal,
      cache: "no-store",
    });
  } catch (err) {
    const aborted = err instanceof Error && err.name === "AbortError";
    throw new ProviderError(
      "UNAVAILABLE",
      aborted ? `${opts.service} didn't respond in time. Try again in a moment.` : `Couldn't reach ${opts.service}. Check your internet connection or the service status.`,
      opts.provider,
    );
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const detail = extractErrorMessage(data);
    const retryAfter = Number(res.headers.get("retry-after")) || undefined;
    switch (res.status) {
      case 400:
        throw new ProviderError("BAD_RESPONSE", `${opts.service} rejected the request${detail ? `: ${detail}` : ""}.`, opts.provider);
      case 401:
        throw new ProviderError("AUTH_FAILED", `${opts.service} credentials were rejected or the access token expired${detail ? ` (${detail})` : ""}. Check the API keys in Settings → Data sources.`, opts.provider);
      case 403:
        throw new ProviderError("ACCESS_DENIED", `Your ${opts.service} account doesn't have access to this API${detail ? ` (${detail})` : ""}.`, opts.provider);
      case 404:
        throw new ProviderError("NOT_FOUND", `${opts.service} couldn't find that item${detail ? ` (${detail})` : ""}.`, opts.provider);
      case 429:
        throw new ProviderError("RATE_LIMITED", `${opts.service} rate limit reached. Wait a little and try again${retryAfter ? ` (about ${retryAfter}s)` : ""}.`, opts.provider, retryAfter);
      default:
        throw new ProviderError("UNAVAILABLE", `${opts.service} returned an error (HTTP ${res.status})${detail ? `: ${detail}` : ""}.`, opts.provider);
    }
  }
  if (data === null) throw new ProviderError("BAD_RESPONSE", `${opts.service} returned an unreadable response.`, opts.provider);
  return data as T;
}

function extractErrorMessage(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (Array.isArray(d.errors) && d.errors.length) {
    const e = d.errors[0] as Record<string, unknown>;
    return String(e.longMessage ?? e.message ?? e.code ?? "").slice(0, 200) || null;
  }
  if (typeof d.error_description === "string") return d.error_description.slice(0, 200);
  if (typeof d.message === "string") return d.message.slice(0, 200);
  if (typeof d.error === "string") return d.error.slice(0, 200);
  return null;
}

/** Tiny in-memory TTL cache to stay well inside provider rate limits. */
export class TtlCache<V> {
  private store = new Map<string, { value: V; expires: number }>();
  constructor(
    private ttlMs: number,
    private maxEntries = 500,
  ) {}
  get(key: string): V | undefined {
    const hit = this.store.get(key);
    if (!hit) return undefined;
    if (hit.expires < Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    return hit.value;
  }
  clear() {
    this.store.clear();
  }
  set(key: string, value: V, ttlMs = this.ttlMs) {
    if (this.store.size >= this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
    this.store.set(key, { value, expires: Date.now() + ttlMs });
  }
}
