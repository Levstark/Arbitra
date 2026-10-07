import { ArrowRightLeft, Building2 } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { getUserContext } from "@/lib/services/settings-service";
import { isConfigured } from "@/lib/external/config";
import { PageHeader } from "@/components/common/page-header";
import { Panel } from "@/components/system/panel";
import { SupplierMatch } from "@/components/supplier/supplier-match";
import { CompanyCheck } from "@/components/external/company-check";
import { FxConverter } from "@/components/external/fx-converter";

export const dynamic = "force-dynamic";
export const metadata = { title: "Supplier Match" };

export default async function SupplierMatchPage({ searchParams }: { searchParams: Promise<{ item?: string }> }) {
  const user = await requireUser();
  const { item } = await searchParams;
  const ctx = await getUserContext(user.id);
  return (
    <div>
      <PageHeader eyebrow="Studios · Supplier match"
        title="Supplier Match"
        description="Start from a successful eBay listing. Exact Product Match finds the same item at the supplier; Alternative Product Finder shows similar items with every difference spelled out."
      />
      <SupplierMatch initialItem={item} currency={ctx.settings.currency} />
      <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Panel id="company-check" label="Supplier company check" title="UK company register (Companies House)" icon={Building2} className="scroll-mt-24" data-testid="supplier-company-check">
          <p className="mb-3 text-xs text-muted-foreground">
            Check what the public register says about a UK supplier — status, incorporation date, type. <strong className="text-foreground">A registered company is not a trusted supplier</strong> — registration says nothing about reliability or quality. To keep the
            record as evidence for a product, link it from that product&apos;s External intelligence panel.
          </p>
          <CompanyCheck configured={isConfigured("companies_house")} />
        </Panel>
        <Panel id="supplier-fx" label="Supplier currency" title={`Convert a supplier quote to ${ctx.settings.currency}`} icon={ArrowRightLeft} className="scroll-mt-24" data-testid="supplier-fx">
          <p className="mb-3 text-xs text-muted-foreground">Supplier quoting in another currency? Convert it at a published reference rate — shown with its rate date, never as today&apos;s rate if it isn&apos;t.</p>
          <FxConverter currency={ctx.settings.currency} />
        </Panel>
      </div>
    </div>
  );
}
