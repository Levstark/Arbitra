import Link from "next/link";
import { Stethoscope } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import type { AutopsyResearch, AutopsySeasonalContext, AutopsyTrend } from "@/lib/intelligence/autopsy";
import { researchSold30 } from "@/lib/intelligence/evidence";
import { loadEvidenceByProduct } from "@/lib/services/ingestion/evidence-service";
import { seasonalRelevance } from "@/lib/intelligence/seasonal";
import { loadProductObservations } from "@/lib/services/intelligence/observation-service";
import { getProductContext, listResearchedProducts } from "@/lib/services/intelligence/product-context";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/empty-state";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/system/panel";
import { DemoNotice } from "@/components/intelligence/shared";
import { SubjectBar } from "@/components/intelligence/subject-bar";
import { AutopsyPanel } from "@/components/intelligence/autopsy/autopsy-panel";

export const dynamic = "force-dynamic";
export const metadata = { title: "Product Autopsy" };

export default async function AutopsyPage({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  const user = await requireUser();
  const { product } = await searchParams;
  const products = await listResearchedProducts(user.id);
  const ctx = product ? await getProductContext(user.id, product) : null;

  let seasonal: AutopsySeasonalContext | null = null;
  let trend: AutopsyTrend | null = null;
  let research: AutopsyResearch | null = null;
  if (ctx) {
    if (!ctx.isDemo) {
      try {
        const r = (await loadEvidenceByProduct(await getDb(), user.id, [ctx.productId], new Date())).get(ctx.productId)?.research ?? null;
        if (r) research = { query: r.query, sold30: researchSold30(r), sellThroughPct: r.sellThroughPct, sellerCount: r.sellerCount, observedAt: r.observedAt };
      } catch {
        research = null;
      }
    }
    const s = seasonalRelevance({ title: ctx.facts.title, category: ctx.facts.category, features: ctx.facts.features }, new Date());
    seasonal = s.best ? { name: s.best.name, phase: s.best.phase, daysRemaining: s.best.daysRemaining } : null;
    // trend only from Arbitra's own stored observations (first vs latest, same data kind)
    try {
      const obs = (await loadProductObservations(await getDb(), user.id, ctx.productId)).filter((o) => o.isDemo === ctx.isDemo);
      if (obs.length >= 2) {
        const a = obs[0];
        const b = obs[obs.length - 1];
        trend = {
          competitorChange: a.competitorCount !== null && b.competitorCount !== null ? b.competitorCount - a.competitorCount : null,
          supplierPriceChangePct: a.supplierPrice && b.supplierPrice !== null ? Math.round(((b.supplierPrice - a.supplierPrice) / a.supplierPrice) * 1000) / 10 : null,
          marginChangePts: a.marginPct !== null && b.marginPct !== null ? Math.round((b.marginPct - a.marginPct) * 10) / 10 : null,
        };
      }
    } catch {
      trend = null;
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Studios · Product autopsy"
        title="Product Autopsy"
        description="Why a product may be underperforming — separated into low demand, listing, pricing, competition, timing and supplier problems, or insufficient data. It points at evidence; it never claims a cause it can't show."
      />
      {!products.length ? (
        <EmptyState
          icon={Stethoscope}
          title="Analyse a product first"
          description="Product Autopsy diagnoses one of your analysed products."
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
              <DemoNotice show={ctx.isDemo} />
              <Panel label="Diagnosis" title={ctx.title} icon={Stethoscope} meta={<span className="font-mono">{trend ? "trend from your stored observations" : "no observation trend yet"}</span>}>
                <AutopsyPanel key={ctx.productId} analysis={ctx.result} research={research} seasonal={seasonal} trend={trend} currency={ctx.settings.currency} />
              </Panel>
            </>
          ) : (
            <EmptyState icon={Stethoscope} title="Choose a product" description="Pick one of your analysed products above to diagnose it." className="py-10" />
          )}
        </>
      )}
    </div>
  );
}
