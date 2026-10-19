import { ImageEditor } from "@/components/intelligence/creative/image-editor";
import { Camera, ImagePlus } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { creativePrompts } from "@/lib/intelligence/creative";
import { getProductContext, listResearchedProducts } from "@/lib/services/intelligence/product-context";
import { PageHeader } from "@/components/common/page-header";
import { Panel } from "@/components/system/panel";
import { DemoNotice } from "@/components/intelligence/shared";
import { SubjectBar } from "@/components/intelligence/subject-bar";
import { ImageAnalyser, PromptList } from "@/components/intelligence/creative/creative-studio";

export const dynamic = "force-dynamic";
export const metadata = { title: "Creative Studio" };

export default async function CreativeStudioPage({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  const user = await requireUser();
  const { product } = await searchParams;
  const products = await listResearchedProducts(user.id);
  const ctx = product ? await getProductContext(user.id, product) : null;
  const prompts = ctx ? creativePrompts(ctx.facts) : [];
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Studios · Creative"
        title="Creative Studio"
        description="Image prompts built only from your product's real details, and an IMAGE QUALITY SCORE for your own photos — visibility, crop, clutter, lighting, background, scale, resolution and policy risk."
      />
      {products.length ? <SubjectBar products={products} value={ctx?.productId ?? null} /> : null}
      <Panel label="Local photo editing" title="Edit and export product photos" icon={ImagePlus}><ImageEditor /></Panel>
      <div className="grid gap-4 xl:grid-cols-[1.35fr_1fr]">
        <Panel label="Image prompts" title={ctx ? ctx.title : "Hero, lifestyle, close-up, scale and use-case shots"} icon={Camera} meta={ctx ? <span className="font-mono tabular">{prompts.length} prompts</span> : null}>
          <p className="mb-3 text-sm text-muted-foreground">Hero, lifestyle, close-up, scale-reference, use-case and clean ecommerce shots. No added text, logos, badges or flags.</p>
          {!products.length ? <p className="text-sm text-muted-foreground">Analyse a product to generate prompts from its details.</p> : null}
          {products.length && !ctx ? <p className="text-sm text-muted-foreground">Choose an analysed product above to generate its prompts.</p> : null}
          {ctx ? (
            <div className="space-y-3">
              <DemoNotice show={ctx.isDemo} />
              <PromptList prompts={prompts} />
            </div>
          ) : null}
        </Panel>
        <Panel label="Image quality" title="Analyse your image" icon={ImagePlus}>
          <p className="mb-3 text-sm text-muted-foreground">Measured locally from the image itself plus your answers. Unanswered checks stay unknown and lower the confidence instead of being assumed.</p>
          <ImageAnalyser />
        </Panel>
      </div>
    </div>
  );
}
