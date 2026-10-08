import "server-only";
import { realEvidence } from "@/lib/data-policy";
import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db/client";
import { CompositeSalesProvider } from "@/lib/providers/salesProvider";
import { recordUsage } from "@/lib/security/rate-limit";
import { enforceAnalysisQuota } from "./analysis-service";
import { prefilter, soldInPeriod, type ScanFilters } from "./opportunity-service";
import { getUserContext, providersFor } from "./settings-service";
import { insertListingSnapshots, upsertListings } from "./listing-repository";
import { recordSellerObservation } from "./intelligence/observation-service";

/**
 * Seller research: a seller's active listings with whatever sold data the
 * connected providers can legitimately supply, filtered by the user's research
 * rules (e.g. ≥3 sold in 30 days, ≥£20). Deeper per-listing competition and
 * supplier matching runs as a background "seller scan".
 */

export async function analyseSeller(userId: string, input: { seller: string; keyword?: string | null; filters?: ScanFilters }) {
  await enforceAnalysisQuota(userId, "analysis");
  const ctx = await getUserContext(userId);
  const providers = providersFor(ctx);
  const res = await providers.marketplace.searchBySeller(input.seller, { keyword: input.keyword, limit: 200 });
  let listings = res.listings;

  // Live mode: item detail is needed for eBay's lifetime sold counter. Cap the calls.
  const warnings = [...res.warnings];
  if (providers.mode === "live" && listings.length) {
    const cap = 40;
    const enriched = await Promise.allSettled(listings.slice(0, cap).map((l) => providers.marketplace.getListing(l.listingId)));
    const byId = new Map<string, (typeof listings)[number]>();
    enriched.forEach((r) => {
      if (r.status === "fulfilled" && r.value) byId.set(r.value.listingId, r.value);
    });
    listings = listings.map((l) => byId.get(l.listingId) ?? l);
    if (listings.length > cap) warnings.push(`Sold counts were checked for the first ${cap} listings to protect your eBay API quota. Run a seller scan for a deeper analysis.`);
  }

  const { sales, warnings: salesWarnings } = await new CompositeSalesProvider(providers.sales).getListingSales(listings);
  warnings.push(...salesWarnings);

  const filters = input.filters ?? {};
  const period = filters.period ?? 30;
  const rows = listings.map((l) => {
    const s = sales.get(l.listingId) ?? null;
    const check = prefilter(l, s, filters);
    return {
      listingId: l.listingId,
      legacyItemId: l.legacyItemId,
      title: l.title,
      url: l.url,
      imageUrl: l.imageUrl,
      price: l.price,
      shipping: l.shipping,
      currency: l.currency,
      categoryName: l.categoryName,
      itemCreationDate: l.itemCreationDate,
      sold: soldInPeriod(s, period),
      salesWindows: s?.windows ?? null,
      lastSoldAt: s?.lastSoldAt ?? null,
      salesSource: s?.source ?? null,
      salesMethod: s?.method ?? null,
      passes: check.pass,
      failReason: check.pass ? null : check.reason,
      isDemo: l.source === "demo",
    };
  });

  const db = await getDb();
  // Commerce Intelligence: keep what we saw (shared listing cache + one seller observation for this
  // user) so Seller Intelligence can show activity over time. Best-effort — never breaks research.
  try {
    if (res.seller?.username && listings.length) {
      const ids = await upsertListings(db, listings);
      await insertListingSnapshots(db, listings, ids);
      await recordSellerObservation(db, {
        userId,
        marketplace: ctx.settings.ebayMarketplace,
        username: res.seller.username,
        feedbackScore: res.seller.feedbackScore ?? null,
        feedbackPercentage: res.seller.feedbackPercentage ?? null,
        listings,
        source: listings[0].source,
      });
    }
  } catch (err) {
    console.warn(JSON.stringify({ event: "seller-observation-failed", error: err instanceof Error ? err.message : String(err) }));
  }

  // Matched researched products: this seller's listings that matched products you analysed.
  const ids = listings.map((l) => l.listingId);
  let researched = 0;
  if (ids.length) {
    const m = await db
      .select({ productId: schema.productListingMatches.productId })
      .from(schema.productListingMatches)
      .innerJoin(schema.marketplaceListings, eq(schema.productListingMatches.listingUuid, schema.marketplaceListings.id))
      .innerJoin(schema.products, eq(schema.productListingMatches.productId, schema.products.id))
      .where(and(and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)), inArray(schema.marketplaceListings.listingId, ids.slice(0, 500))));
    researched = new Set(m.map((x) => x.productId)).size;
  }
  const categories = new Map<string, number>();
  for (const l of listings) if (l.categoryName) categories.set(l.categoryName, (categories.get(l.categoryName) ?? 0) + 1);
  const prices = listings.map((l) => l.price).filter((p) => Number.isFinite(p));
  await recordUsage(userId, "seller");
  return {
    seller: res.seller ? { ...res.seller } : null,
    activeListings: res.total ?? listings.length,
    analysedListings: listings.length,
    researchedProducts: researched,
    categories: [...categories.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, n]) => ({ name, count: n })),
    averagePrice: prices.length ? Math.round((prices.reduce((a, b) => a + b, 0) / prices.length) * 100) / 100 : null,
    listingsWithSalesData: rows.filter((r) => r.sold !== null).length,
    rows: rows.sort((a, b) => Number(b.passes) - Number(a.passes) || (b.sold ?? -1) - (a.sold ?? -1)),
    warnings: [...new Set(warnings)],
    mode: providers.mode,
  };
}
