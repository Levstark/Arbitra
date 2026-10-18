import { requireUser } from "@/lib/auth/session";
import { getUserContext, providersFor } from "@/lib/services/settings-service";
import { DEMO_SELLERS } from "@/lib/providers/demo/catalog";
import { PageHeader } from "@/components/common/page-header";
import { SellerResearch } from "@/components/sellers/seller-research";
import { SellerWinningProducts } from "@/components/sellers/seller-winning-products";
import { KnownSellersCard } from "@/components/intelligence/sellers/known-sellers";
import { listKnownSellers, type KnownSeller } from "@/lib/services/intelligence/intelligence-service";
import { getSellerMarketResearch } from "@/lib/services/market/seller-market-service";
import { sellerResearchRoute, type SellerResearchRoute } from "@/lib/providers/router";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";
export const metadata = { title: "Seller Intelligence" };

export default async function SellersPage({ searchParams }: { searchParams: Promise<{ seller?: string }> }) {
  const user = await requireUser();
  const { seller } = await searchParams;
  // known sellers and the requested seller's evidence load alongside the settings
  const knownPromise = listKnownSellers(user.id).catch((err) => {
    console.warn(JSON.stringify({ event: "known-sellers-failed", error: err instanceof Error ? err.message : String(err) }));
    return [] as KnownSeller[];
  });
  const ctx = await getUserContext(user.id);
  const sellerPromise = seller
    ? getSellerMarketResearch(user.id, seller, { strongSales30: ctx.settings.strongSales30 }).catch((err) => {
        console.warn(JSON.stringify({ event: "seller-market-failed", error: err instanceof Error ? err.message : String(err) }));
        return null;
      })
    : Promise.resolve(null);
  let demo = false;
  let marketplaceLive = false;
  try {
    const providers = providersFor(ctx);
    demo = providers.mode === "demo";
    marketplaceLive = providers.marketplace.info.configured;
  } catch {
    // layout banner explains
  }
  const [known, sellerView] = await Promise.all([knownPromise, sellerPromise]);
  const route: SellerResearchRoute = sellerResearchRoute({
    dataMode: ctx.dataMode,
    ebayApiConfigured: !demo && marketplaceLive,
    ebayInsightsEnabled: !demo && marketplaceLive && env().EBAY_MARKETPLACE_INSIGHTS_ENABLED,
  });
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Intelligence · Sellers"
        title="Seller Intelligence"
        description="Find winning products in the seller’s captured listings and sales. Every result links back to its evidence."
      />
      <SellerResearch
        initialSeller={seller}
        defaults={{ minSales: ctx.settings.minSales, minPrice: ctx.settings.minSellingPrice, period: ctx.settings.salesPeriodDays }}
        currency={ctx.settings.currency}
        demoSellers={demo ? DEMO_SELLERS.slice(0, 6).map((s) => s.username) : []}
      />
      {seller && sellerView ? <SellerWinningProducts view={sellerView} route={route} currency={ctx.settings.currency} /> : null}
      <KnownSellersCard sellers={known} />
    </div>
  );
}
