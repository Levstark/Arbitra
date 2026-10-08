import { classifyListings, subjectFromListing, subjectFromProduct } from "@/lib/domain/analysis";
import { matchProducts, type MatchResult, type MatchSubject } from "@/lib/domain/matcher";
import { buildQueryPlan, type QueryPlan } from "@/lib/domain/query-builder";
import type { ResearchSettings } from "@/lib/domain/settings";
import type { MarketplaceListing, SourceProduct } from "@/lib/domain/types";
import type { MarketplaceProvider } from "./types";

/**
 * Product matcher service: generates smart queries for a source product, runs
 * them against a marketplace provider, merges results and ranks them by
 * MATCH CONFIDENCE (see domain/matcher.ts for the scoring rules).
 */

export interface CandidateSearch {
  plan: QueryPlan;
  candidates: MarketplaceListing[];
  queriesRun: Array<{ q: string; strategy: string; results: number }>;
  warnings: string[];
}

export async function findCandidates(
  product: SourceProduct,
  marketplace: MarketplaceProvider,
  opts: { perQueryLimit?: number; enrichTop?: number } = {},
): Promise<CandidateSearch> {
  const plan = buildQueryPlan({ title: product.title, brand: product.brand, model: product.model, mpn: product.mpn, gtin: product.gtin });
  const byId = new Map<string, MarketplaceListing>();
  const queriesRun: CandidateSearch["queriesRun"] = [];
  const warnings: string[] = [];
  const limit = opts.perQueryLimit ?? 50;

  try {
  if (plan.gtin) {
    const r = await marketplace.search("", { gtin: plan.gtin, limit, condition: "new" });
    r.listings.forEach((l) => byId.set(l.listingId, l));
    queriesRun.push({ q: `GTIN ${plan.gtin}`, strategy: "barcode", results: r.listings.length });
    warnings.push(...r.warnings);
  }
  for (const q of plan.queries) {
    const r = await marketplace.search(q.q, { limit, condition: "new" });
    r.listings.forEach((l) => {
      if (!byId.has(l.listingId)) byId.set(l.listingId, l);
    });
    queriesRun.push({ q: q.q, strategy: q.strategy, results: r.listings.length });
    warnings.push(...r.warnings);
  }

  } catch {
    warnings.push("Marketplace search unavailable. Analysis uses the evidence already available; import or capture more data to fill the gaps.");
  }

  let candidates = [...byId.values()];

  // Enrich the most promising candidates with full item detail (brand, MPN, GTIN,
  // item specifics, lifetime sold quantity). Ranking first keeps API usage low.
  const enrichTop = opts.enrichTop ?? 15;
  if (enrichTop > 0 && candidates.length && candidates[0].source !== "demo") {
    const src = subjectFromProduct(product);
    const ranked = candidates
      .map((l) => ({ l, s: matchProducts(src, subjectFromListing(l)).score }))
      .sort((a, b) => b.s - a.s)
      .slice(0, enrichTop)
      .filter((x) => x.s >= 35);
    let map = new Map<string, MarketplaceListing>();
    if (marketplace.getListings) {
      try {
        map = await marketplace.getListings(ranked.map((x) => x.l.listingId));
      } catch {
        warnings.push("Listing details couldn't be loaded; listings were matched on their search summary only.");
      }
    } else {
      const enriched = await Promise.allSettled(ranked.map((x) => marketplace.getListing(x.l.listingId)));
      enriched.forEach((r) => {
        if (r.status === "fulfilled" && r.value) map.set(r.value.listingId, r.value);
      });
      if (enriched.some((r) => r.status === "rejected")) warnings.push("Some listing details couldn't be loaded; those listings were matched on their search summary only.");
    }
    candidates = candidates.map((l) => {
      const full = map.get(l.listingId);
      // keep the search summary's shipping if the detail call didn't return one
      return full ? { ...full, shipping: full.shipping ?? l.shipping } : l;
    });
  }
  return { plan, candidates, queriesRun, warnings: [...new Set(warnings)] };
}

export function rankCandidates(product: SourceProduct, listings: MarketplaceListing[], settings: ResearchSettings) {
  return classifyListings(product, listings, settings);
}

export function matchSubjects(a: MatchSubject, b: MatchSubject): MatchResult {
  return matchProducts(a, b);
}
