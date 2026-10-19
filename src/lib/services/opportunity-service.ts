import "server-only";
import { runAnalysis, subjectFromListing, subjectFromProduct, type AnalysisResult } from "@/lib/domain/analysis";
import { matchProducts } from "@/lib/domain/matcher";
import { buildQueryPlan } from "@/lib/domain/query-builder";
import { getAmazonMarketplaceForEbay } from "@/lib/domain/amazon-url";
import { unavailable, type ListingSales, type MarketplaceListing, type SalesWindow, type SourceProduct } from "@/lib/domain/types";
import { findCandidates } from "@/lib/providers/productMatcher";
import { CompositeSalesProvider } from "@/lib/providers/salesProvider";
import type { ProviderSet } from "@/lib/providers/types";
import { getDb } from "@/lib/db/client";
import { persistAnalysis } from "./analysis-service";
import type { UserContext } from "./settings-service";

/**
 * Listing-centric opportunity evaluation used by the Scanner, Seller Research
 * and Discover: start from a successful eBay listing, measure its demand and
 * competition, then look for the same product at the supplier.
 */

export interface ScanFilters {
  minSold?: number | null;
  period?: number | null;
  additionalSold?: number | null;
  minPrice?: number | null;
  maxPrice?: number | null;
  minMarginPct?: number | null;
  maxCompetition?: number | null;
  minOpportunity?: number | null;
}

export interface SupplierMatch {
  asin: string | null;
  title: string;
  url: string;
  imageUrl: string | null;
  price: number | null;
  priceSource: string;
  shipping: number | null;
  currency: string;
  matchScore: number;
  matchLabel: string;
  matched: string[];
  differences: string[];
}

export interface ListingOpportunity {
  listing: MarketplaceListing;
  listingSales: ListingSales | null;
  supplier: SupplierMatch | null;
  supplierCandidates: SupplierMatch[];
  analysis: AnalysisResult;
  productId: string | null;
  discoveryScore: number;
}

export type FilterOutcome = { pass: true } | { pass: false; reason: "no_sales_data" | "sold" | "price" | "margin" | "competition" | "opportunity" };

export function soldInPeriod(sales: ListingSales | null, period: number): number | null {
  if (!sales) return null;
  const w = ([1, 3, 7, 14, 30, 60, 90] as SalesWindow[]).find((x) => x >= period) ?? 90;
  const v = sales.windows[w];
  return v === undefined ? null : v;
}

/** Cheap pre-filter using only the listing and its own sales (no extra API calls). */
export function prefilter(listing: MarketplaceListing, sales: ListingSales | null, f: ScanFilters): FilterOutcome {
  const total = listing.price + (listing.shipping ?? 0);
  if (f.minPrice != null && total < f.minPrice) return { pass: false, reason: "price" };
  if (f.maxPrice != null && total > f.maxPrice) return { pass: false, reason: "price" };
  const minSold = (f.minSold ?? 0) + (f.additionalSold ?? 0);
  if (minSold > 0) {
    const sold = soldInPeriod(sales, f.period ?? 30);
    if (sold === null) return { pass: false, reason: "no_sales_data" };
    if (sold < minSold) return { pass: false, reason: "sold" };
  }
  return { pass: true };
}

export function postfilter(o: ListingOpportunity, f: ScanFilters): FilterOutcome {
  const margin = o.analysis.profit.result?.marginPct ?? null;
  if (f.minMarginPct != null && (margin === null || margin < f.minMarginPct)) return { pass: false, reason: "margin" };
  if (f.maxCompetition != null && o.analysis.competition.uniqueSellers > f.maxCompetition) return { pass: false, reason: "competition" };
  if (f.minOpportunity != null && (o.analysis.opportunity === null || o.analysis.opportunity < f.minOpportunity)) return { pass: false, reason: "opportunity" };
  return { pass: true };
}

function listingAsProduct(l: MarketplaceListing): SourceProduct {
  return {
    sourceMarketplace: "EBAY_LISTING",
    sourceProductId: l.listingId,
    asin: null,
    url: l.url,
    title: l.title,
    brand: l.brand,
    model: l.mpn,
    mpn: l.mpn,
    gtin: l.gtin,
    category: l.categoryName,
    imageUrl: l.imageUrl,
    price: unavailable("No supplier match found yet"),
    shipping: unavailable(),
    currency: l.currency,
    prime: unavailable(),
    rating: unavailable(),
    reviewCount: unavailable(),
    availability: unavailable(),
    specs: { ...l.aspects, ...(l.color ? { Colour: l.color } : {}) },
    features: [],
    checkedAt: l.fetchedAt,
    source: l.source,
  };
}

async function findSupplierCandidates(providers: ProviderSet, listing: MarketplaceListing, ctx: UserContext) {
  const search = providers.source.searchProducts?.bind(providers.source);
  const marketplace = getAmazonMarketplaceForEbay(ctx.settings.ebayMarketplace);
  if (!search || !marketplace) return [];
  const plan = buildQueryPlan({ title: listing.title, brand: listing.brand, mpn: listing.mpn, gtin: listing.gtin });
  const queries = plan.queries.slice(0, 2).map((q) => q.q);
  const seen = new Map<string, SourceProduct>();
  for (const q of queries) {
    try {
      for (const p of await search(q, marketplace, 10)) seen.set(p.sourceProductId, p);
    } catch {
      // supplier search is best-effort; the listing analysis still stands without it
    }
  }
  const target = subjectFromListing(listing);
  return [...seen.values()]
    .map((p) => {
      const m = matchProducts(target, subjectFromProduct(p));
      return {
        product: p,
        match: {
          asin: p.asin,
          title: p.title,
          url: p.url,
          imageUrl: p.imageUrl,
          price: p.price.value,
          priceSource: p.price.source,
          shipping: p.shipping.value,
          currency: p.currency,
          matchScore: m.score,
          matchLabel: m.label,
          matched: m.matched,
          differences: m.differences,
        } satisfies SupplierMatch,
      };
    })
    .sort((a, b) => b.match.matchScore - a.match.matchScore);
}

/** Keep full supplier observations request-local; never share them between accounts. */
export async function findSupplierMatches(providers: ProviderSet, listing: MarketplaceListing, ctx: UserContext): Promise<SupplierMatch[]> {
  return (await findSupplierCandidates(providers, listing, ctx)).map(x => x.match);
}

export async function evaluateListing(
  ctx: UserContext,
  providers: ProviderSet,
  listing: MarketplaceListing,
  opts: { persist?: boolean; listingSales?: ListingSales | null } = {},
): Promise<ListingOpportunity> {
  const candidatesWithProducts = await findSupplierCandidates(providers, listing, ctx);
  const supplierCandidates = candidatesWithProducts.map(x => x.match);
  const best = supplierCandidates.find((s) => s.matchScore >= ctx.settings.competitorMatchThreshold && s.price !== null) ?? null;
  const supplierProduct = best ? candidatesWithProducts.find(x => x.match === best)?.product ?? null : null;
  const product = supplierProduct ?? listingAsProduct(listing);

  const search = await findCandidates(product, providers.marketplace, { perQueryLimit: 50, enrichTop: providers.mode === "live" ? 8 : 0 });
  const candidates = search.candidates.some((c) => c.listingId === listing.listingId) ? search.candidates : [listing, ...search.candidates];
  const { sales } = await new CompositeSalesProvider(providers.sales).getListingSales(candidates);
  const analysis = runAnalysis({
    product,
    queryPlan: search.plan,
    candidates,
    salesByListing: sales,
    priceHistory: product.price.value !== null ? [{ capturedAt: product.checkedAt, price: product.price.value }] : [],
    settings: ctx.settings,
    competitorDataFetchedAt: new Date().toISOString(),
  });

  let productId: string | null = null;
  if (opts.persist && supplierProduct) {
    const db = await getDb();
    const saved = await persistAnalysis(db, ctx.userId, supplierProduct, analysis, { sales, settings: ctx.settings });
    productId = saved.productId;
  }
  const d = analysis.scores.demand.score ?? 0;
  const c = analysis.scores.competition.score ?? 50;
  const discoveryScore = Math.round(0.45 * d + 0.35 * (100 - c) + 0.2 * analysis.dataConfidence.score);
  return { listing, listingSales: opts.listingSales ?? sales.get(listing.listingId) ?? null, supplier: best, supplierCandidates: supplierCandidates.slice(0, 5), analysis, productId, discoveryScore };
}

/** Compact card data stored in scan_results.data and returned to the UI. */
export function opportunityCard(o: ListingOpportunity) {
  const a = o.analysis;
  return {
    kind: "listing" as const,
    listing: {
      listingId: o.listing.listingId,
      legacyItemId: o.listing.legacyItemId,
      title: o.listing.title,
      url: o.listing.url,
      imageUrl: o.listing.imageUrl,
      price: o.listing.price,
      shipping: o.listing.shipping,
      currency: o.listing.currency,
      seller: o.listing.seller.username,
      feedbackScore: o.listing.seller.feedbackScore,
      categoryName: o.listing.categoryName,
      source: o.listing.source,
    },
    listingSales: o.listingSales ? { windows: o.listingSales.windows, lastSoldAt: o.listingSales.lastSoldAt, source: o.listingSales.source, method: o.listingSales.method } : null,
    productSales: { windows: Object.fromEntries(Object.entries(a.sales.windows).map(([k, v]) => [k, v.value])), source: a.sales.source },
    supplier: o.supplier,
    competitors: a.competition.matchedListings,
    uniqueSellers: a.competition.uniqueSellers,
    similar: a.competition.similarListings,
    medianPrice: a.competition.medianPrice,
    breakEven: a.profit.targets?.breakEven ?? null,
    profit: a.profit.result?.profit ?? null,
    marginPct: a.profit.result?.marginPct ?? null,
    opportunity: a.opportunity,
    verdict: a.verdict.code,
    verdictReason: a.verdict.reason,
    scores: { demand: a.scores.demand.score, competition: a.scores.competition.score, profit: a.scores.profit.score, risk: a.scores.risk.score },
    dataConfidence: a.dataConfidence.score,
    discoveryScore: o.discoveryScore,
    productId: o.productId,
    isDemo: a.isDemo,
  };
}

export type OpportunityCard = ReturnType<typeof opportunityCard>;
