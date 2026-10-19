import "server-only";
import { sameProduct } from "@/lib/domain/product-identity";
import { productFromSupplierCapture } from "@/lib/ingestion/capture-product";
import type { SupplierRecord } from "@/lib/ingestion/types";
import { captureExtrasFor } from "./companion/extras";
import { demoEnvironment, realEvidence } from "@/lib/data-policy";
import { researchReference } from "@/lib/domain/research-reference";
import { buildQueryPlan } from "@/lib/domain/query-builder";
import { isUuid } from "@/lib/validation/ids";
import { and, desc, eq, lt, ne } from "drizzle-orm";
import { getDb, schema, type Db } from "@/lib/db/client";
import { type AmazonMarketplace } from "@/lib/domain/amazon-url";
import { runAnalysis, type AnalysisInput, type AnalysisResult } from "@/lib/domain/analysis";
import type { PricePoint } from "@/lib/domain/price-history";
import { MARKETPLACE_LABELS, type ResearchSettings } from "@/lib/domain/settings";
import { unavailable, type ListingSales, type SourceProduct } from "@/lib/domain/types";
import { productFromManualInput, type ManualProductInput } from "@/lib/providers/amazon/manualProvider";
import { findCandidates } from "@/lib/providers/productMatcher";
import { CompositeSalesProvider } from "@/lib/providers/salesProvider";
import { type ProviderSet } from "@/lib/providers/types";
import { AppError } from "@/lib/api/errors";
import { env } from "@/lib/env";
import { burstLimit, hourlyUsage, recordUsage } from "@/lib/security/rate-limit";
import { evaluateAlerts } from "./alert-service";
import { insertListingSnapshots, upsertListings } from "./listing-repository";
import { getUserContext, providersFor, type UserContext } from "./settings-service";
import { tryRecordProductObservation } from "./intelligence/observation-service";

/**
 * Product analysis service — orchestrates providers, the pure analysis engine
 * and persistence. API routes and background scans both call into here.
 */

export interface Overrides {
  supplierPrice?: number | null;
  targetSalePrice?: number | null;
  shippingCost?: number | null;
  otherCosts?: number | null;
}

export interface AnalyseInput {
  url: string;
  manual?: ManualProductInput;
  overrides?: Overrides;
}

export interface AnalyseOutcome {
  productId: string;
  analysisId: string;
  result: AnalysisResult;
  warnings: string[];
  mode: "demo" | "live";
}

export async function enforceAnalysisQuota(userId: string, kind: "analysis" | "scan" | "seller" = "analysis") {
  const e = env();
  if (!burstLimit(`${kind}:${userId}`, kind === "analysis" ? 6 : 3, kind === "analysis" ? 0.2 : 0.05)) {
    throw new AppError("RATE_LIMITED", "You're going a little fast — wait a few seconds and try again.");
  }
  const limit = kind === "analysis" ? e.RATE_LIMIT_ANALYSES_PER_HOUR : e.RATE_LIMIT_SCANS_PER_HOUR;
  const used = await hourlyUsage(userId, kind);
  if (used >= limit) {
    throw new AppError("RATE_LIMITED", `Hourly limit reached (${limit} ${kind === "analysis" ? "analyses" : "scans"} per hour). This protects your API quota — try again later or raise the limit in your environment settings.`);
  }
}

function cleanOverrides(o: Overrides | undefined | null): Overrides {
  const out: Overrides = {};
  if (!o) return out;
  for (const k of ["supplierPrice", "targetSalePrice", "shippingCost", "otherCosts"] as const) {
    const v = o[k];
    if (v !== null && v !== undefined && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

async function storedProductAsSource(db: Db, userId: string, marketplace: AmazonMarketplace, asin: string, url: string): Promise<SourceProduct | null> {
  const products = await db.select().from(schema.products).where(and(eq(schema.products.userId, userId), eq(schema.products.isDemo, false))).orderBy(desc(schema.products.updatedAt)).limit(2000);
  const matched = products.find((p) => sameProduct(p, asin, url));
  const [analysis] = matched ? await db.select({ result: schema.productAnalysis.result }).from(schema.productAnalysis).where(and(eq(schema.productAnalysis.userId, userId), eq(schema.productAnalysis.productId, matched.id), eq(schema.productAnalysis.isDemo, false))).orderBy(desc(schema.productAnalysis.calculatedAt)).limit(1) : [];
  const previous = analysis ? (analysis.result as AnalysisResult).product : null;
  const observations = await db.select().from(schema.supplierObservations).where(eq(schema.supplierObservations.userId, userId)).orderBy(desc(schema.supplierObservations.observedAt)).limit(2000);
  const observation = observations.find((o) => (matched && o.productId === matched.id) || sameProduct({ asin, sourceProductId: asin, sourceUrl: url }, o.supplierRef, o.productUrl));
  if (!observation || (previous && previous.source !== "unavailable" && Date.parse(previous.checkedAt) >= observation.observedAt.getTime())) return previous;
  const record = { ...observation, kind: "supplier_product", provenance: { source: "supplier_observation", label: "Saved supplier observation", sourceType: "manual", importedAt: observation.observedAt.toISOString(), observedAt: observation.observedAt.toISOString(), confidence: observation.confidence, rawRef: null, historical: true } } as SupplierRecord;
  const source = productFromSupplierCapture(record, observation.observedAt.toISOString(), matched ? await captureExtrasFor(db, userId, matched.id) : {});
  if (matched) { source.sourceMarketplace = matched.sourceMarketplace; source.sourceProductId = matched.sourceProductId; }
  return source;
}

export async function loadPriceHistory(db: Db, productId: string | null): Promise<PricePoint[]> {
  if (!productId) return [];
  const rows = await db
    .select({ price: schema.sourceProductSnapshots.price, capturedAt: schema.sourceProductSnapshots.capturedAt, source: schema.sourceProductSnapshots.dataSource })
    .from(schema.sourceProductSnapshots)
    .where(and(eq(schema.sourceProductSnapshots.productId, productId), demoEnvironment() ? undefined : ne(schema.sourceProductSnapshots.dataSource, "demo")))
    .orderBy(desc(schema.sourceProductSnapshots.capturedAt))
    .limit(500);
  return rows.filter((r) => r.price !== null).map((r) => ({ price: r.price!, capturedAt: r.capturedAt.toISOString(), source: r.source }));
}

async function fetchSourceProduct(
  db: Db,
  ctx: UserContext,
  providers: ProviderSet,
  asin: string,
  marketplace: AmazonMarketplace,
  canonicalUrl: string,
  manual?: ManualProductInput,
): Promise<SourceProduct> {
  if (manual) {
    if (providers.mode === "demo") {
      throw new AppError("VALIDATION", "Manual product entry is for live mode. This explicit fixture environment uses sample products. Use the normal real-evidence environment to analyse your own products.");
    }
    return productFromManualInput(asin, marketplace, manual, canonicalUrl);
  }
  try {
    return await providers.source.getProduct(asin, marketplace);
  } catch {
    const stored = await storedProductAsSource(db, ctx.userId, marketplace, asin, canonicalUrl);
    if (stored) return stored;
    // A link is an identifier, never proof of a title, price, stock or sales.
    return {
      sourceMarketplace: marketplace.code, sourceProductId: asin, asin, url: canonicalUrl,
      title: `Product ${asin} — details unavailable`, brand: null, model: null, mpn: null, gtin: null,
      category: null, imageUrl: null, price: unavailable("Import or capture a supplier price"),
      shipping: unavailable(), currency: marketplace.currency, prime: unavailable(), rating: unavailable(),
      reviewCount: unavailable(), availability: unavailable(), specs: {}, features: [],
      checkedAt: new Date().toISOString(), source: "unavailable",
    };
  }
}

/** Core pipeline shared by single analyses and background scans. */
export async function analyseForUser(ctx: UserContext, input: AnalyseInput, opts: { recordUsage?: boolean } = {}): Promise<AnalyseOutcome> {
  const settings = ctx.settings;
  const parsed = researchReference(input.url, settings.ebayMarketplace);
  if (parsed.marketplace.ebayMarketplace !== settings.ebayMarketplace) {
    throw new AppError(
      "UNSUPPORTED_MARKETPLACE",
      `This is an ${parsed.marketplace.domain} link, but your research marketplace is ${MARKETPLACE_LABELS[settings.ebayMarketplace]}. Paste a link from the matching Amazon site, or change the marketplace in Settings.`,
    );
  }
  const providers = providersFor(ctx);
  const db = await getDb();
  const warnings = [...providers.warnings];

  const stored = providers.mode === "live" ? await storedProductAsSource(db, ctx.userId, parsed.marketplace, parsed.asin, parsed.canonicalUrl) : null;
  // Generic supplier links are resolved only from captures/imports/manual entry, never fetched.
  const sourceProviders = parsed.amazon ? providers : { ...providers, source: { info: { id: "manual", label: "Manual", source: "user" as const, configured: true }, getProduct: async () => { throw new Error("Capture required"); } } };
  const product = stored && stored.source !== "unavailable" && !input.manual
    ? stored : await fetchSourceProduct(db, ctx, sourceProviders, parsed.asin, parsed.marketplace, parsed.canonicalUrl, input.manual);
  if (stored && input.manual) { product.sourceMarketplace = stored.sourceMarketplace; product.sourceProductId = stored.sourceProductId; }
  if (!parsed.amazon && !stored) { product.sourceMarketplace = "SUPPLIER_URL"; product.asin = null; }
  if (product.source === "unavailable") warnings.push("NO DATA YET. This link is saved for research. Capture the public product page, import supplier data, or enter facts manually. Demand and prices remain unavailable.");

  const [existing] = await db
    .select({ id: schema.products.id, overrides: schema.products.overrides })
    .from(schema.products)
    .where(and(and(eq(schema.products.userId, ctx.userId), realEvidence(schema.products.isDemo)), eq(schema.products.sourceMarketplace, product.sourceMarketplace), eq(schema.products.sourceProductId, product.sourceProductId)))
    .limit(1);

  const overrides = { ...cleanOverrides(existing?.overrides as Overrides), ...cleanOverrides(input.overrides) };

  // Marketplace search + matching
  const search = product.source === "unavailable"
    ? { plan: buildQueryPlan({ title: "" }), candidates: [], queriesRun: [], warnings: [] }
    : await findCandidates(product, providers.marketplace);
  warnings.push(...search.warnings);

  // Sales — read BEFORE we store today's snapshots so deltas compare against history.
  const salesProvider = new CompositeSalesProvider(providers.sales);
  const { sales, warnings: salesWarnings } = await salesProvider.getListingSales(search.candidates);
  warnings.push(...salesWarnings);

  const priceHistory = await loadPriceHistory(db, existing?.id ?? null);
  if (product.price.value !== null) priceHistory.push({ capturedAt: product.checkedAt, price: product.price.value, source: product.price.source });

  const result = runAnalysis({
    product,
    queryPlan: search.plan,
    candidates: search.candidates,
    salesByListing: sales,
    priceHistory,
    settings,
    overrides,
    competitorDataFetchedAt: new Date().toISOString(),
  });
  if (!search.candidates.length) {
    result.notes.unshift("Marketplace competition is UNAVAILABLE from this search. This does not mean there are no competitors. Import Product Research or capture public listings.");
  }

  const saved = await persistAnalysis(db, ctx.userId, product, result, { overrides: input.overrides ? overrides : undefined, sales, settings });
  if (opts.recordUsage !== false) await recordUsage(ctx.userId, "analysis");
  return { productId: saved.productId, analysisId: saved.analysisId, result, warnings: [...new Set(warnings)], mode: providers.mode };
}

export async function analyseProduct(userId: string, input: AnalyseInput): Promise<AnalyseOutcome> {
  await enforceAnalysisQuota(userId, "analysis");
  const ctx = await getUserContext(userId);
  return analyseForUser(ctx, input);
}

export async function persistAnalysis(
  db: Db,
  userId: string,
  product: SourceProduct,
  result: AnalysisResult,
  opts: { overrides?: Overrides; sales: Map<string, ListingSales>; settings?: ResearchSettings },
): Promise<{ productId: string; analysisId: string }> {
  const isDemo = product.source === "demo";
  const now = new Date();
  const values = {
    userId,
    sourceMarketplace: product.sourceMarketplace,
    sourceUrl: product.url,
    sourceProductId: product.sourceProductId,
    asin: product.asin,
    title: product.title,
    brand: product.brand,
    model: product.model,
    mpn: product.mpn,
    gtin: product.gtin,
    category: product.category,
    imageUrl: product.imageUrl,
    specs: product.specs,
    features: product.features,
    dataSource: product.source,
    isDemo,
    updatedAt: now,
    ...(opts.overrides ? { overrides: opts.overrides } : {}),
  };
  const [p] = await db
    .insert(schema.products)
    .values(values)
    .onConflictDoUpdate({ target: [schema.products.userId, schema.products.sourceMarketplace, schema.products.sourceProductId], set: values })
    .returning({ id: schema.products.id });

  // previous analysis (for alert comparisons)
  const [previous] = await db
    .select({ result: schema.productAnalysis.result })
    .from(schema.productAnalysis)
    .where(eq(schema.productAnalysis.productId, p.id))
    .orderBy(desc(schema.productAnalysis.calculatedAt))
    .limit(1);

  await db.insert(schema.sourceProductSnapshots).values({
    productId: p.id,
    price: product.price.value,
    shipping: product.shipping.value,
    currency: product.currency,
    availability: product.availability.value,
    rating: product.rating.value,
    reviewCount: product.reviewCount.value,
    dataSource: product.price.source === "unavailable" ? product.source : product.price.source,
    capturedAt: new Date(product.checkedAt),
  });

  const listings = result.listings.map((l) => l.listing);
  const ids = await upsertListings(db, listings);
  await insertListingSnapshots(db, listings, ids);

  // store official / imported sold data we received (demo sales stay in the result JSON only)
  const salesRows = [...opts.sales.values()]
    .filter((s) => s.source === "ebay_insights" && ids.has(s.listingId))
    .flatMap((s) =>
      Object.entries(s.windows)
        .filter(([, qty]) => typeof qty === "number" && qty >= 0) // missing ≠ zero
        .map(([w, qty]) => ({
          listingUuid: ids.get(s.listingId)!,
          soldQuantity: qty as number,
          periodStart: new Date(now.getTime() - Number(w) * 86_400_000),
          periodEnd: now,
          windowDays: Number(w),
          lastSoldAt: s.lastSoldAt ? new Date(s.lastSoldAt) : null,
          dataSource: s.source,
          method: s.method,
          confidence: s.confidence,
        })),
    );
  if (salesRows.length) await db.insert(schema.salesObservations).values(salesRows);

  // matches
  for (const l of result.listings) {
    const uuid = ids.get(l.listing.listingId);
    if (!uuid) continue;
    const row = {
      productId: p.id,
      listingUuid: uuid,
      matchConfidence: l.match.score,
      band: l.match.band,
      role: l.role,
      details: { matched: l.match.matched, differences: l.match.differences },
      analysedAt: now,
    };
    await db.insert(schema.productListingMatches).values(row).onConflictDoUpdate({ target: [schema.productListingMatches.productId, schema.productListingMatches.listingUuid], set: row });
  }

  const [a] = await db
    .insert(schema.productAnalysis)
    .values({ productId: p.id, userId, ...analysisColumns(result), calculatedAt: now })
    .returning({ id: schema.productAnalysis.id });

  await evaluateAlerts(db, userId, p.id, result, (previous?.result as AnalysisResult | undefined) ?? null);
  // Commerce Intelligence: record what we observed + detect signals vs the previous observation.
  await tryRecordProductObservation(db, { userId, productId: p.id, analysisId: a.id, result, settings: opts.settings });
  return { productId: p.id, analysisId: a.id };
}

export function analysisColumns(result: AnalysisResult) {
  return {
    demandScore: result.scores.demand.score,
    competitionScore: result.scores.competition.score,
    profitScore: result.scores.profit.score,
    riskScore: result.scores.risk.score,
    opportunityScore: result.opportunity,
    verdict: result.verdict.code,
    dataConfidence: result.dataConfidence.score,
    matchConfidence: result.matchConfidence,
    sales7d: result.sales.windows[7].value,
    sales30d: result.sales.windows[30].value,
    salesSource: result.sales.source,
    competitorCount: result.competition.matchedListings,
    uniqueSellers: result.competition.uniqueSellers,
    medianPrice: result.competition.medianPrice,
    sourcePrice: result.profit.supplierPrice.value,
    estimatedProfit: result.profit.result?.profit ?? null,
    estimatedMargin: result.profit.result?.marginPct ?? null,
    isDemo: result.isDemo,
    result,
  };
}

/**
 * Re-score the latest analysis with the user's own numbers (supplier price,
 * target price, costs) without calling any API. Saves the overrides on the
 * product so future refreshes keep using them.
 */
export async function rescoreProduct(userId: string, productId: string, overridesIn: Overrides) {
  const db = await getDb();
  const ctx = await getUserContext(userId);
  const [p] = await db.select().from(schema.products).where(and(eq(schema.products.id, productId), and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)))).limit(1);
  if (!p) throw new AppError("NOT_FOUND", "Product not found.");
  const [latest] = await db
    .select()
    .from(schema.productAnalysis)
    .where(and(eq(schema.productAnalysis.productId, productId), realEvidence(schema.productAnalysis.isDemo)))
    .orderBy(desc(schema.productAnalysis.calculatedAt))
    .limit(1);
  if (!latest) throw new AppError("NOT_FOUND", "This product hasn't been analysed yet.");
  const overrides = cleanOverrides(overridesIn);
  const result = rerun(latest.result as AnalysisResult, ctx.settings, overrides, await loadPriceHistory(db, productId));
  await db.update(schema.products).set({ overrides, updatedAt: new Date() }).where(eq(schema.products.id, productId));
  await db.update(schema.productAnalysis).set(analysisColumns(result)).where(eq(schema.productAnalysis.id, latest.id));
  // A changed cost assumption is a new observation; preserve the earlier monitoring snapshot.
  const { recordImportObservation } = await import("./intelligence/observation-service");
  try {
    await recordImportObservation(db, { userId, productId, importId: null, settings: ctx.settings });
  } catch {
    // The saved analysis remains usable if auxiliary history cannot be recorded.
    console.warn(JSON.stringify({ event: "monitoring-record-failed" }));
  }
  return { analysisId: latest.id, result };
}

export function rerun(stored: AnalysisResult, settings: ResearchSettings, overrides: Overrides, priceHistory: PricePoint[]): AnalysisResult {
  const salesByListing = new Map<string, ListingSales>();
  stored.listings.forEach((l) => {
    if (l.sales) salesByListing.set(l.listing.listingId, l.sales);
  });
  const input: AnalysisInput = {
    product: stored.product,
    queryPlan: stored.queryPlan,
    candidates: stored.listings.map((l) => l.listing),
    salesByListing,
    priceHistory,
    settings,
    overrides,
    competitorDataFetchedAt: stored.calculatedAt,
    now: new Date(),
  };
  const result = runAnalysis(input);
  result.calculatedAt = stored.calculatedAt; // the market data is still from the original fetch
  result.notes = [...new Set([...stored.notes.filter((n) => !result.notes.includes(n)), ...result.notes])];
  return result;
}

/** Cheap ownership check (used by the product page layout so other users get a real 404). */
export async function userOwnsProduct(userId: string, productId: string): Promise<boolean> {
  if (!isUuid(productId)) return false;
  const db = await getDb();
  const [row] = await db.select({ id: schema.products.id }).from(schema.products).where(and(eq(schema.products.id, productId), and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)))).limit(1);
  return Boolean(row);
}

export async function getProductDetail(userId: string, productId: string, analysisId?: string | null) {
  if (!isUuid(productId)) return null;
  const db = await getDb();
  // One round trip: every read below is keyed by this product (and owner); nothing is returned
  // unless the ownership check finds the product.
  const [[product], history, [latest], priceHistory, [watch], alertRows] = await Promise.all([
    db.select().from(schema.products).where(and(eq(schema.products.id, productId), and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)))).limit(1),
    db
      .select({
        id: schema.productAnalysis.id,
        opportunityScore: schema.productAnalysis.opportunityScore,
        verdict: schema.productAnalysis.verdict,
        sourcePrice: schema.productAnalysis.sourcePrice,
        competitorCount: schema.productAnalysis.competitorCount,
        sales30d: schema.productAnalysis.sales30d,
        calculatedAt: schema.productAnalysis.calculatedAt,
      })
      .from(schema.productAnalysis)
      .where(and(eq(schema.productAnalysis.productId, productId), eq(schema.productAnalysis.userId, userId), realEvidence(schema.productAnalysis.isDemo)))
      .orderBy(desc(schema.productAnalysis.calculatedAt))
      .limit(50),
    db.select().from(schema.productAnalysis).where(and(eq(schema.productAnalysis.productId, productId), eq(schema.productAnalysis.userId, userId), realEvidence(schema.productAnalysis.isDemo))).orderBy(desc(schema.productAnalysis.calculatedAt)).limit(1),
    loadPriceHistory(db, productId),
    db.select().from(schema.watchlists).where(and(eq(schema.watchlists.userId, userId), eq(schema.watchlists.productId, productId))).limit(1),
    db.select().from(schema.alerts).where(and(eq(schema.alerts.userId, userId), eq(schema.alerts.productId, productId))),
  ]);
  if (!product) return null;
  const targetId = analysisId && history.some((h) => h.id === analysisId) ? analysisId : history[0]?.id;
  if (!targetId) return { product, analysis: null, result: null, history, priceHistory: [], watch: null, alerts: [] };
  // an older analysis is read only when the user asked for it
  const analysis = latest && latest.id === targetId ? latest : (await db.select().from(schema.productAnalysis).where(and(eq(schema.productAnalysis.id, targetId), eq(schema.productAnalysis.userId, userId))).limit(1))[0];
  return {
    product,
    analysis,
    result: analysis.result as AnalysisResult,
    history,
    priceHistory: priceHistory.reverse(),
    watch: watch ?? null,
    alerts: alertRows,
    isLatest: targetId === history[0]?.id,
  };
}

/** Re-analyse a saved product (watchlist refresh). */
export async function refreshProduct(userId: string, productId: string): Promise<AnalyseOutcome> {
  const db = await getDb();
  const [p] = await db.select().from(schema.products).where(and(eq(schema.products.id, productId), and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)))).limit(1);
  if (!p) throw new AppError("NOT_FOUND", "Product not found.");
  return analyseProduct(userId, { url: p.sourceUrl });
}

export async function previousAnalysis(db: Db, productId: string, before: Date) {
  const [row] = await db
    .select()
    .from(schema.productAnalysis)
    .where(and(eq(schema.productAnalysis.productId, productId), lt(schema.productAnalysis.calculatedAt, before)))
    .orderBy(desc(schema.productAnalysis.calculatedAt))
    .limit(1);
  return row ?? null;
}
