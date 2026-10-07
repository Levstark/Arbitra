import { z } from "zod";
import { EXTERNAL_PROVIDERS, EXTERNAL_PROVIDER_IDS, type ExternalObservation, type ExternalProviderId, type ExternalSignalClass } from "./types";

/**
 * The External Evidence Contract (pure, client-safe). Every connector's output is validated
 * here before it can be stored or reach the analyst / agents:
 *   - required provenance fields (provider, source type, captured_at, query, metric, provenance…)
 *   - safe source URLs (credentials and tracking parts are stripped; non-http(s) rejected)
 *   - unavailable values stay null (never 0), numbers must be finite
 *   - a metric may never be named as something it is not (no "sales" metric from YouTube, no
 *     "demand" from news, no "reliability" from a company register)
 */

const SIGNAL_CLASSES = ["social_interest", "news_attention", "company_registration", "fx_reference", "product_reference", "third_party_reviews"] as const;

/** Metric names that would silently convert one kind of fact into another. */
const FORBIDDEN_METRIC = /(^|_)(sales|sold|units_sold|revenue|demand|orders|conversions?|reliab[a-z]*|trust[a-z]*|guarantee[a-z]*)(_|$)/i;

/** Query-string parameters that must never be stored or shown (credentials, sessions, tracking). */
const SECRET_PARAMS = /^(key|api_?key|apikey|token|access_?token|auth|authorization|signature|sig|secret|client_?secret|password|session|sid|utm_[a-z]+|fbclid|gclid)$/i;

/** Returns a URL with credential / tracking parameters removed, or null when it isn't a safe http(s) URL. */
export function safeSourceUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password) {
    u.username = "";
    u.password = "";
  }
  for (const k of [...u.searchParams.keys()]) if (SECRET_PARAMS.test(k)) u.searchParams.delete(k);
  u.hash = "";
  const out = u.toString();
  return out.length > 2000 ? out.slice(0, 2000) : out;
}

const detailsSchema = z.record(z.string(), z.unknown()).refine((d) => JSON.stringify(d).length <= 20_000, "details too large");

export const externalObservationSchema = z
  .object({
    provider: z.enum(EXTERNAL_PROVIDER_IDS),
    sourceType: z.enum(["public_api", "government_register", "open_news_index", "reference_rates", "community_database", "third_party_api"]),
    signalClass: z.enum(SIGNAL_CLASSES),
    sourceUrl: z.string().max(2000).nullable(),
    sourceId: z.string().max(200).nullable(),
    capturedAt: z.string().refine((s) => Number.isFinite(Date.parse(s)), "capturedAt must be a date"),
    observedAt: z
      .string()
      .nullable()
      .refine((s) => s === null || Number.isFinite(Date.parse(s)), "observedAt must be a date or null"),
    query: z.string().trim().min(1).max(300),
    region: z.string().max(40).nullable(),
    metric: z.string().regex(/^[a-z0-9_]{2,60}$/, "metric must be snake_case").refine((m) => !FORBIDDEN_METRIC.test(m), "metric name implies something this source can't measure"),
    metricLabel: z.string().min(1).max(160),
    rawValue: z.union([z.number().finite(), z.string().max(500), z.null()]),
    unit: z.string().max(40).nullable(),
    interpretation: z.string().min(10).max(1200),
    provenance: z.enum(["EXTERNAL_API", "THIRD_PARTY"]),
    provenanceLabel: z.string().min(3).max(200),
    confidence: z.number().min(0).max(1),
    missingFields: z.array(z.string().max(80)).max(40),
    origin: z.enum(["observed", "inferred"]),
    details: detailsSchema,
  })
  .superRefine((o, ctx) => {
    const meta = EXTERNAL_PROVIDERS[o.provider];
    if (meta.signalClass && meta.signalClass !== o.signalClass) ctx.addIssue({ code: "custom", message: `${o.provider} can only produce ${meta.signalClass} observations`, path: ["signalClass"] });
    if (meta.provenance !== o.provenance) ctx.addIssue({ code: "custom", message: `${o.provider} provenance must be ${meta.provenance}`, path: ["provenance"] });
    if (o.sourceUrl !== null && safeSourceUrl(o.sourceUrl) !== o.sourceUrl) ctx.addIssue({ code: "custom", message: "sourceUrl must be a safe URL without credentials", path: ["sourceUrl"] });
    if (typeof o.rawValue === "number" && o.unit === "count" && o.rawValue < 0) ctx.addIssue({ code: "custom", message: "counts can't be negative", path: ["rawValue"] });
  });

export type ValidatedObservation = z.infer<typeof externalObservationSchema>;

/** Validates one observation; returns it (typed) or the problems. Never throws. */
export function validateObservation(o: unknown): { ok: true; value: ExternalObservation } | { ok: false; problems: string[] } {
  const r = externalObservationSchema.safeParse(o);
  if (r.success) return { ok: true, value: r.data as ExternalObservation };
  return { ok: false, problems: r.error.issues.map((i) => `${i.path.join(".") || "observation"}: ${i.message}`) };
}

/** Small deterministic hash (FNV-1a, 32-bit, hex) — for dedupe keys, not security. */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Dedupe key for one user's observation. Time-varying signals (social interest, news) dedupe per
 * UTC day — re-fetching the same query twice in a day doesn't add history; FX dedupes per rate
 * date; registry / product records dedupe on their content (a change creates a new record).
 */
export function dedupeKeyFor(o: ExternalObservation, opts: { productId?: string | null } = {}): string {
  const day = (o.capturedAt ?? "").slice(0, 10);
  const basis = (() => {
    switch (o.signalClass) {
      case "fx_reference":
        return `rate:${(o.observedAt ?? day).slice(0, 10)}`;
      case "company_registration":
      case "product_reference":
      case "third_party_reviews":
        return `content:${fnv1a(JSON.stringify([o.rawValue, o.details]))}`;
      default:
        return `day:${day}`;
    }
  })();
  return [o.provider, o.metric, norm(o.query), norm(o.region), norm(o.sourceId), opts.productId ?? "-", basis].join("|").slice(0, 480);
}

const DAY = 86_400_000;

export type ExternalFreshness = "FRESH" | "RECENT" | "AGING" | "STALE" | "UNKNOWN";

/** Freshness relative to the provider's own stale window (FX is stale after 3 days, news after 7…). */
export function externalFreshness(provider: ExternalProviderId, at: string | null | undefined, now: Date): ExternalFreshness {
  if (!at) return "UNKNOWN";
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return "UNKNOWN";
  const days = Math.max(0, (now.getTime() - t) / DAY);
  const stale = EXTERNAL_PROVIDERS[provider].staleDays;
  if (days > stale) return "STALE";
  if (days < Math.min(2, stale / 3)) return "FRESH";
  if (days < stale / 2) return "RECENT";
  return "AGING";
}

export function isStale(provider: ExternalProviderId, at: string | null | undefined, now: Date): boolean {
  return externalFreshness(provider, at, now) === "STALE";
}

/** What a signal class must never be read as (used by the auditor and in every UI label). */
export const NEVER_EVIDENCE_OF: Record<ExternalSignalClass, string[]> = {
  social_interest: ["sales", "demand", "sold_price"],
  news_attention: ["demand", "sales", "commercial_effect"],
  company_registration: ["reliability", "trust", "quality"],
  fx_reference: ["your_actual_rate"],
  product_reference: ["official_data"],
  third_party_reviews: ["amazon_official", "sales"],
};
