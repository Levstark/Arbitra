import { requireUser } from "@/lib/auth/session";
import { creativePrompts } from "@/lib/intelligence/creative";
import { getProductContext, listResearchedProducts } from "@/lib/services/intelligence/product-context";
import { PageHeader } from "@/components/common/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DemoNotice } from "@/components/intelligence/shared";
import { ProductPicker } from "@/components/intelligence/product-picker";
import { ImageAnalyser, PromptList } from "@/components/intelligence/creative/creative-studio";

export const dynamic = "force-dynamic";
export const metadata = { title: "Creative Studio" };

export default async function CreativeStudioPage({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  const user = await requireUser();
  const { product } = await searchParams;
  const products = await listResearchedProducts(user.id);
  const ctx = product ? await getProductContext(user.id, product) : null;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Creative Studio"
        description="Image prompts built only from your product's real details, and an IMAGE QUALITY SCORE for your own photos — visibility, crop, clutter, lighting, background, scale, resolution and policy risk."
      />
      <Card>
        <CardHeader>
          <CardTitle>Image prompts</CardTitle>
          <CardDescription>Hero, lifestyle, close-up, scale-reference, use-case and clean ecommerce shots. No added text, logos, badges or flags.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {products.length ? <ProductPicker products={products} value={ctx?.productId ?? null} /> : <p className="text-sm text-muted-foreground">Analyse a product to generate prompts from its details.</p>}
          {ctx ? (
            <>
              <DemoNotice show={ctx.isDemo} />
              <PromptList prompts={creativePrompts(ctx.facts)} />
            </>
          ) : null}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Analyse your image</CardTitle>
          <CardDescription>Measured locally from the image itself plus your answers. Unanswered checks stay unknown and lower the confidence instead of being assumed.</CardDescription>
        </CardHeader>
        <CardContent>
          <ImageAnalyser />
        </CardContent>
      </Card>
    </div>
  );
}
