import "server-only";
import { createHash } from "node:crypto";
import type { ExternalObservation, ExternalProviderId } from "./types";

/**
 * In-process response cache for external connectors. Keys are SHA-256 hashes of the provider +
 * normalised request parameters — never the credential and never the raw query text — so a
 * cache entry can't reveal what another user searched for. Values are already-normalised
 * observations of PUBLIC data (public videos, the public company register, public news, published
 * reference rates, open product data), so sharing an identical answer between users is safe.
 * Bounded (LRU, 500 entries) with a per-provider TTL.
 */

interface Entry {
  at: number;
  ttl: number;
  value: ExternalObservation[];
}

const MAX = 500;
const store = new Map<string, Entry>();

export function cacheKey(provider: ExternalProviderId, params: Record<string, string | number | null | undefined>): string {
  const norm = Object.keys(params)
    .sort()
    .map((k) => `${k}=${String(params[k] ?? "").trim().toLowerCase()}`)
    .join("&");
  return `${provider}:${createHash("sha256").update(`${provider}|${norm}`).digest("hex")}`;
}

export function cacheGet(key: string, now = Date.now()): ExternalObservation[] | null {
  const e = store.get(key);
  if (!e) return null;
  if (now - e.at > e.ttl) {
    store.delete(key);
    return null;
  }
  store.delete(key);
  store.set(key, e); // LRU touch
  return e.value;
}

export function cacheSet(key: string, value: ExternalObservation[], ttl: number, now = Date.now()) {
  if (ttl <= 0) return;
  store.set(key, { at: now, ttl, value });
  while (store.size > MAX) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

/** Tests only. */
export function cacheClear() {
  store.clear();
}

export function cacheSize() {
  return store.size;
}
