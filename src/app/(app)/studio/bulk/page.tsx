import { requireUser } from "@/lib/auth/session";
import { getUserContext } from "@/lib/services/settings-service";
import { listResearchedProducts } from "@/lib/services/intelligence/product-context";
import { listDrafts } from "@/lib/services/listings/draft-service";
import { PageHeader } from "@/components/common/page-header";
import { BulkListingStudio } from "@/components/listings/bulk-listing-studio";
export const dynamic = "force-dynamic";
export const metadata = { title: "Bulk Listing Studio" };
export default async function BulkPage({ searchParams }: { searchParams: Promise<{ product?: string | string[] }> }) {
  const { product: raw } = await searchParams;
  const handed = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 25);
  const product = handed.length === 1 ? handed[0] : undefined;
  const user = await requireUser();
  const [drafts, products, ctx] = await Promise.all([listDrafts(user.id), listResearchedProducts(user.id), getUserContext(user.id)]);
  return <div className="space-y-5"><PageHeader eyebrow="Studios · Draft preparation" title="Bulk Listing Studio" description="Prepare listings from captured and imported facts. Review every draft, check costs and export approved rows. No paid API required." /><BulkListingStudio initial={drafts} initialProduct={product} initialProducts={handed} products={products} fees={ctx.settings.fees} /></div>;
}
