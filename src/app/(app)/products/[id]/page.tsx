import { VaultSync } from "@/components/obsidian/vault-controls";
import Link from "next/link";
import { ResearchActions } from "@/components/product/research-actions";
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
import { Metric } from "@/components/system/metric";
import { ConfidenceMeter } from "@/components/system/meter";
import { Freshness } from "@/components/system/status";
import { VerdictChip } from "@/components/system/verdict";
import { ProductExternalPanel } from "@/components/external/product-external-panel";
import { getProductExternalView, type ProductExternalView } from "@/lib/services/external/view-service";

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
        <VaultSync id={product.id} />
        <p className="text-sm text-muted-foreground">This product hasn&apos;t been analysed yet.</p>
      </div>
    );
  }
  if (result.product.source === "unavailable") return <div className="mx-auto max-w-3xl space-y-5">
    <p className="label-caps text-core">PRODUCT IDENTIFIED</p>
    <h1 className="text-xl font-semibold">PRODUCT DETAILS NOT CAPTURED YET</h1>
    <p className="font-mono">{result.product.asin ? `ASIN: ${result.product.asin}` : result.product.sourceProductId}</p>
    <p className="text-muted-foreground">The URL identifies this product; it does not provide its title, price or features. Capture the public product page or add the facts below. This research record is saved, but analysis is not complete.</p>
    <div className="surface-panel space-y-3 rounded-lg p-4"><p className="font-medium">RESEARCH REQUIRED</p><ResearchActions url={result.product.url} productId={product.id} /><a className="inline-flex min-h-11 items-center text-core underline" href={result.product.url} target="_blank" rel="noopener noreferrer">Open Amazon / source page to capture</a><p className="text-sm text-muted-foreground">Use Browser Companion on that page, review the captured fields, save, then refresh this record. Matching ASINs link automatically.</p></div>
    <RefreshButton productId={product.id} />
    <VaultSync id={product.id} />
    <div className="flex flex-wrap gap-4"><Link className="text-core underline" href={`/studio/listing?product=${product.id}`}>Listing Studio</Link><Link className="text-core underline" href={`/studio/bulk?product=${product.id}`}>Bulk Listing Studio</Link></div>
  </div>;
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
  let external: ProductExternalView | null = null;
  try {
    external = await getProductExternalView(user.id, product.id);
  } catch (err) {
    // External intelligence is optional — the page renders without it (e.g. before migration 0010).
    console.warn(JSON.stringify({ event: "product-external-failed", error: err instanceof Error ? err.message : String(err) }));
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0 space-y-1.5">
          <Link href="/analyse" className="label-caps inline-flex items-center gap-1 hover:text-foreground">
            <ArrowLeft className="size-3" aria-hidden /> Product intelligence
          </Link>
          <h1 className="line-clamp-2 text-lg font-semibold tracking-tight text-balance sm:text-xl">{product.title}</h1>
          <div className="flex flex-wrap items-center gap-2">
            {intelligence ? <VerdictChip verdict={intelligence.intel.classification.code} size="md" /> : <VerdictBadge code={result.verdict.code} />}
            {result.isDemo ? <VerdictChip verdict="DEMO DATA" tone="warn" /> : null}
            <Freshness at={result.calculatedAt} now={new Date()} label="analysed" />
          </div>
        </div>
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
          <Button asChild variant="outline" size="sm"><Link href={`/studio/listing?product=${product.id}`}>Listing Studio</Link></Button>
          <Button asChild variant="outline" size="sm"><Link href={`/studio/bulk?product=${product.id}`}>Bulk Listing Studio</Link></Button>
          <WatchButton productId={product.id} watched={!!detail.watch} />
          <AlertsDialog productId={product.id} alerts={detail.alerts.map((a) => ({ id: a.id, type: a.type, threshold: a.threshold, active: a.active }))} />
          <RefreshButton productId={product.id} />
        </div>
      </div>

      <VaultSync id={product.id} />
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

      <section aria-label="Key readings" className="surface-panel grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg px-4 py-3 sm:grid-cols-3 lg:grid-cols-6">
        <Metric label="Opportunity" value={intelligence?.intel.opportunity.score ?? result.opportunity} unit="/100" tone="core" />
        <Metric label="Demand" value={intelligence?.intel.scores.demand.score ?? null} unit="/100" hint={intelligence?.intel.historicalSalesUnavailable ? "no sold data" : "scored from sold data"} />
        <Metric label="Competition" value={intelligence?.intel.scores.competition.score ?? null} unit="/100" hint={intelligence?.evidence?.research?.sellerCount != null ? `${intelligence.evidence.research.sellerCount} sellers in imported research` : result.listings.length ? `${result.competition.uniqueSellers} sellers` : "MARKET EVIDENCE REQUIRED"} />
        <Metric label="Est. margin" value={result.profit.result ? Math.round(result.profit.result.marginPct * 10) / 10 : null} unit="%" tone={result.profit.result && result.profit.result.marginPct >= ctx.settings.minMarginPct ? "good" : "default"} hint={`min ${ctx.settings.minMarginPct}%`} />
        <Metric label="Risk" value={intelligence?.intel.scores.risk.score ?? null} unit="/100" hint="lower is better" />
        <div className="col-span-2 sm:col-span-1">
          <ConfidenceMeter score={intelligence?.intel.confidence.score ?? result.dataConfidence.score} level={intelligence?.intel.confidence.level} label="Data confidence" />
        </div>
      </section>

      <nav aria-label="Sections" className="sticky top-14 z-20 -mx-3 overflow-x-auto border-y border-border/70 bg-background/85 px-3 py-1.5 backdrop-blur sm:-mx-5 sm:px-5 md:-mx-8 md:px-8">
        <ul className="flex gap-1 text-xs whitespace-nowrap">
          {[
            ["#overview", "Overview"],
            ...(intelligence
              ? [
                  ["#intelligence", "Intelligence"],
                  ["#evidence", "Evidence"],
                ]
              : []),
            ["#demand", "Demand"],
            ["#competition", "Competition"],
            ["#profit", "Profit"],
            ["#listings", "Listings"],
            ["#history", "History"],
            ...(external ? [["#external", "External"]] : []),
            ["#method", "Method"],
          ].map(([href, label]) => (
            <li key={href}>
              <a href={href} className="inline-flex rounded-md px-2.5 py-1.5 font-medium text-muted-foreground hover:bg-surface-2 hover:text-foreground">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div id="overview" className="grid scroll-mt-28 gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <SourceProductCard product={result.product} />
        <div className="space-y-6">
          <OpportunityPanel result={result} />
          <ExplainPanel productId={product.id} />
        </div>
      </div>

      {intelligence ? <OpportunityIntelligenceCard intel={intelligence.intel} productId={product.id} /> : null}
      {intelligence ? <div id="evidence"><ImportedEvidenceCard evidence={intelligence.evidence} applied={intelligence.intel.importedEvidence.applied} note={intelligence.intel.importedEvidence.note} /></div> : null}

      <DemandPanel result={result} />
      <CompetitionPanel result={result} />

      <div>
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
      </div>

      <Card id="listings" className="scroll-mt-28">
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

      <div id="history" className="scroll-mt-28 space-y-5">
        <PriceHistoryCard stats={result.priceHistory} points={detail.priceHistory} currency={cur} />
        {intelligence ? <ObservationHistoryCard observations={intelligence.observations} signals={intelligence.signals} currency={cur} /> : null}
      </div>

      {external ? (
        <ProductExternalPanel
          productId={product.id}
          isDemo={external.isDemo}
          query={external.query}
          hasBarcode={external.hasBarcode}
          items={external.items}
          connectors={external.connectors}
          nowIso={new Date().toISOString()}
        />
      ) : null}

      <div id="method" className="grid scroll-mt-28 gap-5 lg:grid-cols-2">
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
