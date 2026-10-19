import Link from "next/link";
import { Crosshair } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { listResearchedProducts } from "@/lib/services/intelligence/product-context";
import { getSniperView } from "@/lib/services/supplier/sniper-service";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/empty-state";
import { Button } from "@/components/ui/button";
import { SniperResultView } from "@/components/supplier/sniper-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Product Sniper" };

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * PRODUCT SNIPER — a product that sells on eBay → the same product at your suppliers, compared
 * attribute by attribute, costed delivered, priced competitively, ready for a listing draft.
 * Also Supplier Finder (every source, ranked) and Product Substitution (cheaper alternatives).
 */
export default async function SniperPage({ searchParams }: { searchParams: Promise<{ product?: string; offer?: string }> }) {
  const user = await requireUser();
  const { product, offer } = await searchParams;
  const productId = product && UUID.test(product) ? product : null;
  const [products, view] = await Promise.all([listResearchedProducts(user.id, 200), productId ? getSniperView(user.id, productId) : Promise.resolve(null)]);
  const real = products.filter((p) => !p.isDemo);
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Supply · Product Sniper"
        title="Product Sniper"
        description="Pick a product that sells on eBay. Arbitra checks every supplier offer you've captured or imported, compares the important attributes side by side, costs each one delivered and recommends a price that still meets your minimums."
      />
      <form method="get" className="surface-panel flex flex-col gap-2 rounded-lg p-3 sm:flex-row sm:items-end" data-testid="sniper-picker">
        <label className="min-w-0 flex-1 text-sm">
          <span className="label-caps mb-1 block">Product</span>
          <select name="product" defaultValue={productId ?? ""} className="h-11 w-full rounded-md border border-border bg-surface-1 px-3 text-sm" aria-label="Product to snipe">
            <option value="">Choose a researched product</option>
            {real.map((p) => (
              <option key={p.productId} value={p.productId}>{p.title.slice(0, 90)}</option>
            ))}
          </select>
        </label>
        <Button type="submit" className="min-h-11"><Crosshair /> Find suppliers</Button>
      </form>
      {productId && !view ? <p className="text-sm text-muted-foreground">That product isn&apos;t one of your researched products.</p> : null}
      {view ? (
        <SniperResultView view={view} selected={offer && UUID.test(offer) ? offer : null} />
      ) : !productId ? (
        real.length ? (
          <p className="text-sm text-muted-foreground">Choose a product above — or open Product Sniper from a product page.</p>
        ) : (
          <EmptyState icon={Crosshair} title="No researched products yet" description="Analyse a product or promote an Opportunity Radar find first; Product Sniper starts from what sells." action={<Button asChild><Link href="/discover">Open Opportunity Radar</Link></Button>} />
        )
      ) : null}
    </div>
  );
}
