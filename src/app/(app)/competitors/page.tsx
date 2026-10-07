import { Users } from "lucide-react";
import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { getCompetitorRows, listProductsForPicker } from "@/lib/services/reports-service";
import { getUserContext } from "@/lib/services/settings-service";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/empty-state";
import { Button } from "@/components/ui/button";
import { CompetitorTable } from "@/components/product/competitor-table";

export const dynamic = "force-dynamic";
export const metadata = { title: "Competitor Research" };

export default async function CompetitorsPage({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  const user = await requireUser();
  const { product } = await searchParams;
  const [rows, products, ctx] = await Promise.all([getCompetitorRows(user.id, product), listProductsForPicker(user.id), getUserContext(user.id)]);
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Intelligence · Competitors"
        title="Competitor Research"
        description="Every competing and similar eBay listing found across the products you've analysed — who sells it, at what price, how fast it sells and what margin it leaves you."
      />
      {rows.length === 0 && !product ? (
        <EmptyState
          icon={Users}
          title="No competitor data yet"
          description="Analyse a product first — its matched eBay listings appear here."
          action={
            <Button asChild>
              <Link href="/analyse">Analyse a product</Link>
            </Button>
          }
        />
      ) : (
        <CompetitorTable rows={rows} products={products} selectedProduct={product ?? null} currency={ctx.settings.currency} />
      )}
    </div>
  );
}
