import { requireUser } from "@/lib/auth/session";
import { getUserContext } from "@/lib/services/settings-service";
import { listResearchedProducts } from "@/lib/services/intelligence/product-context";
import { listDrafts } from "@/lib/services/listings/draft-service";
import { PageHeader } from "@/components/common/page-header";
import { BulkListingStudio } from "@/components/listings/bulk-listing-studio";
export const dynamic = "force-dynamic";
export const metadata = { title: "Bulk Listing Studio" };
export default async function BulkPage({ searchParams }: { searchParams: Promise<{ product?: string | string[]; draft?: string }> }) {
  const { product: raw, draft } = await searchParams;
  const handed = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 25);
  const product = handed.length === 1 ? handed[0] : undefined;
  const user = await requireUser();
  const [drafts, products, ctx] = await Promise.all([listDrafts(user.id), listResearchedProducts(user.id), getUserContext(user.id)]);
  // ?draft=<id> reopens a saved draft in the editor
  const initialDraft = draft && /^[0-9a-f-]{36}$/i.test(draft) ? draft : undefined;
  return <div className="space-y-5"><PageHeader eyebrow="Studios · Listing drafts" title="Bulk Listing Studio" description="Every listing field in one editor — title, description, item specifics, keywords, category, condition, price, postage, quantity and SKU — with a buyer preview. Regenerate, improve and fill from your product facts, save and reopen drafts, edit in bulk and export approved rows. No paid API required; nothing is published." /><BulkListingStudio initial={drafts} initialProduct={product} initialProducts={handed} initialDraft={initialDraft} products={products} fees={ctx.settings.fees} /></div>;
}
