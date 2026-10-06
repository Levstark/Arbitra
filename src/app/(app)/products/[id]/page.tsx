import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, History, Sparkles, Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/session";
import { getProductDetail } from "@/lib/services/analysis-service";
import { getUserContext } from "@/lib/services/settings-service";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { SourceProductCard } from "@/components/product/source-product-card";
import { OpportunityPanel } from "@/components/product/opportunity-panel";
import { DemandPanel } from "@/components/product/demand-panel";
import { CompetitionPanel } from "@/components/product/competition-panel";
import { ListingsTable } from "@/components/product/listings-table";
import { ProfitCalculator } from "@/components/product/profit-calculator";
import { PriceHistoryCard } from "@/components/product/price-history-card";
import { ExplainPanel } from "@/components/product/explain-panel";
import { AlertsDialog, RefreshButton, WatchButton } from "@/components/product/product-actions";
import { SourceBadge } from "@/components/metrics/source-badge";
import { VerdictBadge } from "@/components/metrics/verdict-badge";
import { getProductIntelligence, type ProductIntelligence } from "@/lib/services/intelligence/intelligence-service";
import { OpportunityIntelligenceCard } from "@/components/intelligence/opportunity/opportunity-card";
import { ObservationHistoryCard } from "@/components/intelligence/opportunity/observation-history-card";
import { ImportedEvidenceCard } from "@/components/intelligence/opportunity/imported-evidence-card";

export const dynamic = "force-dynamic";

export default async function ProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ analysis?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const { analysis: analysisId } = await searchParams;
  const detail = await getProductDetail(user.id, id, analysisId);
  if (!detail) notFound();
  const { product, result } = detail;
  if (!result) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold">{product.title}</h1>
        <p className="text-sm text-muted-foreground">This product hasn&apos;t been analysed yet.</p>
      </div>
    );
  }
  const ctx = await getUserContext(user.id);
  const overrides = product.overrides as { supplierPrice?: number; targetSalePrice?: number; shippingCost?: number; otherCosts?: number };
  const cur = result.product.currency;
  let intelligence: ProductIntelligence | null = null;
  try {
    intelligence = await getProductIntelligence(user.id, product.id, result);
  } catch (err) {
    // Intelligence is additive — the classic analysis still renders if it fails.
    console.warn(JSON.stringify({ event: "product-intelligence-failed", error: err instanceof Error ? err.message : String(err) }));
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <Link href="/analyse" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Analyse another product
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={`/analyst?product=${product.id}`} data-testid="ask-analyst">
              <Sparkles className="size-4" /> Ask the analyst
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href={`/agents?product=${product.id}`} data-testid="run-agents">
              <Workflow className="size-4" /> Run agents
            </Link>
          </Button>
          <WatchButton productId={product.id} watched={!!detail.watch} />
          <AlertsDialog productId={product.id} alerts={detail.alerts.map((a) => ({ id: a.id, type: a.type, threshold: a.threshold, active: a.active }))} />
          <RefreshButton productId={product.id} />
        </div>
      </div>

      {!detail.isLatest ? (
        <Alert variant="info">
          <History />
          <AlertDescription>
            You&apos;re viewing an analysis from {new Date(result.calculatedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}.{" "}
            <Link href={`/products/${product.id}`} className="font-medium underline">
              View the latest
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}
      {result.isDemo ? (
        <Alert variant="warn">
          <AlertDescription>DEMO DATA — every figure on this page is generated sample data, not real Amazon or eBay data.</AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <SourceProductCard product={result.product} />
        <div className="space-y-6">
          <OpportunityPanel result={result} />
          <ExplainPanel productId={product.id} />
        </div>
      </div>

      {intelligence ? <OpportunityIntelligenceCard intel={intelligence.intel} productId={product.id} /> : null}
      {intelligence ? <ImportedEvidenceCard evidence={intelligence.evidence} applied={intelligence.intel.importedEvidence.applied} note={intelligence.intel.importedEvidence.note} /> : null}

      <DemandPanel result={result} />
      <CompetitionPanel result={result} />

      <ProfitCalculator
        productId={product.id}
        currency={cur}
        fees={ctx.settings.fees}
        minProfit={ctx.settings.minProfit}
        minMarginPct={ctx.settings.minMarginPct}
        initial={{
          supplierPrice: overrides.supplierPrice ?? result.profit.supplierPrice.value,
          supplierShipping: result.profit.supplierShipping.value,
          salePrice: overrides.targetSalePrice ?? result.profit.targetSalePrice.value,
          shippingCost: overrides.shippingCost ?? 0,
          otherCosts: overrides.otherCosts ?? ctx.settings.fees.otherCostsPerOrder,
        }}
      />

      <Card id="listings">
        <CardHeader>
          <CardTitle>Competitor listings</CardTitle>
          <CardDescription>
            Every eBay result, scored for match confidence. Only <strong>Competitors</strong> (≥{ctx.settings.competitorMatchThreshold}%) count towards demand and
            competition. Different pack sizes, sizes, colours, accessories and used items are separated automatically.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ListingsTable listings={result.listings} currency={cur} />
        </CardContent>
      </Card>

      <PriceHistoryCard stats={result.priceHistory} points={detail.priceHistory} currency={cur} />

      {intelligence ? <ObservationHistoryCard observations={intelligence.observations} signals={intelligence.signals} currency={cur} /> : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>How we searched</CardTitle>
            <CardDescription>Smart queries built from the product&apos;s identity instead of the full Amazon title.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex flex-wrap gap-1.5">
              {result.queryPlan.brand ? <Badge variant="secondary">Brand: {result.queryPlan.brand}</Badge> : null}
              {result.queryPlan.model ? <Badge variant="secondary">Model: {result.queryPlan.model}</Badge> : null}
              {result.queryPlan.size ? <Badge variant="secondary">Size: {result.queryPlan.size}</Badge> : null}
              <Badge variant="secondary">Product: {result.queryPlan.productType}</Badge>
              {result.queryPlan.keyFeature ? <Badge variant="secondary">Feature: {result.queryPlan.keyFeature}</Badge> : null}
              {result.queryPlan.gtin ? <Badge variant="secondary">GTIN: {result.queryPlan.gtin}</Badge> : null}
            </div>
            <ul className="space-y-1.5">
              {result.queryPlan.gtin ? <li className="font-mono text-xs">barcode search: {result.queryPlan.gtin}</li> : null}
              {result.queryPlan.queries.map((q) => (
                <li key={q.q} className="flex flex-wrap items-baseline gap-2">
                  <span className="font-mono text-xs">&ldquo;{q.q}&rdquo;</span>
                  <span className="text-[11px] text-muted-foreground">{q.strategy}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Data sources &amp; notes</CardTitle>
            <CardDescription>Analysed {new Date(result.calculatedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex flex-wrap gap-1.5">
              {result.sources.map((s) => (
                <SourceBadge key={s} source={s} />
              ))}
            </div>
            {result.notes.length ? (
              <ul className="space-y-1 text-xs text-muted-foreground">
                {result.notes.map((n) => (
                  <li key={n}>• {n}</li>
                ))}
              </ul>
            ) : null}
            {detail.history.length > 1 ? (
              <div className="space-y-1.5 border-t pt-3">
                <div className="text-xs font-medium text-muted-foreground">Previous analyses</div>
                {detail.history.slice(0, 6).map((h) => (
                  <Link key={h.id} href={`/products/${product.id}?analysis=${h.id}`} className="flex items-center justify-between gap-2 rounded px-1 py-0.5 text-xs hover:bg-muted">
                    <span className="text-muted-foreground">{new Date(h.calculatedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span>
                    <span className="flex items-center gap-2">
                      <span className="tabular">{h.opportunityScore ?? "—"}</span>
                      <VerdictBadge code={h.verdict} />
                    </span>
                  </Link>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
