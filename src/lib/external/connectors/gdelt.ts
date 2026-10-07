import "server-only";
import { z } from "zod";
import { safeSourceUrl } from "../contract";
import { checkFromError, clampConfidence, toText, type ConnectorContext, type ExternalConnector } from "../connector";
import { ExternalError, externalRequest, type ExternalRequest } from "../http";
import { EXTERNAL_PROVIDERS, SIGNAL_CLASS_LIMITS, type ExternalErrorCode, type ExternalObservation } from "../types";

/**
 * GDELT DOC 2.0 (open global news index) — NEWS-ATTENTION evidence. Used for category events,
 * supply-chain / logistics disruption and market or geopolitical signals. News volume is never
 * demand or sales, and an event never "causes" a commercial effect in Arbitra — it can only raise
 * a risk worth checking. Repeated stories (same headline syndicated across outlets) are counted
 * once. No key; GDELT asks for at most one request every 5 seconds, which the client enforces.
 */

const API = "https://api.gdeltproject.org/api/v2/doc/doc";
const MAX_RECORDS = 75;
const META = EXTERNAL_PROVIDERS.gdelt;

/** Words in a headline that make it relevant to supply / logistics / market risk. */
export const RISK_TERMS = ["recall", "recalled", "shortage", "shortages", "strike", "strikes", "port", "ports", "tariff", "tariffs", "ban", "banned", "sanction", "sanctions", "shipping", "freight", "container", "delay", "delays", "disruption", "disrupted", "contamination", "contaminated", "bankrupt", "bankruptcy", "insolvency", "fire", "flood", "factory", "supply chain", "lawsuit", "counterfeit", "safety warning", "embargo", "blockade"];

export const gdeltInput = z.object({
  query: z.string().trim().min(3, "Query is too short").max(120, "Query is too long"),
  days: z.number().int().min(1).max(30).default(7),
  /** Optional FIPS country code for sources (e.g. UK). */
  sourceCountry: z.string().regex(/^[A-Z]{2}$/).nullable().default(null),
});
export type GdeltInput = z.infer<typeof gdeltInput>;

/** GDELT keyword query: letters / digits only, words ≥ 3 chars, at most 6 words, English sources. */
export function gdeltQuery(q: string, sourceCountry: string | null): string | null {
  const words = q
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3)
    .slice(0, 6);
  if (!words.length) return null;
  return `${words.join(" ")} sourcelang:english${sourceCountry ? ` sourcecountry:${sourceCountry}` : ""}`;
}

/** GDELT answers some errors as plain text with HTTP 200. */
export function classifyGdelt(status: number, _body: unknown, text: string): ExternalErrorCode | null {
  if (status === 429 || /limit requests to one every/i.test(text)) return "RATE_LIMITED";
  if (status === 200 && text && !text.trim().startsWith("{") && /too short|too common|invalid|not allowed|syntax/i.test(text)) return "INVALID_INPUT";
  return null;
}

const titleKey = (t: string) =>
  t
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90);

/** GDELT seendate "20261005T121500Z" → ISO. */
export function gdeltDate(s: unknown): string | null {
  const m = typeof s === "string" ? /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(s) : null;
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null;
}

/** Pure: ArtList response → news-attention observations (deduplicated). */
export function normaliseGdelt(input: GdeltInput, body: unknown, capturedAt: string): { observations: ExternalObservation[]; warnings: string[] } {
  if (!body || typeof body !== "object") throw new Error("not JSON");
  const raw = Array.isArray((body as { articles?: unknown }).articles) ? ((body as { articles: Array<Record<string, unknown>> }).articles) : [];
  const seenUrl = new Set<string>();
  const seenTitle = new Set<string>();
  const articles: Array<{ title: string; url: string; domain: string | null; seenAt: string | null; country: string | null; risk: string[] }> = [];
  let duplicates = 0;
  for (const a of raw) {
    const url = safeSourceUrl(toText(a.url, 2000));
    const title = toText(a.title, 240);
    if (!url || !title) continue;
    const tk = titleKey(title);
    if (seenUrl.has(url) || seenTitle.has(tk)) {
      duplicates++;
      continue;
    }
    seenUrl.add(url);
    seenTitle.add(tk);
    const lower = ` ${title.toLowerCase()} `;
    articles.push({ title, url, domain: toText(a.domain, 120), seenAt: gdeltDate(a.seendate), country: toText(a.sourcecountry, 60), risk: RISK_TERMS.filter((t) => lower.includes(` ${t} `) || lower.includes(` ${t},`) || lower.includes(` ${t}.`)) });
  }
  const risky = articles.filter((a) => a.risk.length);
  const domains = new Set(articles.map((a) => a.domain).filter(Boolean)).size;
  const latest = articles.map((a) => a.seenAt).filter((x): x is string => Boolean(x)).sort().at(-1) ?? null;
  const capped = raw.length >= MAX_RECORDS;
  const window = `the last ${input.days} day${input.days === 1 ? "" : "s"}`;
  const limit = SIGNAL_CLASS_LIMITS.news_attention;
  const base = {
    provider: "gdelt" as const,
    sourceType: META.sourceType,
    signalClass: "news_attention" as const,
    sourceUrl: null,
    sourceId: null,
    capturedAt,
    observedAt: latest ?? capturedAt,
    query: input.query,
    region: input.sourceCountry,
    provenance: META.provenance,
    provenanceLabel: META.provenanceLabel,
  };
  const top = articles.slice(0, 8).map((a) => ({ title: a.title, url: a.url, domain: a.domain, seenAt: a.seenAt, sourceCountry: a.country, riskTerms: a.risk }));
  const warnings = duplicates ? [`${duplicates} repeated stor${duplicates === 1 ? "y was" : "ies were"} counted once.`] : [];
  return {
    warnings,
    observations: [
      {
        ...base,
        metric: "article_count",
        metricLabel: `News articles in ${window} (deduplicated)`,
        rawValue: articles.length,
        unit: "count",
        interpretation: `${capped ? "At least " : ""}${articles.length} distinct news article${articles.length === 1 ? "" : "s"} mention “${input.query}” in ${window} across ${domains} outlet${domains === 1 ? "" : "s"} (GDELT sample, ${duplicates} repeat${duplicates === 1 ? "" : "s"} removed). ${limit}`,
        confidence: clampConfidence(articles.length ? 0.6 : 0.5),
        missingFields: [],
        origin: "observed",
        details: { sampleCap: MAX_RECORDS, capped, duplicatesRemoved: duplicates, outlets: domains, windowDays: input.days, articles: top },
      },
      {
        ...base,
        metric: "risk_article_count",
        metricLabel: "Articles mentioning supply / logistics / market risk terms",
        rawValue: risky.length,
        unit: "count",
        interpretation: risky.length
          ? `${risky.length} of those article${risky.length === 1 ? "" : "s"} mention risk terms (${[...new Set(risky.flatMap((a) => a.risk))].slice(0, 5).join(", ")}) — events worth checking for supply or logistics risk. They don't establish any effect on your sales or costs. ${limit}`
          : `No article in the sample mentions supply, logistics or market risk terms. ${limit}`,
        confidence: clampConfidence(articles.length ? 0.5 : 0.4),
        missingFields: [],
        origin: "inferred",
        details: { riskArticles: risky.slice(0, 6).map((a) => ({ title: a.title, url: a.url, domain: a.domain, seenAt: a.seenAt, riskTerms: a.risk })), termsChecked: RISK_TERMS.length },
      },
    ],
  };
}

const req = (url: string): ExternalRequest => ({ provider: "gdelt", service: "GDELT", url, timeoutMs: 12_000, retries: 1, minIntervalMs: 5_500, classify: classifyGdelt, rateLimitWindowS: 30 });

function artListUrl(q: string, days: number, max: number): string {
  const u = new URL(API);
  u.searchParams.set("query", q);
  u.searchParams.set("mode", "ArtList");
  u.searchParams.set("format", "json");
  u.searchParams.set("maxrecords", String(max));
  u.searchParams.set("timespan", `${days}d`);
  u.searchParams.set("sort", "DateDesc");
  return u.toString();
}

export const gdeltConnector: ExternalConnector<GdeltInput> = {
  id: "gdelt",
  service: "GDELT",
  input: gdeltInput as unknown as z.ZodType<GdeltInput>,
  cacheParams: (i) => ({ q: i.query, days: i.days, country: i.sourceCountry }),
  async check(ctx: ConnectorContext) {
    try {
      await externalRequest({ ...req(artListUrl("supply chain sourcelang:english", 1, 1)), retries: 0 }, ctx.deps);
      return { status: "CONNECTED", detail: "GDELT answered (no key needed).", code: null };
    } catch (err) {
      return checkFromError(err, "GDELT");
    }
  },
  async fetch(input, ctx) {
    const q = gdeltQuery(input.query, input.sourceCountry);
    if (!q) throw new ExternalError("INVALID_INPUT", "GDELT needs at least one word of 3+ letters.", "gdelt");
    const res = await externalRequest(req(artListUrl(q, input.days, MAX_RECORDS)), ctx.deps);
    try {
      return normaliseGdelt(input, res.data, ctx.now.toISOString());
    } catch {
      throw new ExternalError("BAD_RESPONSE", "GDELT returned a response Arbitra couldn't read.", "gdelt");
    }
  },
};
