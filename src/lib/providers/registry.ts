import "server-only";
import { authMode, env } from "@/lib/env";
import type { MarketplaceCode } from "@/lib/domain/types";
import { createAmazonProvider, type CreatorsCredentials } from "./amazonProvider";
import { DemoSalesProvider } from "./demo/demoProviders";
import { createEbayInsightsProvider, createEbayProvider, type EbayCredentials } from "./ebayProvider";
import {
  CsvImportSalesProvider,
  LifetimeAverageSalesProvider,
  ObservedSnapshotSalesProvider,
  type CsvLoader,
  type SnapshotLoader,
} from "./salesProvider";
import { ProviderError, type ProviderInfo, type ProviderSet, type SalesDataProvider } from "./types";
import { ebayHealth, type EbayHealth } from "./ebay/health";

export interface HealthSummary {
  status: EbayHealth["status"];
  text: string;
}

/** One-line, secret-free description of the eBay integration's health. */
export function summarizeEbayHealth(h: EbayHealth): HealthSummary {
  const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "");
  switch (h.status) {
    case "ok":
      return { status: h.status, text: `Working — last successful call at ${time(h.lastSuccessAt)} (${h.callsToday} call(s) today).` };
    case "rate_limited":
      return { status: h.status, text: `eBay call limit reached — paused until about ${time(h.rateLimitedUntil)}.` };
    case "auth_error":
      return { status: h.status, text: `Authentication failed: ${h.lastError?.message ?? "check the App ID and Cert ID"}` };
    case "access_denied":
      return { status: h.status, text: `Access denied: ${h.lastError?.message ?? "the eBay application lacks access to this API"}` };
    case "down":
      return { status: h.status, text: `eBay unreachable after several attempts: ${h.lastError?.message ?? ""}` };
    case "degraded":
      return { status: h.status, text: `Recent error: ${h.lastError?.message ?? "unknown"} (last success ${time(h.lastSuccessAt) || "never"}).` };
    case "unconfigured":
      return { status: h.status, text: "Not configured." };
    default:
      return { status: h.status, text: "Configured — no eBay calls made yet in this server session." };
  }
}

/**
 * Resolves which concrete providers serve a request.
 *
 *   live  — eBay credentials available (env or the user's encrypted connection).
 *           Amazon data from Creators API → Keepa → manual entry.
 *   demo  — no eBay credentials and demo data is allowed (development), or the
 *           user switched demo mode on. Everything is tagged `demo`.
 *
 * Demo and live data are never mixed in one analysis.
 */

export interface UserConnections {
  ebay?: Partial<EbayCredentials> | null;
  creators?: Partial<CreatorsCredentials> | null;
  keepa?: { apiKey?: string } | null;
}

export interface ResolveOptions {
  marketplace: MarketplaceCode;
  userDataMode?: "auto" | "demo";
  connections?: UserConnections;
  loaders: { snapshots: SnapshotLoader; csv: CsvLoader };
}

export function resolveEbayCredentials(c?: UserConnections): EbayCredentials | null {
  const e = env();
  const id = c?.ebay?.clientId || e.EBAY_CLIENT_ID;
  const secret = c?.ebay?.clientSecret || e.EBAY_CLIENT_SECRET;
  if (!id || !secret) return null;
  return { clientId: id, clientSecret: secret, environment: c?.ebay?.environment ?? e.EBAY_ENVIRONMENT };
}

function resolveCreators(c?: UserConnections): CreatorsCredentials | null {
  const e = env();
  const id = c?.creators?.credentialId || e.AMAZON_CREATORS_CREDENTIAL_ID;
  const secret = c?.creators?.credentialSecret || e.AMAZON_CREATORS_CREDENTIAL_SECRET;
  const tag = c?.creators?.partnerTag || e.AMAZON_ASSOCIATE_TAG;
  if (!id || !secret || !tag) return null;
  return { credentialId: id, credentialSecret: secret, partnerTag: tag, version: c?.creators?.version || e.AMAZON_CREATORS_CREDENTIAL_VERSION };
}

export function decideMode(opts: Pick<ResolveOptions, "userDataMode" | "connections">): { mode: "demo" | "live"; reason: string } {
  const e = env();
  const ebay = resolveEbayCredentials(opts.connections);
  if (e.DATA_MODE === "demo" || opts.userDataMode === "demo") {
    if (!e.ALLOW_DEMO_DATA) {
      throw new ProviderError("NOT_CONFIGURED", "Demo data is disabled on this deployment.", "registry");
    }
    return { mode: "demo", reason: e.DATA_MODE === "demo" ? "DATA_MODE=demo" : "Demo mode is switched on in Settings" };
  }
  if (ebay) return { mode: "live", reason: "eBay API credentials configured" };
  if (e.DATA_MODE === "live") {
    throw new ProviderError("NOT_CONFIGURED", "eBay API credentials are not configured. Add them in Settings → Data sources or set EBAY_CLIENT_ID / EBAY_CLIENT_SECRET.", "registry");
  }
  if (e.ALLOW_DEMO_DATA) return { mode: "demo", reason: "No eBay credentials yet — showing demo data" };
  throw new ProviderError("NOT_CONFIGURED", "No marketplace data source is configured. Add eBay API credentials in Settings → Data sources.", "registry");
}

export function resolveProviders(opts: ResolveOptions): ProviderSet {
  const { mode, reason } = decideMode(opts);
  const warnings: string[] = [];
  if (mode === "demo") {
    warnings.push(reason);
    return {
      mode,
      source: createAmazonProvider({ mode: "demo" }),
      marketplace: createEbayProvider({ mode: "demo", marketplace: opts.marketplace }),
      sales: [new DemoSalesProvider()],
      warnings,
    };
  }
  const e = env();
  const ebay = resolveEbayCredentials(opts.connections)!;
  const sales: SalesDataProvider[] = [];
  const insights = createEbayInsightsProvider({ credentials: ebay, marketplace: opts.marketplace, enabled: e.EBAY_MARKETPLACE_INSIGHTS_ENABLED });
  if (insights) sales.push(insights);
  sales.push(new CsvImportSalesProvider(opts.loaders.csv));
  sales.push(new ObservedSnapshotSalesProvider(opts.loaders.snapshots));
  sales.push(new LifetimeAverageSalesProvider());
  return {
    mode,
    source: createAmazonProvider({ mode: "live", creators: resolveCreators(opts.connections), keepaApiKey: opts.connections?.keepa?.apiKey || e.KEEPA_API_KEY }),
    marketplace: createEbayProvider({ mode: "live", credentials: ebay, marketplace: opts.marketplace, deliveryPostcode: e.EBAY_DELIVERY_POSTCODE }),
    sales,
    warnings,
  };
}

/** Status of every integration for Settings → Data sources (no secrets returned). */
export function integrationStatus(connections?: UserConnections): Array<ProviderInfo & { configuredVia: "env" | "user" | null; health?: HealthSummary }> {
  const e = env();
  const ebayCreds = resolveEbayCredentials(connections);
  const via = (user: unknown, envVal: unknown): "env" | "user" | null => (user ? "user" : envVal ? "env" : null);
  return [
    {
      id: "ebay-browse",
      label: ebayCreds ? `eBay Browse API (${ebayCreds.environment})` : "eBay Browse API",
      source: "ebay_api",
      configured: !!ebayCreds,
      configuredVia: via(connections?.ebay?.clientId, e.EBAY_CLIENT_ID),
      note: "Active listings, prices, postage, sellers and item specifics for eBay UK. Free eBay developer account.",
      ...(ebayCreds ? { health: summarizeEbayHealth(ebayHealth(ebayCreds.environment)) } : {}),
    },
    {
      id: "ebay-account-deletion",
      label: "eBay account-deletion notifications",
      source: "ebay_api",
      configured: !!(e.EBAY_DELETION_VERIFICATION_TOKEN && e.EBAY_DELETION_ENDPOINT_URL),
      configuredVia: e.EBAY_DELETION_VERIFICATION_TOKEN ? "env" : null,
      note: "Required by eBay before production keys work. Endpoint: /api/ebay/account-deletion (needs a public HTTPS address, i.e. after deployment).",
    },
    {
      id: "ebay-insights",
      label: "eBay Marketplace Insights API",
      source: "ebay_insights",
      configured: e.EBAY_MARKETPLACE_INSIGHTS_ENABLED && !!resolveEbayCredentials(connections),
      configuredVia: e.EBAY_MARKETPLACE_INSIGHTS_ENABLED ? "env" : null,
      note: "Official sold data. Limited release — eBay must approve your application.",
    },
    {
      id: "amazon-creators",
      label: "Amazon Creators API",
      source: "amazon_api",
      configured: !!resolveCreators(connections),
      configuredVia: via(connections?.creators?.credentialId, e.AMAZON_CREATORS_CREDENTIAL_ID),
      note: "Official Amazon product data. Requires an Associates account with qualifying sales.",
    },
    {
      id: "keepa",
      label: "Keepa",
      source: "keepa",
      configured: !!(connections?.keepa?.apiKey || e.KEEPA_API_KEY),
      configuredVia: via(connections?.keepa?.apiKey, e.KEEPA_API_KEY),
      note: "Licensed third-party Amazon data (paid).",
    },
    {
      id: "observed",
      label: "Our own observations",
      source: "observed",
      configured: true,
      configuredVia: null,
      note: "Built automatically from repeated scans. Grows more useful over time.",
    },
    {
      id: "auth",
      label: authMode() === "supabase" ? "Supabase Auth" : "Local accounts",
      source: "user",
      configured: true,
      configuredVia: authMode() === "supabase" ? "env" : null,
      note: authMode() === "supabase" ? "Users sign in with Supabase Auth." : "Development login stored in the local database. Use Supabase Auth in production.",
    },
  ];
}
