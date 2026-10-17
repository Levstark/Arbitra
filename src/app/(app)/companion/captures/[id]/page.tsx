import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { getCaptureComparison } from "@/lib/services/companion/capture-service";
import { PageHeader } from "@/components/common/page-header";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/system/panel";
import { DemoNotice } from "@/components/intelligence/shared";
import { CaptureComparison, CaptureDetail } from "@/components/companion/capture-views";
import { ProvenanceLegend } from "@/components/companion/provenance";

export const dynamic = "force-dynamic";
export const metadata = { title: "Capture details" };

export default async function CaptureDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const data = await getCaptureComparison(user.id, id);
  if (!data) notFound();
  const { capture, earlier, product } = data;
  const title = capture.payload.product?.title ?? capture.payload.listing?.title ?? capture.payload.trend?.query ?? (capture.payload.results?.query ? `eBay results — ${capture.payload.results.query}` : null) ?? capture.pageTitle ?? "Capture";
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Data · Capture detail"
        title={title.length > 90 ? `${title.slice(0, 87)}…` : title}
        description="What the companion captured, field by field, and how it compares with your earlier captures of the same product."
        actions={
          <div className="flex gap-2">
            {product ? (
              <Button asChild>
                <Link href={`/products/${product.id}`}>Analyse in Arbitra</Link>
              </Button>
            ) : null}
            <Button asChild variant="outline">
              <Link href="/companion">All captures</Link>
            </Button>
          </div>
        }
      />
      <DemoNotice show={Boolean(product?.isDemo)} />
      {product?.isDemo ? <p className="text-xs text-muted-foreground">This capture is linked to a demo product: it is shown, but never combined with demo values.</p> : null}
      <ProvenanceLegend />
      <Panel label="Observation history" title="Compare with earlier captures" meta={<span className="font-mono tabular">{earlier.length + 1} captures</span>}>
        <p className="mb-3 text-sm text-muted-foreground">{product ? `Linked to “${product.title}”.` : "Not linked to a product — earlier captures of the same page are shown."}</p>
        <CaptureComparison capture={capture} earlier={earlier} />
      </Panel>
      <Panel label="Field provenance" title="Captured fields">
        <p className="mb-3 text-sm text-muted-foreground">Missing fields weren’t on the page or couldn’t be read reliably — Arbitra never fills them in.</p>
        <CaptureDetail capture={capture} />
      </Panel>
    </div>
  );
}
