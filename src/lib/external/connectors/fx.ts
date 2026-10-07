import "server-only";
import { z } from "zod";
import { safeSourceUrl } from "../contract";
import { checkFromError, clampConfidence, toNumber, toText, type ExternalConnector } from "../connector";
import { ExternalError, externalRequest, type ExternalRequest } from "../http";
import { EXTERNAL_PROVIDERS, SIGNAL_CLASS_LIMITS, type ExternalObservation } from "../types";

/**
 * Frankfurter (free, keyless) — published reference FX rates for supplier-cost normalisation
 * and profit maths. Every rate carries its RATE DATE: a rate from Friday stays Friday's rate on
 * Monday morning, and a rate older than 3 days is flagged stale — never presented as current.
 * Reference rates are mid-market figures; banks, cards and suppliers charge their own rates.
 */

const API = "https://api.frankfurter.dev/v1";
const META = EXTERNAL_PROVIDERS.fx;

/** Currencies Frankfurter publishes (ECB set). */
export { FX_CURRENCIES } from "../types";
import { FX_CURRENCIES } from "../types";

export const fxInput = z.object({
  base: z.enum(FX_CURRENCIES),
  quote: z.enum(FX_CURRENCIES),
});
export type FxInput = z.infer<typeof fxInput>;

export interface FxRate {
  base: string;
  quote: string;
  rate: number;
  /** The publication date of the reference rate (YYYY-MM-DD). */
  rateDate: string;
  fetchedAt: string;
  ageDays: number;
  stale: boolean;
  source: string;
}

/** Pure: Frankfurter latest response → rate. */
export function parseFrankfurter(input: FxInput, body: unknown): { rate: number; rateDate: string } {
  const b = body as { base?: unknown; date?: unknown; rates?: Record<string, unknown> } | null;
  const rate = toNumber(b?.rates?.[input.quote]);
  const date = toText(b?.date, 10);
  const base = toText(b?.base, 3);
  if (rate === null || rate <= 0 || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || (base && base !== input.base)) throw new Error("bad FX response");
  return { rate, rateDate: date };
}

export function fxAgeDays(rateDate: string, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - Date.parse(`${rateDate}T00:00:00Z`)) / 86_400_000));
}

/** Pure: a rate → its observation (rate date kept as the observation time). */
export function fxObservation(input: FxInput, rate: number, rateDate: string, now: Date): ExternalObservation {
  const age = fxAgeDays(rateDate, now);
  const stale = age > META.staleDays;
  return {
    provider: "fx",
    sourceType: META.sourceType,
    signalClass: "fx_reference",
    sourceUrl: safeSourceUrl(`${API}/latest?base=${input.base}&symbols=${input.quote}`),
    sourceId: `${input.base}${input.quote}`,
    capturedAt: now.toISOString(),
    observedAt: `${rateDate}T00:00:00Z`,
    query: `${input.base}→${input.quote}`,
    region: null,
    metric: "fx_rate",
    metricLabel: `${input.base} → ${input.quote} reference rate`,
    rawValue: rate,
    unit: `${input.quote} per ${input.base}`,
    interpretation: `1 ${input.base} = ${rate} ${input.quote} — reference rate dated ${rateDate}${stale ? ` (${age} days old — stale, not current)` : age ? ` (${age} day${age === 1 ? "" : "s"} old; reference rates aren't published at weekends or on holidays)` : ""}. ${SIGNAL_CLASS_LIMITS.fx_reference}`,
    provenance: META.provenance,
    provenanceLabel: META.provenanceLabel,
    confidence: clampConfidence(stale ? 0.5 : 0.9),
    missingFields: [],
    origin: "observed",
    details: { base: input.base, quote: input.quote, rateDate, ageDays: age, stale, kind: "mid-market reference rate" },
  };
}

/** Converts with a known rate (2 dp, banker-safe rounding). */
export function convert(amount: number, rate: number): number {
  return Math.round(amount * rate * 100) / 100;
}

const req = (url: string): ExternalRequest => ({ provider: "fx", service: "Frankfurter FX", url, timeoutMs: 6_000, retries: 2, rateLimitWindowS: 120 });

export async function fetchFrankfurter(input: FxInput, deps: Parameters<typeof externalRequest>[1]): Promise<{ rate: number; rateDate: string }> {
  const res = await externalRequest(req(`${API}/latest?base=${input.base}&symbols=${input.quote}`), deps);
  try {
    return parseFrankfurter(input, res.data);
  } catch {
    throw new ExternalError("BAD_RESPONSE", "Frankfurter returned a response Arbitra couldn't read.", "fx");
  }
}

export const fxConnector: ExternalConnector<FxInput> = {
  id: "fx",
  service: "Frankfurter FX",
  input: fxInput as unknown as z.ZodType<FxInput>,
  cacheParams: (i) => ({ base: i.base, quote: i.quote }),
  async check(ctx) {
    try {
      await fetchFrankfurter({ base: "EUR", quote: "GBP" }, ctx.deps);
      return { status: "CONNECTED", detail: "Frankfurter answered (no key needed).", code: null };
    } catch (err) {
      return checkFromError(err, "Frankfurter FX");
    }
  },
  async fetch(input, ctx) {
    if (input.base === input.quote) return { observations: [fxObservation(input, 1, ctx.now.toISOString().slice(0, 10), ctx.now)], warnings: [] };
    const { rate, rateDate } = await fetchFrankfurter(input, ctx.deps);
    const obs = fxObservation(input, rate, rateDate, ctx.now);
    return { observations: [obs], warnings: obs.details.stale ? [`The latest published ${input.base}→${input.quote} rate is dated ${rateDate} — stale.`] : [] };
  },
};
