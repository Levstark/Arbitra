import { requireUser } from "@/lib/auth/session";
import { getUserContext, providersFor } from "@/lib/services/settings-service";
import { DEMO_SELLERS } from "@/lib/providers/demo/catalog";
import { PageHeader } from "@/components/common/page-header";
import { SellerResearch } from "@/components/sellers/seller-research";

export const dynamic = "force-dynamic";
export const metadata = { title: "Seller Research" };

export default async function SellersPage({ searchParams }: { searchParams: Promise<{ seller?: string }> }) {
  const user = await requireUser();
  const { seller } = await searchParams;
  const ctx = await getUserContext(user.id);
  let demo = false;
  try {
    demo = providersFor(ctx).mode === "demo";
  } catch {
    // layout banner explains
  }
  return (
    <div>
      <PageHeader
        title="Seller Research"
        description="Find a seller → see which of their products sell several times in your chosen period → look for the same item at a supplier. Sold figures come only from sources that legitimately provide them, labelled on every row."
      />
      <SellerResearch
        initialSeller={seller}
        defaults={{ minSales: ctx.settings.minSales, minPrice: ctx.settings.minSellingPrice, period: ctx.settings.salesPeriodDays }}
        currency={ctx.settings.currency}
        demoSellers={demo ? DEMO_SELLERS.slice(0, 6).map((s) => s.username) : []}
      />
    </div>
  );
}
