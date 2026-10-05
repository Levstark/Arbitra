import Link from "next/link";
import { PenLine } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { getProductContext, listResearchedProducts } from "@/lib/services/intelligence/product-context";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DemoNotice, Note } from "@/components/intelligence/shared";
import { ProductPicker } from "@/components/intelligence/product-picker";
import { ListingStudio } from "@/components/intelligence/listing/listing-studio";

export const dynamic = "force-dynamic";
export const metadata = { title: "Listing Studio" };

export default async function ListingStudioPage({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  const user = await requireUser();
  const { product } = await searchParams;
  const products = await listResearchedProducts(user.id);
  const ctx = product ? await getProductContext(user.id, product) : null;
  return (
    <div className="space-y-6">
      <PageHeader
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
          <ProductPicker products={products} value={ctx?.productId ?? null} />
          {ctx ? (
            <>
              <DemoNotice show={ctx.isDemo} />
              <Note>Generated only from your product data — no specifications are invented and no competitor text is copied. Competitor titles are used only to see which individual words buyers commonly see.</Note>
              <Card>
                <CardContent className="pt-6">
                  <ListingStudio key={ctx.productId} facts={ctx.facts} market={ctx.market} currency={ctx.settings.currency} />
                </CardContent>
              </Card>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Choose one of your analysed products to start.</p>
          )}
        </>
      )}
    </div>
  );
}
