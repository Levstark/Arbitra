import { requireUser } from "@/lib/auth/session";
import { getUserContext } from "@/lib/services/settings-service";
import { PageHeader } from "@/components/common/page-header";
import { SupplierMatch } from "@/components/supplier/supplier-match";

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
    </div>
  );
}
