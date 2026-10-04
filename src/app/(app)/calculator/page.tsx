import { requireUser } from "@/lib/auth/session";
import { getUserContext } from "@/lib/services/settings-service";
import { PageHeader } from "@/components/common/page-header";
import { ProfitCalculator } from "@/components/product/profit-calculator";

export const dynamic = "force-dynamic";
export const metadata = { title: "Profit Calculator" };

export default async function CalculatorPage() {
  const user = await requireUser();
  const ctx = await getUserContext(user.id);
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Profit Calculator" description="Quick what-if maths with your fee settings: profit, margin, ROI, break-even and target selling prices." />
      <ProfitCalculator
        currency={ctx.settings.currency}
        fees={ctx.settings.fees}
        minProfit={ctx.settings.minProfit}
        minMarginPct={ctx.settings.minMarginPct}
        initial={{ supplierPrice: 10, supplierShipping: 0, salePrice: 22.99, shippingCost: 0, otherCosts: 0.5 }}
      />
    </div>
  );
}
