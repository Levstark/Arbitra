import "server-only";
import type { z } from "zod";
import { cacheGet, cacheKey, cacheSet } from "./cache";
import { isConfigured } from "./config";
import { validateObservation } from "./contract";
import { ExternalError, type ExternalHttpDeps } from "./http";
import { EXTERNAL_PROVIDERS, type ConnectorResult, type ConnectorStatus, type ExternalErrorCode, type ExternalObservation, type ExternalProviderId } from "./types";

/**
 * The common connector interface. Every external source implements it the same way:
 *   check()   — a cheap connection check (status only, never a credential)
 *   fetch()   — request → validate → normalise → provenance → ExternalObservation[]
 * `runConnector` adds what every connector shares: input validation, the NOT CONFIGURED gate,
 * the response cache, and contract validation of every observation (invalid ones are dropped
 * with a warning, never stored).
 */

export interface ConnectorContext {
  now: Date;
  deps?: ExternalHttpDeps;
  /** Skip the in-process cache (e.g. "Check connection"). */
  noCache?: boolean;
}

export interface CheckResult {
  status: ConnectorStatus;
  detail: string;
  code: ExternalErrorCode | null;
}

export interface ExternalConnector<I extends Record<string, unknown>> {
  id: ExternalProviderId;
  service: string;
  input: z.ZodType<I>;
  /** Cache key parameters for an input (no credentials). */
  cacheParams(input: I): Record<string, string | number | null>;
  check(ctx: ConnectorContext): Promise<CheckResult>;
  fetch(input: I, ctx: ConnectorContext): Promise<{ observations: ExternalObservation[]; warnings: string[] }>;
}

export async function runConnector<I extends Record<string, unknown>>(connector: ExternalConnector<I>, raw: unknown, ctx: ConnectorContext): Promise<ConnectorResult> {
  const meta = EXTERNAL_PROVIDERS[connector.id];
  const parsed = connector.input.safeParse(raw);
  if (!parsed.success) throw new ExternalError("INVALID_INPUT", `${connector.service}: ${parsed.error.issues.map((i) => i.message).join("; ")}`, connector.id);
  if (!isConfigured(connector.id)) throw new ExternalError("NOT_CONFIGURED", `${connector.service} isn't configured on this server (${meta.envKeys.join(", ")}).`, connector.id);
  const input = parsed.data;
  const key = cacheKey(connector.id, connector.cacheParams(input));
  if (!ctx.noCache) {
    const hit = cacheGet(key, ctx.now.getTime());
    if (hit) return { provider: connector.id, observations: hit, warnings: [], cached: true };
  }
  const out = await connector.fetch(input, ctx);
  const observations: ExternalObservation[] = [];
  const warnings = [...out.warnings];
  for (const o of out.observations) {
    const v = validateObservation(o);
    if (v.ok) observations.push(v.value);
    else warnings.push(`Dropped an invalid ${connector.service} observation (${v.problems.slice(0, 2).join("; ")}).`);
  }
  cacheSet(key, observations, meta.cacheTtlMs, ctx.now.getTime());
  return { provider: connector.id, observations, warnings, cached: false };
}

/** A check result from an error, without leaking anything but the code. */
export function checkFromError(err: unknown, service: string): CheckResult {
  if (err instanceof ExternalError) {
    const status: ConnectorStatus = err.code === "NOT_CONFIGURED" ? "NOT_CONFIGURED" : err.code === "RATE_LIMITED" ? "RATE_LIMITED" : "ERROR";
    return { status, detail: err.message, code: err.code };
  }
  return { status: "ERROR", detail: `${service} check failed.`, code: "UNAVAILABLE" };
}

/** Shared helpers for normalisers. */
export const clampConfidence = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 100) / 100;
export const toNumber = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
};
export const toText = (v: unknown, max = 300): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
