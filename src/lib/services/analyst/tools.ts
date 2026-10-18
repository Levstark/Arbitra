import "server-only";
import { realEvidence } from "@/lib/data-policy";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, type Db } from "@/lib/db/client";
import type { AnalysisResult } from "@/lib/domain/analysis";
import type { ResearchSettings } from "@/lib/domain/settings";
import { isUuid } from "@/lib/validation/ids";
import { AppError } from "@/lib/api/errors";
import { sellersBecomingStronger } from "@/lib/intelligence/analyst";
import { analyseBehaviour } from "@/lib/intelligence/behavioural";
import { factsFromAnalysis, marketContextFromAnalysis } from "@/lib/intelligence/context";
import { CREATIVE_NOTES, creativePrompts } from "@/lib/intelligence/creative";
import { draftFromGenerated, generateListing, scoreTitle } from "@/lib/intelligence/listing-studio";
import { buildMarketPulse } from "@/lib/intelligence/market-pulse";
import { evaluateSeasonalWindow, productSeasonality, seasonalWindows, ukSeasonalCalendar, type SeasonalView, type SeasonalWindow } from "@/lib/intelligence/seasonal";
import { ukTrustGuidance } from "@/lib/intelligence/uk-trust";
import { emptyAnalystData, type AnalystData, type CaptureBrief, type CreativeBrief, type ListingBrief, type SellerBrief } from "@/lib/analyst/data";
import { dossierEvidence, type ProductDossier } from "@/lib/analyst/dossier";
import type { AnalystPlan, AnalystToolId, CatalogProduct, CatalogSeller } from "@/lib/analyst/planner";
import { ANALYST_TOOL_IDS } from "@/lib/analyst/planner";
import { EvidencePool } from "@/lib/analyst/provenance";
import type { EvidenceRef } from "@/lib/analyst/types";
import { listCaptures } from "../companion/capture-service";
import { loadImportedEvidence } from "../ingestion/evidence-service";
import { getOwnBusiness } from "../ingestion/import-service";
import { compareKnownSellers, getPulseItems, getSellerIntelligence, listKnownSellers } from "../intelligence/intelligence-service";
import { loadSignals, loadUserSettings } from "../intelligence/observation-service";
import { sellerSeries } from "../intelligence/analyst-service";
import { buildDossiers, type DossierBundle } from "./dossier-service";
import { loadExternalBrief } from "../external/observation-service";
import { addExternalEvidence } from "@/lib/external/evidence";
import { OPPORTUNITY_LABELS, SOURCE_KIND_LABELS } from "@/lib/opportunity/labels";
import type { RadarResult } from "@/lib/opportunity/radar";
import type { RadarBrief } from "@/lib/analyst/data";
import { getOpportunityRadar } from "../opportunity/radar-service";

/** The radar as the analyst sees it: facts and labels only, nothing the radar didn't establish. */
function radarBrief(r: RadarResult, limit: number): RadarBrief {
  return {
    counts: r.counts,
    weakHidden: r.weakHidden,
    items: r.candidates.slice(0, limit).map((c) => ({
      id: c.id,
      title: c.title,
      label: c.label,
      labelText: OPPORTUNITY_LABELS[c.label],
      decision: c.decision,
      why: c.why,
      productId: c.productId,
      href: c.href,
      sources: [...new Set(c.sources.map((s) => SOURCE_KIND_LABELS[s.kind]))],
      latestAt: c.latestAt,
      demand: c.demand && c.demand.soldIn30 !== null && ((c.demand.soldObserved ?? 0) > 0 || c.demand.scope === "search_level") ? `${c.demand.atLeast ? "at least " : ""}${c.demand.soldIn30} sales / 30 days (${c.demand.scope === "product_search" ? "matched to your product" : c.demand.scope === "broad_search" ? "in an eBay search you captured" : c.demand.scope === "one_seller" ? "one seller only" : "search-level, not this exact item"})` : null,
      soldPrice: c.soldPrice?.value ?? null,
      supplierPrice: c.supplier?.price ?? null,
      profit: c.product?.netProfit ?? c.profit?.net ?? null,
      profitExcludes: [!c.product && c.profit?.excludesSupplierDelivery ? "supplier delivery" : null, (c.product ? c.product.excludesPostage : c.profit?.excludesPostage) ? "your postage" : null].filter((x): x is string => Boolean(x)),
    })),
  };
}

/**
 * The analyst's structured tools. Each REUSES an existing service or engine (dossiers →
 * opportunity/classification/profit/seasonal engines, Market Pulse, seller intelligence,
 * evidence loaders, own-business intelligence, Listing Studio, behavioural, UK trust, Creative
 * Studio, signals). They return data + evidence with provenance — never generated prose.
 * Every query is scoped to the signed-in user.
 */

export interface ToolContext {
  userId: string;
  db: Db;
  now: Date;
  settings: ResearchSettings;
}

const uuid = z.string().refine(isUuid, "Expected an id");
const productIds = z.array(uuid).min(1).max(10);

export const ANALYST_TOOL_CATALOGUE: Record<AnalystToolId, { description: string; input: z.ZodType }> = {
  getProductIntelligence: { description: "Case file for one or more of the user's products: opportunity and the six scores, Sell/Avoid classification, prices, evidence, seasonal fit, product checks, signals and history — with provenance.", input: z.object({ productIds }) },
  compareProducts: { description: "Side-by-side case files for 2–6 of the user's products.", input: z.object({ productIds: z.array(uuid).min(2).max(6) }) },
  getSellerIntelligence: { description: "Seller dossier (strength, threat, pricing, postage, activity, overlap, performance) for a seller in the user's research.", input: z.object({ sellerKey: uuid }) },
  compareSellers: { description: "Compare 2–6 sellers from the user's research.", input: z.object({ sellerKeys: z.array(uuid).min(2).max(6) }) },
  getMarketPulse: { description: "Market Pulse sections (emerging, high opportunity, momentum, competition cooling, margin expansion, watch, threat) over the user's own products.", input: z.object({}).default({}) },
  getSeasonalOpportunities: { description: "UK seasonal windows for a period, optionally specific events (timing guidance, never demand).", input: z.object({ view: z.enum(["NOW", "NEXT_30", "NEXT_60", "NEXT_90"]).optional(), eventIds: z.array(z.string().max(40)).max(5).optional() }).default({}) },
  getProfitAnalysis: { description: "Profit Intelligence for a product: supplier price, selling-price basis (sold vs asking), net / risk-adjusted profit, margin, ROI, break-even and minimum viable price.", input: z.object({ productId: uuid }) },
  getProductRisks: { description: "Classification concerns and product checks (safety/compliance, IP/VeRO, returns, shipping, differentiation) for a product.", input: z.object({ productId: uuid }) },
  getReviewIntelligence: { description: "Review strength and recurring complaints captured with the Browser Companion (themes may be INFERRED from excerpts).", input: z.object({ productId: uuid.optional() }).default({}) },
  getListingPsychology: { description: "Listing Studio + behavioural + UK trust analysis for a product (your Seller Hub title when linked, otherwise the listing generated from product facts).", input: z.object({ productId: uuid }) },
  getCreativeRecommendations: { description: "Creative Studio shot concepts built from the product's own facts.", input: z.object({ productId: uuid }) },
  getOwnBusinessPerformance: { description: "OWN STORE VERIFIED DATA from the user's Seller Hub imports (historical, not live).", input: z.object({}).default({}) },
  getHistoricalChanges: { description: "What changed between the two latest stored observations of a product, and the signals between them.", input: z.object({ productId: uuid }) },
  getBrowserEvidence: { description: "Browser Companion captures (DIRECTLY OBSERVED / USER SUPPLIED), optionally for one product.", input: z.object({ productId: uuid.optional(), limit: z.number().int().min(1).max(100).optional() }).default({}) },
  getImportedEvidence: { description: "Imported evidence for a product: eBay Product Research (user supplied), supplier captures, Google Trends, own sales, reviews and viewed listings.", input: z.object({ productId: uuid }) },
  getWatchlist: { description: "The user's watchlist.", input: z.object({}).default({}) },
  searchProducts: { description: "Find the user's analysed products by title words.", input: z.object({ query: z.string().max(200).optional(), limit: z.number().int().min(1).max(100).optional() }).default({}) },
  searchSellers: { description: "Sellers that appear in the user's research.", input: z.object({ query: z.string().max(100).optional() }).default({}) },
  getSignals: { description: "Signals detected from the user's stored observations (optionally one product, last N days).", input: z.object({ productId: uuid.optional(), sinceDays: z.number().int().min(1).max(365).optional() }).default({}) },
  getExternalEvidence: { description: "Your STORED external observations for products (YouTube social interest, GDELT news attention, Companies House register, reference FX rates, Open Food Facts) — context with provenance; never sales or demand. Reads stored data only; never calls a provider.", input: z.object({ productIds: z.array(uuid).max(10).optional() }).default({}) },
  getOpportunityRadar: { description: "Opportunity Radar: candidate products found in the user's OWN captures and imports (eBay searches, sellers' pages, supplier pages, Product Research), deduplicated and ranked as STRONG OPPORTUNITY / PROMISING / WATCH / NEEDS RESEARCH, each tied to SELL / WATCH / AVOID / RESEARCH REQUIRED. Reads stored data only.", input: z.object({ limit: z.number().int().min(1).max(50).optional() }).default({}) },
};

export function describeNewAnalystTools() {
  return ANALYST_TOOL_IDS.map((name) => ({ name, description: ANALYST_TOOL_CATALOGUE[name].description, inputSchema: z.toJSONSchema(ANALYST_TOOL_CATALOGUE[name].input) }));
}

// ---------------------------------------------------------------------------
// Catalogue (what the planner can resolve names against)
// ---------------------------------------------------------------------------

export async function loadCatalog(db: Db, userId: string, now: Date): Promise<{ products: Array<CatalogProduct & { isDemo: boolean; opportunity: number | null; analysedAt: string }>; sellers: Array<CatalogSeller & { productsOverlapping: number; isDemo: boolean }> }> {
  const latestQuery = db
    .selectDistinctOn([schema.productAnalysis.productId], { productId: schema.productAnalysis.productId, calculatedAt: schema.productAnalysis.calculatedAt, isDemo: schema.productAnalysis.isDemo, opportunity: schema.productAnalysis.opportunityScore, title: schema.products.title, category: schema.products.category, sourceProductId: schema.products.sourceProductId })
    .from(schema.productAnalysis)
    .innerJoin(schema.products, eq(schema.productAnalysis.productId, schema.products.id))
    .where(and(and(eq(schema.productAnalysis.userId, userId), realEvidence(schema.productAnalysis.isDemo)), and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo))))
    .orderBy(schema.productAnalysis.productId, desc(schema.productAnalysis.calculatedAt), desc(schema.productAnalysis.id)).as("latest_analysis");
  // products and known sellers are independent reads
  const [rows, known] = await Promise.all([db.select().from(latestQuery).orderBy(desc(latestQuery.calculatedAt)).limit(3000), listKnownSellers(userId, db)]);
  const seen = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!seen.has(r.productId)) seen.set(r.productId, r);
  const products = [...seen.values()].slice(0, 500).map((r) => ({
    productId: r.productId,
    title: r.title,
    sourceProductId: r.sourceProductId,
    category: r.category,
    isDemo: r.isDemo,
    opportunity: r.opportunity,
    analysedAt: r.calculatedAt.toISOString(),
    seasonalEventIds: productSeasonality({ title: r.title, category: r.category }, now).filter((m) => m.relevance >= 40).map((m) => m.eventId),
  }));
  const sellers = known.slice(0, 300).map((s) => ({ sellerKey: s.sellerKey, username: s.username, productsOverlapping: s.productsOverlapping, isDemo: s.isDemo }));
  return { products, sellers };
}

// ---------------------------------------------------------------------------
// Builders reused by the tools and the engine
// ---------------------------------------------------------------------------

export function seasonalFor(now: Date, view: SeasonalView, eventIds: string[] = []): SeasonalWindow[] {
  const out = [...seasonalWindows(now, view)];
  for (const id of eventIds) {
    if (out.some((w) => w.eventId === id && w.phase !== "closed")) continue;
    const y = now.getUTCFullYear();
    const next = [...ukSeasonalCalendar(y), ...ukSeasonalCalendar(y + 1)]
      .filter((e) => e.eventId === id)
      .map((e) => evaluateSeasonalWindow(e, now))
      .find((w): w is SeasonalWindow => Boolean(w && w.phase !== "closed"));
    if (next) out.push(next);
  }
  return out.filter((w, i, arr) => arr.findIndex((x) => x.eventId === w.eventId && x.sellingStart === w.sellingStart) === i);
}

export function listingBriefFor(d: ProductDossier, result: AnalysisResult, settings: ResearchSettings): ListingBrief {
  const facts = factsFromAnalysis(result);
  const market = marketContextFromAnalysis(result, settings);
  const generated = generateListing(facts, market);
  const draft = { ...draftFromGenerated(generated, facts, market), currency: settings.currency };
  const own = d.ownListing?.title?.trim() || null;
  if (own) {
    draft.title = own;
    if (d.ownListing?.price != null) draft.price = d.ownListing.price;
  }
  const scored = own ? generateListing(facts, market, draft) : generated;
  const behaviour = analyseBehaviour(draft, market);
  const trust = ukTrustGuidance(draft, facts);
  const title = scoreTitle(draft.title, facts, market);
  const titles = [generated.titles.balanced, generated.titles.searchFocused, generated.titles.conversionFocused];
  return {
    productId: d.productId,
    basis: own ? "own_listing_title" : "generated",
    analysedTitle: draft.title,
    ownTitle: own,
    ownTitleObservedAt: d.ownListing?.observedAt ?? null,
    titleScore: { score: title.score, summary: title.summary, reasons: title.reasons.map((r) => ({ label: r.label, detail: r.detail, impact: r.impact })) },
    suggestedTitles: titles.filter((t) => t.text !== draft.title).map((t) => ({ text: t.text, style: t.style, rationale: t.rationale, score: t.score.score })),
    marketTerms: generated.marketTerms.map((t) => ({ term: t.term, sharePct: Math.round(t.share * 100), supported: t.supported, inTitle: own ? draft.title.toLowerCase().includes(t.term.toLowerCase()) : t.inTitle })),
    description: {
      placeholders: scored.description.placeholders,
      missingSpecifics: scored.itemSpecifics.filter((s) => s.origin === "missing").map((s) => s.name),
      warnings: scored.warnings,
      completeness: { score: scored.scores.completeness.score, summary: scored.scores.completeness.summary },
      readability: { score: scored.scores.readability.score, summary: scored.scores.readability.summary },
    },
    psychology: {
      score: behaviour.conversionPsychology.score,
      summary: behaviour.conversionPsychology.summary,
      weakest: behaviour.subScores.filter((s) => s.score !== null).sort((a, b) => (a.score ?? 0) - (b.score ?? 0)).slice(0, 3).map((s) => ({ label: s.label, score: s.score, summary: s.summary })),
      recommendations: behaviour.recommendations.map((r) => ({ title: r.title, detail: r.detail, priority: r.priority })),
      warnings: behaviour.warnings,
      disclaimer: behaviour.disclaimer,
    },
    searchVisibility: { score: behaviour.searchVisibility.score, summary: behaviour.searchVisibility.summary },
    trust: { score: trust.score.score, summary: trust.score.summary, missing: trust.recommendations.filter((r) => r.status === "missing").map((r) => ({ title: r.title, detail: r.detail, priority: r.priority })), warnings: trust.warnings },
    competitorCount: market.competitorCount,
    isDemo: result.isDemo,
  };
}

export function creativeBriefFor(productId: string, result: AnalysisResult): CreativeBrief {
  const facts = factsFromAnalysis(result);
  return {
    productId,
    prompts: creativePrompts(facts).map((p) => ({ shot: p.shot, title: p.title, prompt: p.prompt, negativePrompt: p.negativePrompt, notes: p.notes })),
    notes: [...CREATIVE_NOTES],
    facts: { brand: facts.brand, colour: facts.colour, size: facts.size, material: facts.material, featureCount: facts.features.length, source: facts.source },
  };
}

async function ownStoreExtras(ctx: ToolContext): Promise<AnalystData["ownStoreExtras"]> {
  const [sales, listings] = await Promise.all([
    ctx.db.select({ postage: schema.ownSales.postageCharged }).from(schema.ownSales).where(eq(schema.ownSales.userId, ctx.userId)).limit(50_000),
    ctx.db.select({ itemId: schema.ownListingSnapshots.itemId, status: schema.ownListingSnapshots.status, observedAt: schema.ownListingSnapshots.observedAt }).from(schema.ownListingSnapshots).where(eq(schema.ownListingSnapshots.userId, ctx.userId)).orderBy(desc(schema.ownListingSnapshots.observedAt)).limit(20_000),
  ]);
  const known = sales.filter((s) => s.postage !== null);
  const latestBy = new Map<string, (typeof listings)[number]>();
  for (const l of listings) if (!latestBy.has(l.itemId)) latestBy.set(l.itemId, l);
  const active = [...latestBy.values()].filter((l) => !l.status || /active|live/i.test(l.status));
  return {
    freePostageSharePct: known.length ? (known.filter((s) => s.postage === 0).length / known.length) * 100 : null,
    ordersWithPostageKnown: known.length,
    activeListings: listings.length ? active.length : null,
    latestListingReportAt: listings[0]?.observedAt.toISOString() ?? null,
  };
}

function capturesView(rows: Awaited<ReturnType<typeof listCaptures>>): CaptureBrief[] {
  return rows.map((r) => ({ id: r.id, productId: r.productId, sourceDomain: r.sourceDomain, pageType: r.pageType, adapter: r.adapter, provenanceCategory: r.provenanceCategory, capturedAt: r.capturedAt, status: r.status, confidence: r.confidence, unavailable: r.unavailable }));
}

// ---------------------------------------------------------------------------
// Engine data gathering (runs only the tools the plan selected)
// ---------------------------------------------------------------------------

const PORTFOLIO_INTENTS = new Set(["TOP_OPPORTUNITIES", "AVOID_LIST", "MOMENTUM_UP", "MOMENTUM_DOWN", "SEASONAL", "DEMAND_VS_COMPETITION", "MARGIN_VS_RISK", "SUPPLIER_CHANGES", "REVIEW_PAIN_POINTS", "NEEDS_RESEARCH", "INVESTIGATE_TODAY", "THREATS"]);
export const PORTFOLIO_LIMIT = 60;

export async function gatherAnalystData(ctx: ToolContext, plan: AnalystPlan, catalog: Awaited<ReturnType<typeof loadCatalog>>): Promise<AnalystData> {
  const data = emptyAnalystData(ctx.now, ctx.settings.currency);
  data.minMarginPct = ctx.settings.minMarginPct;
  data.minProfit = ctx.settings.minProfit;
  data.catalogProducts = catalog.products.map((p) => ({ productId: p.productId, title: p.title, isDemo: p.isDemo, opportunity: p.opportunity, analysedAt: p.analysedAt }));
  data.catalogSellers = catalog.sellers;
  data.portfolioSize = catalog.products.length;
  const tools = new Set(plan.tools);
  const time = async <T,>(tool: string, fn: () => Promise<T>, describe: (v: T) => string): Promise<T | null> => {
    const t0 = Date.now();
    try {
      const v = await fn();
      data.toolRuns.push({ tool, ok: true, note: `${describe(v)} · ${Date.now() - t0} ms` });
      return v;
    } catch (err) {
      data.toolRuns.push({ tool, ok: false, note: err instanceof Error ? err.message.slice(0, 160) : "failed" });
      return null;
    }
  };
  const blocked = plan.needs.product || plan.needs.products2 || plan.needs.seller || plan.needs.sellers2 || plan.intent === "HELP";
  if (blocked) return data;

  // ---- product case files (shared by every product tool) ----
  const productTools = plan.tools.filter((t) => ["getProductIntelligence", "compareProducts", "getProfitAnalysis", "getProductRisks", "getReviewIntelligence", "getHistoricalChanges", "getImportedEvidence", "getBrowserEvidence", "getSignals", "getListingPsychology", "getCreativeRecommendations", "searchProducts", "getMarketPulse"].includes(t));
  let bundle: DossierBundle | null = null;
  const portfolio = PORTFOLIO_INTENTS.has(plan.intent);
  if (productTools.length && (portfolio || plan.productIds.length)) {
    const label = portfolio ? (tools.has("searchProducts") ? "searchProducts" : "getMarketPulse") : tools.has("compareProducts") ? "compareProducts" : "getProductIntelligence";
    bundle = await time(label, () => buildDossiers(ctx.db, ctx.userId, { productIds: portfolio ? null : plan.productIds, limit: portfolio ? PORTFOLIO_LIMIT : 10, now: ctx.now }), (b) => `${b.dossiers.length} product case file${b.dossiers.length === 1 ? "" : "s"} (of ${b.total})`);
    if (bundle) {
      data.dossiers = bundle.dossiers;
      // the case files carry these tools' outputs; record them as run
      for (const t of productTools) if (t !== label && !["getListingPsychology", "getCreativeRecommendations", "getBrowserEvidence"].includes(t)) data.toolRuns.push({ tool: t, ok: true, note: "from the product case files" });
    }
  }
  if (bundle && tools.has("getListingPsychology")) {
    await time("getListingPsychology", async () => {
      data.listings = data.dossiers.filter((d) => bundle!.results.has(d.productId)).slice(0, 3).map((d) => listingBriefFor(d, bundle!.results.get(d.productId)!, ctx.settings));
      return data.listings.length;
    }, (n) => `${n} listing analysis`);
  }
  if (bundle && tools.has("getCreativeRecommendations")) {
    await time("getCreativeRecommendations", async () => {
      data.creative = data.dossiers.slice(0, 3).map((d) => creativeBriefFor(d.productId, bundle!.results.get(d.productId)!));
      return data.creative.length;
    }, (n) => `${n} shot list${n === 1 ? "" : "s"}`);
  }
  if (tools.has("getBrowserEvidence")) {
    await time("getBrowserEvidence", async () => {
      const rows = await listCaptures(ctx.userId, { limit: 50, ...(plan.productIds[0] && !portfolio ? { productId: plan.productIds[0] } : {}) }, ctx.db);
      data.captures = capturesView(rows);
      return data.captures.length;
    }, (n) => `${n} capture${n === 1 ? "" : "s"}`);
  }
  if (tools.has("getSeasonalOpportunities")) {
    await time("getSeasonalOpportunities", async () => {
      const view = plan.seasonal?.view ?? "NEXT_30";
      data.seasonal = { view, windows: seasonalFor(ctx.now, view, plan.seasonal?.eventIds ?? []) };
      return data.seasonal.windows.length;
    }, (n) => `${n} seasonal window${n === 1 ? "" : "s"}`);
  }
  if (tools.has("getWatchlist")) {
    await time("getWatchlist", async () => {
      const rows = await ctx.db.select({ productId: schema.watchlists.productId, title: schema.products.title }).from(schema.watchlists).innerJoin(schema.products, eq(schema.watchlists.productId, schema.products.id)).where(and(eq(schema.watchlists.userId, ctx.userId), and(eq(schema.products.userId, ctx.userId), realEvidence(schema.products.isDemo))));
      data.watchlist = rows;
      return rows.length;
    }, (n) => `${n} watched product${n === 1 ? "" : "s"}`);
  }
  if (tools.has("getOwnBusinessPerformance")) {
    await time("getOwnBusinessPerformance", async () => {
      data.ownBusiness = await getOwnBusiness(ctx.userId, ctx.db, ctx.now);
      data.ownStoreExtras = data.ownBusiness.hasData ? await ownStoreExtras(ctx) : null;
      return data.ownBusiness.hasData;
    }, (has) => (has ? "own-store data loaded" : "no own-store data imported"));
  }
  if (tools.has("getExternalEvidence")) {
    await time("getExternalEvidence", async () => {
      const ids = data.dossiers.length ? data.dossiers.map((d) => d.productId) : plan.productIds;
      data.external = await loadExternalBrief(ctx.db, ctx.userId, ids, ctx.now, { includeGlobal: true });
      return data.external.items.length;
    }, (n) => `${n} stored external observation${n === 1 ? "" : "s"} (no provider called)`);
  }
  if (tools.has("getOpportunityRadar")) {
    await time("getOpportunityRadar", async () => {
      data.radar = radarBrief(await getOpportunityRadar(ctx.userId, { now: ctx.now, db: ctx.db }), 20);
      return data.radar.items.length;
    }, (n) => `${n} radar candidate${n === 1 ? "" : "s"} from your captures`);
  }
  // ---- sellers ----
  if (tools.has("getSellerIntelligence") && plan.sellerKeys.length) {
    await time("getSellerIntelligence", async () => {
      const out: SellerBrief[] = [];
      for (const k of plan.sellerKeys.slice(0, 3)) {
        const s = await getSellerIntelligence(ctx.userId, k, ctx.db, ctx.now);
        if (s) out.push({ dossier: s.dossier, performance: s.performance, currency: s.currency });
      }
      data.sellers = out;
      return out.length;
    }, (n) => `${n} seller dossier${n === 1 ? "" : "s"}`);
  }
  if (tools.has("compareSellers") && plan.sellerKeys.length >= 2) {
    await time("compareSellers", async () => {
      const out: SellerBrief[] = [];
      for (const k of plan.sellerKeys.slice(0, 6)) {
        const s = await getSellerIntelligence(ctx.userId, k, ctx.db, ctx.now);
        if (s) out.push({ dossier: s.dossier, performance: s.performance, currency: s.currency });
      }
      data.sellers = out;
      data.sellerComparison = (await compareKnownSellers(ctx.userId, plan.sellerKeys, ctx.now))?.comparison ?? null;
      return out.length;
    }, (n) => `${n} sellers compared`);
  }
  if (tools.has("searchSellers") && plan.intent === "THREATS") {
    await time("searchSellers", async () => {
      data.sellerTrends = sellersBecomingStronger(await sellerSeries(ctx.userId), ctx.now).data.sellers;
      return data.sellerTrends.length;
    }, (n) => `${n} seller${n === 1 ? "" : "s"} getting stronger`);
  } else if (tools.has("searchSellers")) {
    data.toolRuns.push({ tool: "searchSellers", ok: true, note: `${catalog.sellers.length} sellers in your research` });
  }
  return data;
}

// ---------------------------------------------------------------------------
// Direct tool calls (POST /api/analyst { tool, input }) — structured data + evidence
// ---------------------------------------------------------------------------

export interface ToolOutput {
  tool: string;
  generatedAt: string;
  data: unknown;
  evidence: EvidenceRef[];
  notes: string[];
}

export async function runNewAnalystTool(ctx: ToolContext, name: AnalystToolId, raw: unknown): Promise<ToolOutput> {
  const spec = ANALYST_TOOL_CATALOGUE[name];
  const input = spec.input.parse(raw ?? {}) as Record<string, unknown>;
  const pool = new EvidencePool(ctx.now);
  const out = (data: unknown, notes: string[] = []): ToolOutput => ({ tool: name, generatedAt: ctx.now.toISOString(), data, evidence: pool.all(), notes });
  const dossiersFor = async (ids: string[]) => {
    const b = await buildDossiers(ctx.db, ctx.userId, { productIds: ids, limit: 10, now: ctx.now });
    if (!b.dossiers.length) throw new AppError("NOT_FOUND", "Product not found.");
    for (const d of b.dossiers) dossierEvidence(d, pool);
    return b;
  };
  switch (name) {
    case "getProductIntelligence":
    case "compareProducts": {
      const b = await dossiersFor(input.productIds as string[]);
      return out({ dossiers: b.dossiers }, b.dossiers.some((d) => d.isDemo) ? ["Some products use DEMO data — never real."] : []);
    }
    case "getProfitAnalysis": {
      const b = await dossiersFor([input.productId as string]);
      return out({ productId: b.dossiers[0].productId, profit: b.dossiers[0].profit }, ["What-if calculation from stored prices — not a forecast."]);
    }
    case "getProductRisks": {
      const b = await dossiersFor([input.productId as string]);
      const d = b.dossiers[0];
      return out({ productId: d.productId, riskScore: d.scores.risk, concerns: d.classification?.concerns ?? [], productRisks: d.productRisks }, ["Product checks are heuristics, not legal advice."]);
    }
    case "getHistoricalChanges": {
      const b = await dossiersFor([input.productId as string]);
      const d = b.dossiers[0];
      return out({ productId: d.productId, history: d.history, signals: d.signals }, d.history.count < 2 ? ["Only one observation — history starts at Arbitra's first observation."] : []);
    }
    case "getImportedEvidence": {
      const id = input.productId as string;
      await dossiersFor([id]);
      return out({ productId: id, evidence: await loadImportedEvidence(ctx.db, ctx.userId, id, ctx.now) }, ["Imported data is historical, never live."]);
    }
    case "getReviewIntelligence": {
      const ids = input.productId ? [input.productId as string] : null;
      const b = await buildDossiers(ctx.db, ctx.userId, { productIds: ids, limit: 60, now: ctx.now });
      for (const d of b.dossiers) dossierEvidence(d, pool);
      return out({ reviews: b.dossiers.filter((d) => d.evidence?.reviews).map((d) => ({ productId: d.productId, title: d.title, reviews: d.evidence!.reviews })) }, ["Review counts are never converted into sales."]);
    }
    case "getListingPsychology": {
      const b = await dossiersFor([input.productId as string]);
      const d = b.dossiers[0];
      return out(listingBriefFor(d, b.results.get(d.productId)!, ctx.settings));
    }
    case "getCreativeRecommendations": {
      const b = await dossiersFor([input.productId as string]);
      return out(creativeBriefFor(b.dossiers[0].productId, b.results.get(b.dossiers[0].productId)!));
    }
    case "getSellerIntelligence": {
      const s = await getSellerIntelligence(ctx.userId, input.sellerKey as string, ctx.db, ctx.now);
      if (!s) throw new AppError("NOT_FOUND", "Seller not found in your research.");
      return out(s);
    }
    case "compareSellers": {
      const c = await compareKnownSellers(ctx.userId, input.sellerKeys as string[], ctx.now);
      if (!c) throw new AppError("NOT_FOUND", "Need at least two sellers from your research.");
      return out(c);
    }
    case "getMarketPulse": {
      const items = await getPulseItems(ctx.userId, ctx.db, ctx.now);
      return out(buildMarketPulse(items, {}, ctx.now), ["“Emerging” means new to your research, not new to the market."]);
    }
    case "getSeasonalOpportunities":
      return out({ windows: seasonalFor(ctx.now, (input.view as SeasonalView | undefined) ?? "NEXT_30", (input.eventIds as string[] | undefined) ?? []) }, ["Timing guidance, never demand figures."]);
    case "getOwnBusinessPerformance": {
      const ob = await getOwnBusiness(ctx.userId, ctx.db, ctx.now);
      return out({ ...ob, products: ob.products.slice(0, 20), extras: ob.hasData ? await ownStoreExtras(ctx) : null }, ["Your store only — historical."]);
    }
    case "getBrowserEvidence":
      return out({ captures: capturesView(await listCaptures(ctx.userId, { limit: (input.limit as number | undefined) ?? 50, ...(input.productId ? { productId: input.productId as string } : {}) }, ctx.db)) });
    case "getWatchlist": {
      const rows = await ctx.db.select({ productId: schema.watchlists.productId, title: schema.products.title, addedAt: schema.watchlists.createdAt }).from(schema.watchlists).innerJoin(schema.products, eq(schema.watchlists.productId, schema.products.id)).where(and(eq(schema.watchlists.userId, ctx.userId), and(eq(schema.products.userId, ctx.userId), realEvidence(schema.products.isDemo))));
      return out({ watchlist: rows });
    }
    case "searchProducts": {
      const cat = await loadCatalog(ctx.db, ctx.userId, ctx.now);
      const q = String(input.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const hits = cat.products.filter((p) => q.every((w) => p.title.toLowerCase().includes(w))).slice(0, (input.limit as number | undefined) ?? 25);
      return out({ products: hits });
    }
    case "searchSellers": {
      const all = await listKnownSellers(ctx.userId, ctx.db);
      const q = String(input.query ?? "").toLowerCase();
      return out({ sellers: all.filter((s) => !q || s.username.toLowerCase().includes(q)).slice(0, 50) });
    }
    case "getSignals":
      return out({ signals: await loadSignals(ctx.db, ctx.userId, { productId: input.productId as string | undefined, sinceDays: (input.sinceDays as number | undefined) ?? 30, limit: 200 }) });
    case "getOpportunityRadar":
      return out(radarBrief(await getOpportunityRadar(ctx.userId, { now: ctx.now, db: ctx.db }), (input.limit as number | undefined) ?? 20), ["Built only from your own captures and imports — nothing was fetched.", "Only your researched products can be a STRONG OPPORTUNITY."]);
    case "getExternalEvidence": {
      const ids = (input.productIds as string[] | undefined) ?? [];
      if (ids.length) {
        const owned = await ctx.db.select({ id: schema.products.id }).from(schema.products).where(and(and(eq(schema.products.userId, ctx.userId), realEvidence(schema.products.isDemo)), inArray(schema.products.id, ids)));
        if (owned.length !== new Set(ids).size) throw new AppError("NOT_FOUND", "Product not found.");
      }
      const brief = await loadExternalBrief(ctx.db, ctx.userId, ids, ctx.now, { includeGlobal: true });
      for (const i of brief.items) addExternalEvidence(pool, i);
      return out(brief, ["Stored external observations only — no provider was called.", "Social interest, news attention and company registration are context — never sales, demand or reliability."]);
    }
  }
}

export async function toolContext(db: Db, userId: string, now = new Date()): Promise<ToolContext> {
  return { userId, db, now, settings: await loadUserSettings(db, userId) };
}
