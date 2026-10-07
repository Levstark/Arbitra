import "server-only";
import { z } from "zod";
import { credentialFor } from "../config";
import { safeSourceUrl } from "../contract";
import { checkFromError, clampConfidence, toText, type ConnectorContext, type ExternalConnector } from "../connector";
import { ExternalError, externalRequest, type ExternalRequest } from "../http";
import { EXTERNAL_PROVIDERS, SIGNAL_CLASS_LIMITS, type ExternalErrorCode, type ExternalObservation } from "../types";

/**
 * Companies House (UK public register) — company registration CONTEXT for suppliers and
 * businesses. Registration, an "active" status or an old incorporation date are never a
 * guarantee of reliability, quality or trustworthiness; non-active statuses (dissolved,
 * liquidation, administration…) and overdue filings are risks worth checking. Officer details are
 * deliberately NOT fetched — personal data isn't needed for this purpose.
 * Auth: HTTP Basic with the API key as the username (never logged or returned).
 */

const API = "https://api.company-information.service.gov.uk";
const PUBLIC_PAGE = "https://find-and-update.company-information.service.gov.uk/company";
const META = EXTERNAL_PROVIDERS.companies_house;

export const COMPANY_NUMBER = /^(?:[0-9]{8}|[A-Z]{2}[0-9]{6}|[A-Z]{2}[0-9]{5}[A-Z])$/;

export const companyProfileInput = z.object({
  companyNumber: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase().replace(/\s+/g, ""))
    .transform((s) => (/^[0-9]{1,7}$/.test(s) ? s.padStart(8, "0") : s))
    .refine((s) => COMPANY_NUMBER.test(s), "That isn't a UK company number"),
  /** What the user searched / why (stored as the observation's query). */
  query: z.string().trim().min(1).max(160).optional(),
});
export type CompanyProfileInput = z.infer<typeof companyProfileInput>;

export const companySearchInput = z.object({ query: z.string().trim().min(2, "Type at least 2 characters").max(160) });

/** Non-active statuses that are a supplier risk to check. */
export const RISK_STATUSES = new Set(["dissolved", "liquidation", "receivership", "administration", "voluntary-arrangement", "converted-closed", "insolvency-proceedings", "removed", "closed"]);

const STATUS_TEXT: Record<string, string> = {
  active: "active",
  dissolved: "dissolved",
  liquidation: "in liquidation",
  receivership: "in receivership",
  administration: "in administration",
  "voluntary-arrangement": "under a voluntary arrangement",
  "converted-closed": "converted / closed",
  "insolvency-proceedings": "in insolvency proceedings",
  open: "open",
  closed: "closed",
  registered: "registered",
  removed: "removed",
};

export interface CompanySearchHit {
  companyNumber: string;
  name: string;
  status: string | null;
  type: string | null;
  incorporatedOn: string | null;
  ceasedOn: string | null;
  addressSnippet: string | null;
  url: string;
}

export function classifyCompaniesHouse(status: number): ExternalErrorCode | null {
  if (status === 401) return "AUTH_FAILED";
  if (status === 429) return "RATE_LIMITED";
  return null;
}

function authHeader(): Record<string, string> {
  const k = credentialFor("companies_house");
  return k ? { Authorization: `Basic ${Buffer.from(`${k}:`).toString("base64")}` } : {};
}

const req = (url: string): ExternalRequest => ({ provider: "companies_house", service: "Companies House", url, headers: authHeader(), timeoutMs: 8_000, retries: 1, classify: (s) => classifyCompaniesHouse(s), rateLimitWindowS: 300 });

/** Pure: search response → hits (not stored; the user picks one to link). */
export function normaliseCompanySearch(body: unknown): CompanySearchHit[] {
  const items = (body as { items?: unknown })?.items;
  if (!Array.isArray(items)) throw new Error("no items");
  return items
    .map((i: Record<string, unknown>) => {
      const num = toText(i.company_number, 12)?.toUpperCase() ?? "";
      return {
        companyNumber: num,
        name: toText(i.title, 160) ?? "",
        status: toText(i.company_status, 40),
        type: toText(i.company_type, 60),
        incorporatedOn: toText(i.date_of_creation, 10),
        ceasedOn: toText(i.date_of_cessation, 10),
        addressSnippet: toText(i.address_snippet, 200),
        url: `${PUBLIC_PAGE}/${encodeURIComponent(num)}`,
      };
    })
    .filter((h) => COMPANY_NUMBER.test(h.companyNumber) && h.name);
}

const yearsSince = (iso: string | null, now: Date) => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.floor((now.getTime() - t) / (365.25 * 86_400_000)) : null;
};

/** Pure: company profile → registration observations. */
export function normaliseCompanyProfile(input: CompanyProfileInput, body: unknown, now: Date): ExternalObservation[] {
  const p = body as Record<string, unknown> | null;
  if (!p || typeof p !== "object" || typeof p.company_number !== "string") throw new Error("not a company profile");
  const number = (p.company_number as string).toUpperCase();
  const name = toText(p.company_name, 160) ?? number;
  const status = toText(p.company_status, 40);
  const created = toText(p.date_of_creation, 10);
  const ceased = toText(p.date_of_cessation, 10);
  const accounts = (p.accounts ?? null) as { overdue?: unknown; next_due?: unknown; last_accounts?: { made_up_to?: unknown } } | null;
  const confirmation = (p.confirmation_statement ?? null) as { overdue?: unknown; next_due?: unknown } | null;
  const sic = Array.isArray(p.sic_codes) ? (p.sic_codes as unknown[]).filter((x) => typeof x === "string").slice(0, 6) : [];
  const office = (p.registered_office_address ?? null) as Record<string, unknown> | null;
  const locality = office ? [toText(office.locality, 60), toText(office.postal_code, 12)?.split(" ")[0] ?? null, toText(office.country, 40)].filter(Boolean).join(", ") : null;
  const capturedAt = now.toISOString();
  const query = input.query ?? name;
  const limit = SIGNAL_CLASS_LIMITS.company_registration;
  const missing = [...(status ? [] : ["company_status"]), ...(created ? [] : ["date_of_creation"]), ...(accounts ? [] : ["accounts"]), ...(confirmation ? [] : ["confirmation_statement"])];
  const details = {
    companyName: name,
    companyNumber: number,
    type: toText(p.type, 60),
    jurisdiction: toText(p.jurisdiction, 40),
    sicCodes: sic,
    registeredLocality: locality || null,
    hasInsolvencyHistory: typeof p.has_insolvency_history === "boolean" ? p.has_insolvency_history : null,
    hasCharges: typeof p.has_charges === "boolean" ? p.has_charges : null,
    ceasedOn: ceased,
    accountsOverdue: typeof accounts?.overdue === "boolean" ? accounts.overdue : null,
    lastAccountsMadeUpTo: toText(accounts?.last_accounts?.made_up_to, 10),
    confirmationStatementOverdue: typeof confirmation?.overdue === "boolean" ? confirmation.overdue : null,
    officers: "not fetched — personal data isn't needed",
  };
  const base = {
    provider: "companies_house" as const,
    sourceType: META.sourceType,
    signalClass: "company_registration" as const,
    sourceUrl: safeSourceUrl(`${PUBLIC_PAGE}/${encodeURIComponent(number)}`),
    sourceId: number,
    capturedAt,
    query,
    region: "GB",
    provenance: META.provenance,
    provenanceLabel: META.provenanceLabel,
    origin: "observed" as const,
    details,
  };
  const risky = status ? RISK_STATUSES.has(status) : false;
  const age = yearsSince(created, now);
  const out: ExternalObservation[] = [
    {
      ...base,
      observedAt: capturedAt,
      metric: "company_status",
      metricLabel: "Company status (Companies House)",
      rawValue: status,
      unit: null,
      interpretation: status
        ? risky
          ? `${name} (${number}) is ${STATUS_TEXT[status] ?? status} on the Companies House register${ceased ? ` since ${ceased}` : ""} — a supplier risk to check before relying on it. ${limit}`
          : `${name} (${number}) is ${STATUS_TEXT[status] ?? status} on the Companies House register. ${limit}`
        : `Companies House didn't report a status for ${name} (${number}). ${limit}`,
      confidence: clampConfidence(status ? 0.9 : 0.3),
      missingFields: missing,
    },
    {
      ...base,
      observedAt: created ? `${created}T00:00:00Z` : null,
      metric: "incorporation_date",
      metricLabel: "Incorporated on",
      rawValue: created,
      unit: "date",
      interpretation: created ? `Incorporated on ${created}${age !== null ? ` (${age} year${age === 1 ? "" : "s"} ago)` : ""}. Company age is context only — ${limit}` : `Incorporation date unavailable. ${limit}`,
      confidence: clampConfidence(created ? 0.9 : 0),
      missingFields: created ? [] : ["date_of_creation"],
    },
  ];
  const overdue = [details.accountsOverdue === true ? "annual accounts" : null, details.confirmationStatementOverdue === true ? "confirmation statement" : null].filter(Boolean);
  out.push({
    ...base,
    observedAt: capturedAt,
    metric: "filings_overdue",
    metricLabel: "Overdue statutory filings",
    rawValue: details.accountsOverdue === null && details.confirmationStatementOverdue === null ? null : overdue.length ? overdue.join(" and ") : "none",
    unit: null,
    interpretation:
      details.accountsOverdue === null && details.confirmationStatementOverdue === null
        ? `Filing status unavailable. ${limit}`
        : overdue.length
          ? `The register shows overdue ${overdue.join(" and ")} — worth asking the supplier about. ${limit}`
          : `No overdue accounts or confirmation statement on the register. Up-to-date filings are not a quality guarantee — ${limit}`,
    confidence: clampConfidence(details.accountsOverdue === null && details.confirmationStatementOverdue === null ? 0 : 0.85),
    missingFields: [...(details.accountsOverdue === null ? ["accounts.overdue"] : []), ...(details.confirmationStatementOverdue === null ? ["confirmation_statement.overdue"] : [])],
  });
  return out;
}

export async function searchCompanies(query: string, ctx: ConnectorContext): Promise<CompanySearchHit[]> {
  const q = companySearchInput.parse({ query });
  if (!credentialFor("companies_house")) throw new ExternalError("NOT_CONFIGURED", "Companies House isn't configured on this server (COMPANIES_HOUSE_API_KEY).", "companies_house");
  const u = new URL(`${API}/search/companies`);
  u.searchParams.set("q", q.query);
  u.searchParams.set("items_per_page", "10");
  const res = await externalRequest(req(u.toString()), ctx.deps);
  try {
    return normaliseCompanySearch(res.data);
  } catch {
    throw new ExternalError("BAD_RESPONSE", "Companies House returned a response Arbitra couldn't read.", "companies_house");
  }
}

export const companiesHouseConnector: ExternalConnector<CompanyProfileInput> = {
  id: "companies_house",
  service: "Companies House",
  input: companyProfileInput as unknown as z.ZodType<CompanyProfileInput>,
  cacheParams: (i) => ({ company: i.companyNumber }),
  async check(ctx) {
    try {
      const u = new URL(`${API}/search/companies`);
      u.searchParams.set("q", "limited");
      u.searchParams.set("items_per_page", "1");
      await externalRequest(req(u.toString()), ctx.deps);
      return { status: "CONNECTED", detail: "Companies House accepted the server key.", code: null };
    } catch (err) {
      return checkFromError(err, "Companies House");
    }
  },
  async fetch(input, ctx) {
    const res = await externalRequest(req(`${API}/company/${encodeURIComponent(input.companyNumber)}`), ctx.deps);
    try {
      return { observations: normaliseCompanyProfile(input, res.data, ctx.now), warnings: [] };
    } catch {
      throw new ExternalError("BAD_RESPONSE", "Companies House returned a response Arbitra couldn't read.", "companies_house");
    }
  },
};
