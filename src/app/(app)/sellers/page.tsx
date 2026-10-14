import { requireUser } from "@/lib/auth/session";
import { getUserContext, providersFor } from "@/lib/services/settings-service";
import { DEMO_SELLERS } from "@/lib/providers/demo/catalog";
import { PageHeader } from "@/components/common/page-header";
import { Note } from "@/components/intelligence/shared";
import { SellerResearch } from "@/components/sellers/seller-research";
import { KnownSellersCard } from "@/components/intelligence/sellers/known-sellers";
import { listKnownSellers, type KnownSeller } from "@/lib/services/intelligence/intelligence-service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Seller Intelligence" };

export default async function SellersPage({ searchParams }: { searchParams: Promise<{ seller?: string }> }) {
  const user = await requireUser();
  const { seller } = await searchParams;
  const ctx = await getUserContext(user.id);
  let demo = false;
  let marketplaceLive = false;
  try {
    const providers = providersFor(ctx);
    demo = providers.mode === "demo";
    marketplaceLive = providers.marketplace.info.configured;
  } catch {
    // layout banner explains
  }
  let known: KnownSeller[] = [];
  try {
    known = await listKnownSellers(user.id);
  } catch (err) {
    console.warn(JSON.stringify({ event: "known-sellers-failed", error: err instanceof Error ? err.message : String(err) }));
  }
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Intelligence · Sellers"
        title="Seller Intelligence"
        description="Research a seller's listings, then open their SELLER DOSSIER or compare sellers. Sold figures come only from sources that legitimately provide them, labelled on every row; activity over time comes only from Arbitra's own observations."
      />
      {!demo && !marketplaceLive ? (
        <Note>
          A seller lookup reads that seller&apos;s live eBay listings, and eBay&apos;s official API isn&apos;t connected — so a lookup will finish with nothing fetched. Sellers still appear below from what you add yourself: Product Research imports, competitor pages captured with the Browser Companion, and products you analyse.
        </Note>
      ) : null}
      <SellerResearch
        initialSeller={seller}
        defaults={{ minSales: ctx.settings.minSales, minPrice: ctx.settings.minSellingPrice, period: ctx.settings.salesPeriodDays }}
        currency={ctx.settings.currency}
        demoSellers={demo ? DEMO_SELLERS.slice(0, 6).map((s) => s.username) : []}
      />
      <KnownSellersCard sellers={known} />
    </div>
  );
}
