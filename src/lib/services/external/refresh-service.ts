import "server-only";
import { realEvidence } from "@/lib/data-policy";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, getDb, type Db } from "@/lib/db/client";
import { AppError } from "@/lib/api/errors";
import { buildQueryPlan } from "@/lib/domain/query-builder";
import { isUuid } from "@/lib/validation/ids";
import { isConfigured, redactSecrets } from "@/lib/external/config";
import { runConnector } from "@/lib/external/connector";
import { searchCompanies, type CompanySearchHit } from "@/lib/external/connectors/companies-house";
import { convert, fetchFrankfurter, fxAgeDays, fxObservation, FX_CURRENCIES, type FxRate } from "@/lib/external/connectors/fx";
import { validGtin } from "@/lib/external/connectors/open-food-facts";
import { ExternalError, runtimeState, type ExternalHttpDeps } from "@/lib/external/http";
import { CONNECTORS } from "@/lib/external/registry";
import { EXTERNAL_PROVIDERS, type ExternalErrorCode, type ExternalProviderId, type LiveConnectorId, type StoredExternalObservation } from "@/lib/external/types";
import { loadImportedEvidence } from "../ingestion/evidence-service";
import { loadUserSettings } from "../intelligence/observation-service";
import { freshStored, ownsProduct, saveObservations } from "./observation-service";
import { recordProviderOutcome } from "./status-service";

/**
 * External Intelligence requests, always made by the SERVER on the user's explicit request
 * (a button / an API call) — never by an agent and never in the background:
 *   refreshProductExternal — social interest (YouTube), news attention (GDELT), barcode
 *                            reference (Open Food Facts) and the supplier-currency FX rate
 *   companies             — search the register / link a company to a product
 *   fxRate                — reference rate with its rate date (shared public cache)
 * Each provider is independent: one being missing, down or rate-limited never stops the others,
 * and nothing here is required for the rest of Arbitra to work.
 */

const uuid = z.string().refine(isUuid, "Expected an id");
const PRODUCT_PROVIDERS = ["youtube", "gdelt", "open_food_facts", "fx"] as const;

export const refreshSchema = z.object({
  productId: uuid,
  providers: z.array(z.enum(PRODUCT_PROVIDERS)).max(4).optional(),
  /** Override the category query built from the product title. */
  query: z.string().trim().min(3).max(120).optional(),
});

export type ProviderRunStatus = "saved" | "cached" | "unchanged" | "skipped" | "not_configured" | "rate_limited" | "error";

export interface ProviderRun {
  provider: ExternalProviderId;
  label: string;
  status: ProviderRunStatus;
  saved: number;
  duplicates: number;
  message: string;
  code: ExternalErrorCode | null;
  warnings: string[];
}

export interface RefreshOutcome {
  productId: string;
  query: string;
  runs: ProviderRun[];
}

/** The category-level query for social / news signals (e.g. "atomic wall clock"). */
export function externalQueryFor(p: { title: string; brand: string | null; model: string | null; mpn: string | null; gtin: string | null }): string {
  const plan = buildQueryPlan({ title: p.title, brand: p.brand, model: p.model, mpn: p.mpn, gtin: p.gtin });
  const q = [plan.keyFeature, plan.productType].filter(Boolean).join(" ").trim();
  return (q.split(/\s+/).length >= 2 ? q : plan.queries.at(-1)?.q ?? p.title).slice(0, 120);
}

function runFromError(provider: ExternalProviderId, err: unknown): ProviderRun {
  const label = EXTERNAL_PROVIDERS[provider].label;
  if (err instanceof ExternalError) {
    const status: ProviderRunStatus = err.code === "NOT_CONFIGURED" ? "not_configured" : err.code === "RATE_LIMITED" ? "rate_limited" : "error";
    return { provider, label, status, saved: 0, duplicates: 0, message: err.message, code: err.code, warnings: [] };
  }
  return { provider, label, status: "error", saved: 0, duplicates: 0, message: redactSecrets(`${label} request failed.`), code: "UNAVAILABLE", warnings: [] };
}

async function noteOutcome(db: Db, provider: ExternalProviderId, run: ProviderRun, now: Date) {
  if (run.status === "skipped" || run.status === "cached" || run.status === "not_configured") return;
  const rt = runtimeState(provider);
  await recordProviderOutcome(db, provider, {
    status: run.status === "rate_limited" ? "RATE_LIMITED" : run.status === "error" ? (run.code === "NOT_FOUND" || run.code === "INVALID_INPUT" ? "CONNECTED" : "ERROR") : "CONNECTED",
    code: run.code,
    success: run.status === "saved" || run.status === "unchanged" || run.code === "NOT_FOUND" || run.code === "INVALID_INPUT",
    rateLimitedUntil: rt.rateLimitedUntil ? new Date(rt.rateLimitedUntil) : null,
  }, now);
}

export async function refreshProductExternal(userId: string, raw: unknown, opts: { db?: Db; now?: Date; deps?: ExternalHttpDeps } = {}): Promise<RefreshOutcome> {
  const input = refreshSchema.parse(raw);
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  const [p] = await db.select().from(schema.products).where(and(eq(schema.products.id, input.productId), and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)))).limit(1);
  if (!p) throw new AppError("NOT_FOUND", "Product not found.");
  if (p.isDemo) throw new AppError("VALIDATION", "This is a DEMO product — external intelligence is only collected for real products, so demo and real data are never mixed.");
  const query = input.query ?? externalQueryFor(p);
  const wanted = new Set(input.providers ?? PRODUCT_PROVIDERS);
  const runs: ProviderRun[] = [];
  const settings = await loadUserSettings(db, userId);

  const run = async (provider: LiveConnectorId, args: Record<string, unknown>, cacheQuery: string, productId: string | null = p.id) => {
    const label = EXTERNAL_PROVIDERS[provider].label;
    if (!isConfigured(provider)) {
      runs.push({ provider, label, status: "not_configured", saved: 0, duplicates: 0, message: `${label} isn't configured on this server — optional; nothing was requested.`, code: "NOT_CONFIGURED", warnings: [] });
      return;
    }
    const stored = await freshStored(db, userId, productId, provider, cacheQuery, now);
    if (stored) {
      runs.push({ provider, label, status: "cached", saved: 0, duplicates: 0, message: `Reused your ${label} observation from ${stored[0].capturedAt.slice(11, 16)} UTC (within the cache window — no quota spent).`, code: null, warnings: [] });
      return;
    }
    try {
      const res = await runConnector(CONNECTORS[provider], args, { now, deps: opts.deps });
      const out = await saveObservations(db, userId, productId, res.observations);
      const r: ProviderRun = { provider, label, status: out.saved ? "saved" : "unchanged", saved: out.saved, duplicates: out.duplicates, message: out.saved ? `${out.saved} observation${out.saved === 1 ? "" : "s"} stored${res.cached ? " (from the shared response cache)" : ""}.` : res.observations.length ? "No change since today's earlier observation." : (res.warnings[0] ?? "Nothing to store."), code: null, warnings: res.warnings };
      runs.push(r);
      await noteOutcome(db, provider, r, now);
    } catch (err) {
      const r = runFromError(provider, err);
      runs.push(r);
      await noteOutcome(db, provider, r, now);
    }
  };

  if (wanted.has("youtube")) await run("youtube", { query, region: "GB", days: 30 }, query);
  if (wanted.has("gdelt")) await run("gdelt", { query, days: 7, sourceCountry: null }, query);
  if (wanted.has("open_food_facts")) {
    const code = (p.gtin ?? "").replace(/\D/g, "");
    if (code && validGtin(code)) await run("open_food_facts", { barcode: code }, code);
    else runs.push({ provider: "open_food_facts", label: EXTERNAL_PROVIDERS.open_food_facts.label, status: "skipped", saved: 0, duplicates: 0, message: "No valid barcode (EAN / UPC) on this product — the food & drink lookup was skipped.", code: null, warnings: [] });
  }
  if (wanted.has("fx")) {
    const supplier = (await loadImportedEvidence(db, userId, p.id, now))?.supplier ?? null;
    const from = supplier?.currency?.toUpperCase() ?? null;
    const to = settings.currency.toUpperCase();
    if (!from || from === to) runs.push({ provider: "fx", label: EXTERNAL_PROVIDERS.fx.label, status: "skipped", saved: 0, duplicates: 0, message: from ? `The supplier price is already in ${to} — no conversion needed.` : "No supplier price in another currency on this product — no conversion needed.", code: null, warnings: [] });
    else if (!(FX_CURRENCIES as readonly string[]).includes(from) || !(FX_CURRENCIES as readonly string[]).includes(to)) runs.push({ provider: "fx", label: EXTERNAL_PROVIDERS.fx.label, status: "skipped", saved: 0, duplicates: 0, message: `${from}→${to} isn't a published reference pair.`, code: null, warnings: [] });
    else {
      try {
        const rate = await fxRate(from, to, { db, now, deps: opts.deps });
        const out = await saveObservations(db, userId, p.id, [fxObservation({ base: from as never, quote: to as never }, rate.rate, rate.rateDate, now)]);
        const r: ProviderRun = { provider: "fx", label: EXTERNAL_PROVIDERS.fx.label, status: out.saved ? "saved" : "unchanged", saved: out.saved, duplicates: out.duplicates, message: `1 ${from} = ${rate.rate} ${to} (reference rate dated ${rate.rateDate}${rate.stale ? ", stale" : ""}).`, code: null, warnings: rate.stale ? [`The latest published rate is dated ${rate.rateDate}.`] : [] };
        runs.push(r);
        await noteOutcome(db, "fx", r, now);
      } catch (err) {
        const r = runFromError("fx", err);
        runs.push(r);
        await noteOutcome(db, "fx", r, now);
      }
    }
  }
  return { productId: p.id, query, runs };
}

// ---------------------------------------------------------------------------
// FX — shared public cache of published reference rates
// ---------------------------------------------------------------------------

export const fxQuerySchema = z.object({ base: z.enum(FX_CURRENCIES), quote: z.enum(FX_CURRENCIES), amount: z.coerce.number().finite().min(0).max(10_000_000).optional() });

/** A published reference rate with its rate date. Uses the shared cache when fetched < 1 h ago. */
export async function fxRate(base: string, quote: string, opts: { db?: Db; now?: Date; deps?: ExternalHttpDeps } = {}): Promise<FxRate> {
  const input = fxQuerySchema.parse({ base, quote });
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  if (input.base === input.quote) return { base, quote, rate: 1, rateDate: now.toISOString().slice(0, 10), fetchedAt: now.toISOString(), ageDays: 0, stale: false, source: "same currency" };
  const [cached] = await db.select().from(schema.externalFxRates).where(and(eq(schema.externalFxRates.base, input.base), eq(schema.externalFxRates.quote, input.quote))).orderBy(desc(schema.externalFxRates.fetchedAt)).limit(1);
  const ttl = EXTERNAL_PROVIDERS.fx.cacheTtlMs;
  const view = (rate: number, rateDate: string, fetchedAt: Date, source: string): FxRate => {
    const age = fxAgeDays(rateDate, now);
    return { base: input.base, quote: input.quote, rate, rateDate, fetchedAt: fetchedAt.toISOString(), ageDays: age, stale: age > EXTERNAL_PROVIDERS.fx.staleDays, source };
  };
  if (cached && now.getTime() - cached.fetchedAt.getTime() < ttl) return view(cached.rate, cached.rateDate, cached.fetchedAt, `${cached.source} (cached)`);
  try {
    const fresh = await fetchFrankfurter(input, opts.deps);
    await db
      .insert(schema.externalFxRates)
      .values({ base: input.base, quote: input.quote, rate: fresh.rate, rateDate: fresh.rateDate, source: "Frankfurter", fetchedAt: now })
      .onConflictDoUpdate({ target: [schema.externalFxRates.base, schema.externalFxRates.quote, schema.externalFxRates.rateDate], set: { rate: fresh.rate, fetchedAt: now } });
    await recordProviderOutcome(db, "fx", { status: "CONNECTED", code: null, success: true }, now);
    return view(fresh.rate, fresh.rateDate, now, "Frankfurter");
  } catch (err) {
    const rt = runtimeState("fx");
    if (err instanceof ExternalError) await recordProviderOutcome(db, "fx", { status: err.code === "RATE_LIMITED" ? "RATE_LIMITED" : "ERROR", code: err.code, success: false, rateLimitedUntil: rt.rateLimitedUntil ? new Date(rt.rateLimitedUntil) : null }, now);
    // provider down: an older cached rate is still usable — labelled with its own rate date (and stale if old)
    if (cached) return view(cached.rate, cached.rateDate, cached.fetchedAt, `${cached.source} (cached — provider unavailable)`);
    throw err;
  }
}

/**
 * Converts an amount at the published reference rate. With `userId`, the rate is also kept as one
 * of YOUR global FX observations (deduplicated per rate date) so the analyst can cite it — always
 * with its own rate date, never as "today's" rate.
 */
export async function fxConvert(base: string, quote: string, amount: number, opts: { db?: Db; now?: Date; deps?: ExternalHttpDeps; userId?: string } = {}) {
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  const rate = await fxRate(base, quote, { ...opts, db, now });
  if (opts.userId && rate.base !== rate.quote && !rate.source.includes("provider unavailable")) {
    try {
      await saveObservations(db, opts.userId, null, [fxObservation({ base: rate.base as never, quote: rate.quote as never }, rate.rate, rate.rateDate, now)]);
    } catch {
      /* keeping the observation is best effort; the conversion itself already succeeded */
    }
  }
  return { ...rate, amount, converted: convert(amount, rate.rate) };
}

// ---------------------------------------------------------------------------
// Companies House
// ---------------------------------------------------------------------------

/** Searches the public register. Results aren't stored until you link one; the outcome updates the connector status. */
export async function companySearch(query: string, opts: { db?: Db; now?: Date; deps?: ExternalHttpDeps } = {}): Promise<CompanySearchHit[]> {
  const now = opts.now ?? new Date();
  try {
    const hits = await searchCompanies(query, { now, deps: opts.deps });
    await recordProviderOutcome(opts.db ?? (await getDb()), "companies_house", { status: "CONNECTED", code: null, success: true }, now);
    return hits;
  } catch (err) {
    if (err instanceof ExternalError && err.code !== "NOT_CONFIGURED" && err.code !== "INVALID_INPUT") {
      const rt = runtimeState("companies_house");
      await recordProviderOutcome(opts.db ?? (await getDb()), "companies_house", { status: err.code === "RATE_LIMITED" ? "RATE_LIMITED" : "ERROR", code: err.code, success: false, rateLimitedUntil: rt.rateLimitedUntil ? new Date(rt.rateLimitedUntil) : null }, now);
    }
    throw err;
  }
}

export const linkCompanySchema = z.object({
  companyNumber: z.string().trim().min(1).max(12),
  productId: uuid.nullish(),
  query: z.string().trim().max(160).optional(),
});

/** Fetches a company's register record and stores it for the user (optionally linked to one of their products). */
export async function linkCompany(userId: string, raw: unknown, opts: { db?: Db; now?: Date; deps?: ExternalHttpDeps } = {}): Promise<{ run: ProviderRun; observations: StoredExternalObservation[] | null }> {
  const input = linkCompanySchema.parse(raw);
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  const productId = input.productId ?? null;
  if (productId && !(await ownsProduct(db, userId, productId))) throw new AppError("NOT_FOUND", "Product not found.");
  const label = EXTERNAL_PROVIDERS.companies_house.label;
  try {
    const res = await runConnector(CONNECTORS.companies_house, { companyNumber: input.companyNumber, query: input.query }, { now, deps: opts.deps });
    const out = await saveObservations(db, userId, productId, res.observations);
    const run: ProviderRun = { provider: "companies_house", label, status: out.saved ? "saved" : "unchanged", saved: out.saved, duplicates: out.duplicates, message: out.saved ? "Company record stored." : "No change since the stored record.", code: null, warnings: res.warnings };
    await noteOutcome(db, "companies_house", run, now);
    return { run, observations: null };
  } catch (err) {
    const run = runFromError("companies_house", err);
    await noteOutcome(db, "companies_house", run, now);
    return { run, observations: null };
  }
}

/** Barcode lookup without a product (e.g. from Supplier Match); stored for the user. */
export async function lookupBarcode(userId: string, raw: unknown, opts: { db?: Db; now?: Date; deps?: ExternalHttpDeps } = {}): Promise<ProviderRun> {
  const input = z.object({ barcode: z.string().trim().max(20), productId: uuid.nullish() }).parse(raw);
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  const productId = input.productId ?? null;
  if (productId && !(await ownsProduct(db, userId, productId))) throw new AppError("NOT_FOUND", "Product not found.");
  const label = EXTERNAL_PROVIDERS.open_food_facts.label;
  try {
    const res = await runConnector(CONNECTORS.open_food_facts, { barcode: input.barcode }, { now, deps: opts.deps });
    const out = await saveObservations(db, userId, productId, res.observations);
    const run: ProviderRun = { provider: "open_food_facts", label, status: out.saved ? "saved" : res.observations.length ? "unchanged" : "skipped", saved: out.saved, duplicates: out.duplicates, message: res.observations.length ? (out.saved ? "Product record stored." : "No change since the stored record.") : (res.warnings[0] ?? "Not found."), code: null, warnings: res.warnings };
    await noteOutcome(db, "open_food_facts", run, now);
    return run;
  } catch (err) {
    const run = runFromError("open_food_facts", err);
    await noteOutcome(db, "open_food_facts", run, now);
    return run;
  }
}
