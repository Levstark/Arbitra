import Link from "next/link";
import { ResearchActions } from "@/components/product/research-actions";
import { PenLine } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { getProductContext, listResearchedProducts } from "@/lib/services/intelligence/product-context";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/empty-state";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/system/panel";
import { DemoNotice, Note } from "@/components/intelligence/shared";
import { SubjectBar } from "@/components/intelligence/subject-bar";
import { ListingStudio } from "@/components/intelligence/listing/listing-studio";

export const dynamic = "force-dynamic";
export const metadata = { title: "Listing Studio" };

export default async function ListingStudioPage({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  const user = await requireUser();
  const { product } = await searchParams;
  const products = await listResearchedProducts(user.id);
  const ctx = product ? await getProductContext(user.id, product) : null;
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Studios · Listing"
        title="Listing Studio"
        description="Titles, description, item specifics and pricing generated from your product's own data — scored for title quality, completeness, search relevance and readability, with UK trust, psychology and review insights on the same draft."
      />
      {!products.length ? (
        <EmptyState
          icon={PenLine}
          title="Analyse a product first"
          description="Listing Studio works from a product you've analysed, so every suggestion is grounded in real product data."
          action={
            <Button asChild>
              <Link href="/analyse">Analyse a product</Link>
            </Button>
          }
        />
      ) : (
        <>
          <SubjectBar products={products} value={ctx?.productId ?? null} />
          {ctx ? (
            <>
              <Button asChild variant="outline"><Link href={`/studio/bulk?product=${ctx.productId}`}>Prepare in Bulk Listing Studio</Link></Button>
              <DemoNotice show={ctx.isDemo} />
              <Note>Generated only from your product data — no specifications are invented and no competitor text is copied. Competitor titles are used only to see which individual words buyers commonly see.</Note>
              {ctx.result.product.source === "unavailable" ? <Panel label="RESEARCH REQUIRED" title="Product details not captured"><p className="mb-3">Capture the product facts before generating a listing.</p><ResearchActions url={ctx.result.product.url} productId={ctx.productId} /></Panel> : <Panel label="Listing workspace" title={ctx.title} icon={PenLine} tone="core">
                <ListingStudio key={ctx.productId} facts={ctx.facts} market={ctx.market} currency={ctx.settings.currency} productId={ctx.isDemo ? undefined : ctx.productId} />
              </Panel>}
            </>
          ) : (
            <EmptyState icon={PenLine} title="Choose a product" description="Pick one of your analysed products above to draft its listing." className="py-10" />
          )}
        </>
      )}
    </div>
  );
}
