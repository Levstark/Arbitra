import "server-only";
import { isConfigured, missingSettings } from "../config";
import { clampConfidence, toNumber, toText } from "../connector";
import { ebayHealth } from "@/lib/providers/ebay/health";
import { EXTERNAL_PROVIDERS, SIGNAL_CLASS_LIMITS, type ConnectorStatus, type ExternalErrorCode, type ExternalObservation, type ExternalProviderId } from "../types";

/**
 * Optional / future connectors. These are configuration + adapter interfaces only: no live
 * access is faked, nothing is scraped, and a connector without valid, authorised credentials
 * never reports CONNECTED.
 *   eBay            — the existing official provider (src/lib/providers/ebay) stays in charge.
 *                     The developer registration was rejected; nothing works around that.
 *   Amazon Creators — the existing official provider is used only with valid credentials.
 *   Descripio       — third-party review summaries, labelled THIRD-PARTY REVIEW DATA. The
 *                     normaliser below is ready; live access needs a documented, authorised API.
 *   Pinterest       — architecture placeholder until valid credentials exist.
 */

export interface PlaceholderStatus {
  status: ConnectorStatus;
  detail: string;
  code: ExternalErrorCode | null;
}

export function placeholderStatus(id: Exclude<ExternalProviderId, "youtube" | "companies_house" | "gdelt" | "fx" | "open_food_facts">): PlaceholderStatus {
  const configured = isConfigured(id);
  const missing = missingSettings(id);
  switch (id) {
    case "ebay": {
      if (!configured) return { status: "OPTIONAL", detail: `Optional — not configured (${missing.join(", ")}). The official eBay provider stays dormant; Arbitra uses your imported and captured data instead. No scraping or workaround is used.`, code: null };
      const env = process.env.EBAY_ENVIRONMENT === "sandbox" ? "sandbox" : "production";
      const h = ebayHealth(env);
      if (h.status === "ok") return { status: "CONNECTED", detail: `Official eBay Browse API (${env}) — last call succeeded. Managed in Data sources.`, code: null };
      if (h.status === "rate_limited") return { status: "RATE_LIMITED", detail: "eBay is rate-limiting this app — managed in Data sources.", code: "RATE_LIMITED" };
      if (h.status === "auth_error" || h.status === "access_denied" || h.status === "down" || h.status === "degraded") return { status: "ERROR", detail: `eBay reported ${h.status.replace("_", " ")} — see Data sources.`, code: h.status === "auth_error" ? "AUTH_FAILED" : h.status === "access_denied" ? "ACCESS_DENIED" : "UNAVAILABLE" };
      return { status: "OPTIONAL", detail: "Credentials present but not verified yet — the official eBay provider checks them on first use (Data sources).", code: null };
    }
    case "amazon_creators":
      return configured
        ? { status: "OPTIONAL", detail: "Credentials present — used only by the official Creators API provider when Analyse Product needs supplier data. Not verified here.", code: null }
        : { status: "OPTIONAL", detail: `Optional — not configured (${missing.join(", ")}). Without it you enter Amazon details yourself (labelled User supplied). No scraping replaces it.`, code: null };
    case "descripio":
      return configured
        ? { status: "OPTIONAL", detail: "Key present, but live access isn't implemented — Arbitra won't call an API it can't verify. Review data would be labelled THIRD-PARTY REVIEW DATA.", code: "NOT_IMPLEMENTED" }
        : { status: "OPTIONAL", detail: "Optional third-party review connector — not configured (DESCRIPIO_API_KEY). Never presented as Amazon-official data.", code: null };
    case "pinterest":
      return configured
        ? { status: "OPTIONAL", detail: "Credentials present, but the Pinterest connector is an architecture placeholder in this release — nothing is fetched.", code: "NOT_IMPLEMENTED" }
        : { status: "OPTIONAL", detail: `Placeholder — not configured (${missing.join(", ")}).`, code: null };
  }
}

/**
 * Pure normaliser for third-party review summaries (Descripio or similar). Ready for when an
 * authorised, documented API is available. Always THIRD_PARTY provenance; review counts are
 * reviews, never sales; nothing is ever labelled Amazon-official.
 */
export function normaliseThirdPartyReviews(input: { asin: string; vendor: string }, summary: { averageRating?: unknown; reviewCount?: unknown; topPositives?: unknown; topComplaints?: unknown; asOf?: unknown }, now: Date): ExternalObservation {
  const meta = EXTERNAL_PROVIDERS.descripio;
  const rating = toNumber(summary.averageRating);
  const count = toNumber(summary.reviewCount);
  const list = (x: unknown) => (Array.isArray(x) ? x.map((s) => toText(s, 140)).filter((s): s is string => Boolean(s)).slice(0, 8) : []);
  const asOf = toText(summary.asOf, 40);
  return {
    provider: "descripio",
    sourceType: meta.sourceType,
    signalClass: "third_party_reviews",
    sourceUrl: null,
    sourceId: input.asin,
    capturedAt: now.toISOString(),
    observedAt: asOf && Number.isFinite(Date.parse(asOf)) ? new Date(Date.parse(asOf)).toISOString() : null,
    query: input.asin,
    region: null,
    metric: "review_summary",
    metricLabel: "Review summary (THIRD-PARTY REVIEW DATA)",
    rawValue: rating,
    unit: "stars",
    interpretation: `THIRD-PARTY REVIEW DATA from ${input.vendor}: ${rating !== null ? `average ${rating}★` : "rating unavailable"}${count !== null ? ` from ${count} reviews` : ""}. ${SIGNAL_CLASS_LIMITS.third_party_reviews}`,
    provenance: meta.provenance,
    provenanceLabel: meta.provenanceLabel,
    confidence: clampConfidence(rating !== null && count !== null ? 0.5 : 0.25),
    missingFields: [...(rating === null ? ["averageRating"] : []), ...(count === null ? ["reviewCount"] : [])],
    origin: "observed",
    details: { vendor: input.vendor, reviewCount: count, topPositives: list(summary.topPositives), topComplaints: list(summary.topComplaints), notAmazonOfficial: true },
  };
}
