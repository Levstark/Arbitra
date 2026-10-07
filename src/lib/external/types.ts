/**
 * External Intelligence — shared, client-safe types and provider metadata. Pure: no secrets,
 * no I/O. Credentials are read ONLY in `config.ts` (server-only) and never leave the server.
 *
 * External data is CONTEXT for Arbitra's evidence system, never a replacement for it:
 *   YouTube views / likes / comments / video counts ≠ sales or demand
 *   news volume (GDELT) ≠ demand
 *   company registration (Companies House) ≠ supplier reliability
 *   reference FX rates ≠ the rate your bank or supplier will charge
 *   community product data (Open Food Facts) may be incomplete or wrong
 */

export const EXTERNAL_PROVIDER_IDS = ["youtube", "companies_house", "gdelt", "fx", "open_food_facts", "ebay", "amazon_creators", "descripio", "pinterest"] as const;
export type ExternalProviderId = (typeof EXTERNAL_PROVIDER_IDS)[number];

/** Live connectors implemented in Phase 9. The rest are adapter interfaces / placeholders. */
export const LIVE_CONNECTORS = ["youtube", "companies_house", "gdelt", "fx", "open_food_facts"] as const satisfies readonly ExternalProviderId[];
export type LiveConnectorId = (typeof LIVE_CONNECTORS)[number];

/** The only states the UI and APIs ever report — never a credential. */
/** Currencies the reference-rate provider (Frankfurter / ECB) publishes. */
export const FX_CURRENCIES = ["AUD", "BGN", "BRL", "CAD", "CHF", "CNY", "CZK", "DKK", "EUR", "GBP", "HKD", "HUF", "IDR", "ILS", "INR", "ISK", "JPY", "KRW", "MXN", "MYR", "NOK", "NZD", "PHP", "PLN", "RON", "SEK", "SGD", "THB", "TRY", "USD", "ZAR"] as const;
export type FxCurrency = (typeof FX_CURRENCIES)[number];

export type ConnectorStatus = "CONNECTED" | "NOT_CONFIGURED" | "ERROR" | "RATE_LIMITED" | "OPTIONAL";

export const CONNECTOR_STATUS_LABELS: Record<ConnectorStatus, string> = {
  CONNECTED: "CONNECTED",
  NOT_CONFIGURED: "NOT CONFIGURED",
  ERROR: "ERROR",
  RATE_LIMITED: "RATE LIMITED",
  OPTIONAL: "OPTIONAL",
};

/** What kind of fact an external observation is. Each class has hard limits on what it may mean. */
export type ExternalSignalClass = "social_interest" | "news_attention" | "company_registration" | "fx_reference" | "product_reference" | "third_party_reviews";

export type ExternalSourceType = "public_api" | "government_register" | "open_news_index" | "reference_rates" | "community_database" | "third_party_api";

/** Provenance of external evidence (extends the analyst's provenance classes). */
export type ExternalProvenance = "EXTERNAL_API" | "THIRD_PARTY";

export type ExternalErrorCode = "NOT_CONFIGURED" | "AUTH_FAILED" | "ACCESS_DENIED" | "RATE_LIMITED" | "UNAVAILABLE" | "TIMEOUT" | "BAD_RESPONSE" | "NOT_FOUND" | "INVALID_INPUT" | "NOT_IMPLEMENTED";

export interface ExternalProviderMeta {
  id: ExternalProviderId;
  label: string;
  /** One line: what Arbitra uses it for. */
  purpose: string;
  /** Who consumes it (agents / pages). */
  consumers: string[];
  /** Environment variable NAMES (never values). `[]` = no key needed. */
  envKeys: string[];
  /** Optional alternative names accepted for the same settings (never values). */
  envAliases?: Record<string, string[]>;
  live: boolean;
  /** Never required by the core app. Optional connectors show OPTIONAL when not set up. */
  optional: boolean;
  signalClass: ExternalSignalClass | null;
  sourceType: ExternalSourceType;
  provenance: ExternalProvenance;
  /** Shown next to every value from this provider. */
  provenanceLabel: string;
  /** What this source must NEVER be presented as. */
  never: string[];
  /** Days after which an observation is stale for a decision. */
  staleDays: number;
  /** Cache lifetime for identical requests (ms). */
  cacheTtlMs: number;
  docsUrl: string | null;
}

const H = 3_600_000;

export const EXTERNAL_PROVIDERS: Record<ExternalProviderId, ExternalProviderMeta> = {
  youtube: {
    id: "youtube",
    label: "YouTube Data API v3",
    purpose: "Social-interest signals: recent relevant videos, public view / like / comment counts and creator discussion of a product or category.",
    consumers: ["Market Analyst", "Product Hunter", "Seasonal Analyst", "Evidence Auditor"],
    envKeys: ["YOUTUBE_API_KEY"],
    live: true,
    optional: true,
    signalClass: "social_interest",
    sourceType: "public_api",
    provenance: "EXTERNAL_API",
    provenanceLabel: "EXTERNAL API · YouTube (social interest — not sales)",
    never: ["sales", "demand", "sold quantity"],
    staleDays: 14,
    cacheTtlMs: 6 * H,
    docsUrl: "https://developers.google.com/youtube/v3",
  },
  companies_house: {
    id: "companies_house",
    label: "Companies House",
    purpose: "UK company lookup: registered name, number, status, incorporation date, type, SIC codes and filing status — supplier / business context.",
    consumers: ["Risk Analyst", "Supplier Match", "Evidence Auditor"],
    envKeys: ["COMPANIES_HOUSE_API_KEY"],
    live: true,
    optional: true,
    signalClass: "company_registration",
    sourceType: "government_register",
    provenance: "EXTERNAL_API",
    provenanceLabel: "EXTERNAL API · Companies House register (registration ≠ reliability)",
    never: ["supplier reliability", "trustworthiness guarantee", "product quality"],
    staleDays: 90,
    cacheTtlMs: 24 * H,
    docsUrl: "https://developer.company-information.service.gov.uk/",
  },
  gdelt: {
    id: "gdelt",
    label: "GDELT news index",
    purpose: "News and event monitoring: category events, supply-chain and logistics disruption, market and geopolitical signals.",
    consumers: ["Market Analyst", "Risk Analyst", "Seasonal Analyst"],
    envKeys: [],
    live: true,
    optional: false,
    signalClass: "news_attention",
    sourceType: "open_news_index",
    provenance: "EXTERNAL_API",
    provenanceLabel: "EXTERNAL API · GDELT news index (news attention — not demand)",
    never: ["demand", "sales", "commercial impact"],
    staleDays: 7,
    cacheTtlMs: 1 * H,
    docsUrl: "https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/",
  },
  fx: {
    id: "fx",
    label: "Frankfurter FX (reference rates)",
    purpose: "Currency conversion for supplier costs and profit calculations, using published reference rates with their rate date.",
    consumers: ["Profit Analyst", "Supplier Match", "Profit Intelligence"],
    envKeys: [],
    live: true,
    optional: false,
    signalClass: "fx_reference",
    sourceType: "reference_rates",
    provenance: "EXTERNAL_API",
    provenanceLabel: "EXTERNAL API · Frankfurter reference rate (not your bank's rate)",
    never: ["the rate your bank or supplier will charge", "a live trading rate"],
    staleDays: 3,
    cacheTtlMs: 1 * H,
    docsUrl: "https://frankfurter.dev/",
  },
  open_food_facts: {
    id: "open_food_facts",
    label: "Open Food Facts",
    purpose: "Optional food / drink barcode lookup: product name, brand, category, ingredients, nutrition, packaging and images.",
    consumers: ["Product page", "Listing Studio facts"],
    envKeys: [],
    live: true,
    optional: true,
    signalClass: "product_reference",
    sourceType: "community_database",
    provenance: "THIRD_PARTY",
    provenanceLabel: "THIRD-PARTY · Open Food Facts community data (may be incomplete)",
    never: ["official manufacturer data", "verified nutrition facts"],
    staleDays: 365,
    cacheTtlMs: 7 * 24 * H,
    docsUrl: "https://openfoodfacts.github.io/openfoodfacts-server/api/",
  },
  ebay: {
    id: "ebay",
    label: "eBay (official APIs)",
    purpose: "Marketplace listings via the existing official eBay provider (Browse API). Managed in Data sources; no workaround if access is refused.",
    consumers: ["Analyse Product", "Competitors", "Seller Intelligence"],
    envKeys: ["EBAY_CLIENT_ID", "EBAY_CLIENT_SECRET"],
    live: false,
    optional: true,
    signalClass: null,
    sourceType: "public_api",
    provenance: "EXTERNAL_API",
    provenanceLabel: "MARKETPLACE API · eBay",
    never: ["sold prices from asking prices"],
    staleDays: 7,
    cacheTtlMs: 10 * 60_000,
    docsUrl: "https://developer.ebay.com/",
  },
  amazon_creators: {
    id: "amazon_creators",
    label: "Amazon Creators API",
    purpose: "Supplier product data from Amazon's official Creators API — only with valid, authorised credentials. Never replaced by scraping.",
    consumers: ["Analyse Product", "Supplier Match"],
    envKeys: ["AMAZON_CREATORS_CREDENTIAL_ID", "AMAZON_CREATORS_CREDENTIAL_SECRET", "AMAZON_ASSOCIATE_TAG"],
    envAliases: { AMAZON_CREATORS_CREDENTIAL_ID: ["AMAZON_CREATORS_CLIENT_ID"], AMAZON_CREATORS_CREDENTIAL_SECRET: ["AMAZON_CREATORS_CLIENT_SECRET"], AMAZON_ASSOCIATE_TAG: ["AMAZON_PARTNER_TAG"] },
    live: false,
    optional: true,
    signalClass: null,
    sourceType: "public_api",
    provenance: "EXTERNAL_API",
    provenanceLabel: "MARKETPLACE API · Amazon Creators",
    never: ["sold prices from asking prices"],
    staleDays: 7,
    cacheTtlMs: 60 * 60_000,
    docsUrl: null,
  },
  descripio: {
    id: "descripio",
    label: "Descripio (third-party reviews)",
    purpose: "Optional third-party Amazon review summaries. Labelled THIRD-PARTY REVIEW DATA — never Amazon-official data.",
    consumers: ["Review Analyst", "Risk Analyst"],
    envKeys: ["DESCRIPIO_API_KEY"],
    live: false,
    optional: true,
    signalClass: "third_party_reviews",
    sourceType: "third_party_api",
    provenance: "THIRD_PARTY",
    provenanceLabel: "THIRD-PARTY REVIEW DATA · Descripio (not Amazon-official)",
    never: ["Amazon-official review data", "sales"],
    staleDays: 30,
    cacheTtlMs: 24 * H,
    docsUrl: null,
  },
  pinterest: {
    id: "pinterest",
    label: "Pinterest",
    purpose: "Future social-interest signals (architecture placeholder until valid credentials exist).",
    consumers: ["Market Analyst"],
    envKeys: ["PINTEREST_APP_ID", "PINTEREST_APP_SECRET", "PINTEREST_REFRESH_TOKEN"],
    live: false,
    optional: true,
    signalClass: "social_interest",
    sourceType: "public_api",
    provenance: "EXTERNAL_API",
    provenanceLabel: "EXTERNAL API · Pinterest (social interest — not sales)",
    never: ["sales", "demand"],
    staleDays: 14,
    cacheTtlMs: 6 * H,
    docsUrl: "https://developers.pinterest.com/",
  },
};

export const SIGNAL_CLASS_LABELS: Record<ExternalSignalClass, string> = {
  social_interest: "Social interest",
  news_attention: "News attention",
  company_registration: "Company register",
  fx_reference: "FX reference rate",
  product_reference: "Product reference",
  third_party_reviews: "Third-party reviews",
};

/** The plain-language limit shown with every value of a class. */
export const SIGNAL_CLASS_LIMITS: Record<ExternalSignalClass, string> = {
  social_interest: "Views, likes, comments and video counts are social interest — never sales or demand.",
  news_attention: "News coverage is attention — never demand, sales or a measured commercial effect.",
  company_registration: "A registered company is not a guarantee of reliability, quality or trustworthiness.",
  fx_reference: "A reference rate on its rate date — your bank, card or supplier will charge a different rate.",
  product_reference: "Community-contributed product data — may be incomplete or wrong; missing fields stay missing.",
  third_party_reviews: "THIRD-PARTY REVIEW DATA — not Amazon-official, and review counts are never sales.",
};

/** One external observation, normalised. This is THE contract every connector must produce. */
export interface ExternalObservation {
  provider: ExternalProviderId;
  sourceType: ExternalSourceType;
  signalClass: ExternalSignalClass;
  /** Safe link or identifier (never contains a credential). */
  sourceUrl: string | null;
  sourceId: string | null;
  /** When Arbitra fetched it (ISO). */
  capturedAt: string;
  /** The provider's own timestamp for the value (rate date, publish date…), when it has one. */
  observedAt: string | null;
  query: string;
  region: string | null;
  /** Machine name of the raw metric, e.g. `recent_video_count`, `company_status`, `article_count`. */
  metric: string;
  metricLabel: string;
  /** The value exactly as observed (null = unavailable — never 0). */
  rawValue: number | string | null;
  unit: string | null;
  /** What the value means — and what it does NOT mean. */
  interpretation: string;
  provenance: ExternalProvenance;
  provenanceLabel: string;
  /** 0–1: how complete / reliable this observation is for its own (limited) meaning. */
  confidence: number;
  missingFields: string[];
  /** observed = the provider reported it; inferred = Arbitra derived it (e.g. a sum, a flag). */
  origin: "observed" | "inferred";
  /** Bounded extra detail (top videos, articles, officers count…). No secrets, no personal data beyond what the provider publishes for this purpose. */
  details: Record<string, unknown>;
}

/** A stored observation (adds identity + linkage). */
export interface StoredExternalObservation extends ExternalObservation {
  id: string;
  productId: string | null;
  dedupeKey: string;
  createdAt: string;
}

/** What one connector call returns. */
export interface ConnectorResult {
  provider: ExternalProviderId;
  observations: ExternalObservation[];
  warnings: string[];
  /** True when served from Arbitra's cache (no provider call). */
  cached: boolean;
}

/** Public status of a connector — safe to send to the browser. */
export interface ConnectorStatusView {
  id: ExternalProviderId;
  label: string;
  purpose: string;
  consumers: string[];
  live: boolean;
  optional: boolean;
  status: ConnectorStatus;
  /** Short, secret-free explanation of the status. */
  detail: string;
  /** Names of the settings involved (never values). */
  settings: string[];
  needsKey: boolean;
  /** Your own last successful request for this provider (from your stored observations). */
  lastSuccessAt: string | null;
  freshness: "FRESH" | "RECENT" | "AGING" | "STALE" | "UNKNOWN";
  rateLimitedUntil: string | null;
  lastErrorCode: ExternalErrorCode | null;
  provenanceLabel: string;
  docsUrl: string | null;
}
