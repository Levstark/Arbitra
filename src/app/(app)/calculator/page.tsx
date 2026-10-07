import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { getUserContext } from "@/lib/services/settings-service";
import { getProductContext } from "@/lib/services/intelligence/product-context";
import { PageHeader } from "@/components/common/page-header";
import { DemoNotice } from "@/components/intelligence/shared";
import { ProfitIntelligence } from "@/components/intelligence/profit/profit-intelligence";

export const dynamic = "force-dynamic";
export const metadata = { title: "Profit Intelligence" };

export default async function CalculatorPage({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  const user = await requireUser();
  const { product } = await searchParams;
  const [ctx, productCtx] = await Promise.all([getUserContext(user.id), product ? getProductContext(user.id, product) : Promise.resolve(null)]);
  const r = productCtx?.result;
  const ov = productCtx?.overrides ?? {};
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        eyebrow="Studios · Profit intelligence"
        title="Profit Intelligence"
        description="Net and risk-adjusted profit, break-even and minimum viable price with your fee settings — plus what-if scenarios for volume, supplier and sale price, returns and ad rate."
        status={
          productCtx ? (
            <span className="inline-flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
              <span className="label-caps">Prefilled from</span>
              <Link href={`/products/${productCtx.productId}`} className="font-medium text-foreground hover:underline">
                {productCtx.title}
              </Link>
            </span>
          ) : (
            <span className="text-[11px] text-muted-foreground">Blank calculator — open it from a product page to prefill its costs and price.</span>
          )
        }
      />
      <DemoNotice show={Boolean(productCtx?.isDemo)} />
      <ProfitIntelligence
        key={productCtx?.productId ?? "blank"}
        currency={ctx.settings.currency}
        fees={ctx.settings.fees}
        minProfit={ctx.settings.minProfit}
        minMarginPct={ctx.settings.minMarginPct}
        initial={
          r
            ? {
                supplierPrice: ov.supplierPrice ?? r.profit.supplierPrice.value,
                supplierShipping: r.profit.supplierShipping.value,
                salePrice: ov.targetSalePrice ?? r.profit.targetSalePrice.value,
                shippingCost: ov.shippingCost ?? 0,
                otherCosts: ov.otherCosts ?? ctx.settings.fees.otherCostsPerOrder,
              }
            : { supplierPrice: 10, supplierShipping: 0, salePrice: 22.99, shippingCost: 0, otherCosts: 0.5 }
        }
      />
    </div>
  );
}
