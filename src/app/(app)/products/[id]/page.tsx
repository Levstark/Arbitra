import { ProductMonitoring } from "@/components/monitoring/streams";
import { VaultSync } from "@/components/obsidian/vault-controls";
import Link from "next/link";
import { Suspense } from "react";
import { ResearchActions } from "@/components/product/research-actions";
import { DecisionBrief } from "@/components/product/decision-brief";
import { productBrief, type ProductBrief } from "@/lib/analyst/brief";
import { DECISION_TONE, STRENGTH_TONE } from "@/lib/analyst/decision";
import { getProductCase } from "@/lib/services/analyst/product-case-service";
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
import { getProductIntelligence, type ProductIntelligence } from "@/lib/services/intelligence/intelligence-service";
import { OpportunityIntelligenceCard } from "@/components/intelligence/opportunity/opportunity-card";
import { ObservationHistoryCard } from "@/components/intelligence/opportunity/observation-history-card";
import { ImportedEvidenceCard } from "@/components/intelligence/opportunity/imported-evidence-card";
import { Freshness } from "@/components/system/status";
import { Chip, VerdictChip } from "@/components/system/verdict";
import { ProductExternalPanel } from "@/components/external/product-external-panel";
import { getProductExternalView, type ProductExternalView } from "@/lib/services/external/view-service";
import { computeProductMarketView, getProductMarketView, loadProductMarketInput, type ProductMarketView } from "@/lib/services/market/market-intelligence-service";
import { productSummary, type ProductSummary } from "@/lib/market/summary";
import { parsePeriod } from "@/lib/market/types";
import { ProductSummaryView } from "@/components/product/product-summary";
import { SecondaryActions } from "@/components/product/secondary-actions";
import { AdvancedDetails } from "@/components/product/advanced-details";
import { MarketDetails } from "@/components/product/market-details";
import { orchestrateResearch, type ResearchPlan } from "@/lib/market/orchestrator";
import { ResearchEvidenceList } from "@/components/product/research-evidence";

export const dynamic = "force-dynamic";

export default async function ProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ analysis?: string; period?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const { analysis: analysisId, period: periodParam } = await searchParams;
  let period = parsePeriod(periodParam);
  // settings are independent of the product: read them while the product loads
  const ctxPromise = getUserContext(user.id);
  ctxPromise.catch(() => {});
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
    <div className="surface-panel space-y-3 rounded-lg p-4" data-testid="url-only-steps">
      <p className="flex flex-wrap items-center gap-2"><VerdictChip verdict="RESEARCH REQUIRED" tone="warn" size="md" /><span className="text-sm text-muted-foreground">Nothing about its price, demand or competition is known yet — nothing is guessed.</span></p>
      <ol className="list-decimal space-y-1.5 pl-5 text-sm">
        <li><a className="text-core underline" href={result.product.url} target="_blank" rel="noopener noreferrer">Open the product page</a> in Chrome.</li>
        <li>Click the Arbitra Companion and save the capture (price, delivery, stock, reviews are read only when you press it).</li>
        <li>Come back here and press <strong>Refresh data</strong> — the same ASIN links automatically.</li>
      </ol>
      <p className="text-xs text-muted-foreground">No companion? Use one of these instead:</p>
      <ResearchActions url={result.product.url} productId={product.id} onProductPage />
    </div>
    <RefreshButton productId={product.id} />
    <VaultSync id={product.id} />
    <div className="flex flex-wrap gap-4"><Link className="text-core underline" href={`/studio/listing?product=${product.id}`}>Listing Studio</Link><Link className="text-core underline" href={`/studio/bulk?product=${product.id}`}>Bulk Listing Studio</Link></div>
  </div>;
  const ctx = await ctxPromise;
  const overrides = product.overrides as { supplierPrice?: number; targetSalePrice?: number; shippingCost?: number; otherCosts?: number };
  const cur = result.product.currency;
  const casePromise = detail.isLatest ? getProductCase(user.id, product.id, new Date()).catch(() => null) : Promise.resolve(null);
  // the market reads don't depend on the decision — start them now, compute once the decision is known
  const marketInputPromise = detail.isLatest && !result.isDemo ? loadProductMarketInput(user.id, product.id, new Date()) : null;
  marketInputPromise?.catch(() => {});
  let intelligence: ProductIntelligence | null = null;
  try {
    intelligence = await getProductIntelligence(user.id, product.id, result);
  } catch (err) {
    // Intelligence is additive — the classic analysis still renders if it fails.
    console.warn(JSON.stringify({ event: "product-intelligence-failed", error: err instanceof Error ? err.message : String(err) }));
  }
  // The decision comes from the same analyst case the Command Center, AI Analyst and agents use.
  let brief: ProductBrief | null = null;
  if (detail.isLatest) {
    try {
      const pc = await casePromise;
      if (pc) brief = productBrief(pc.case, pc.result.product, pc.settings.fees, new Date());
    } catch (err) {
      console.warn(JSON.stringify({ event: "product-brief-failed", error: err instanceof Error ? err.message : String(err) }));
    }
  }
  // the eBay market picture (same engine as the decision) and the ADHD-first summary built from both
  let marketView: ProductMarketView | null = null;
  let summary: ProductSummary | null = null;
  let plan: ResearchPlan | null = null;
  const now = new Date();
  if (brief && !result.isDemo) {
    try {
      // Merely viewing a page does not start a research session. Only the guided
      // capture status endpoint receives an explicit session start and can say LIVE.
      marketView = marketInputPromise ? computeProductMarketView(await marketInputPromise, { decision: brief.decision }) : await getProductMarketView(user.id, product.id, now, undefined, { decision: brief.decision });
      const rp = result.product;
      // 6M / 1Y stay "building history" until real history exists — never a page of empty rows
      if ((period === "6m" || period === "1y") && !marketView.research.historyReady[period]) period = "30d";
      plan = orchestrateResearch({
        productId: product.id,
        market: marketView.intel,
        evidence: intelligence?.evidence ?? null,
        decision: brief.decision,
        gaps: brief.missing,
        facts: { title: Boolean(rp.title), brand: Boolean(rp.brand), model: Boolean(rp.model), identifier: Boolean(rp.gtin || rp.asin) },
        supplierPrice: brief.profit.inputs.supplierPrice,
        productResearchAvailable: ctx.settings.productResearchAvailable,
        now,
      });
      summary = productSummary({
        productId: product.id,
        period,
        currency: cur,
        brief,
        market: marketView.intel,
        rank: marketView.rank,
        evidence: intelligence?.evidence ?? null,
        facts: { title: Boolean(rp.title), brand: Boolean(rp.brand), model: Boolean(rp.model), identifier: Boolean(rp.gtin || rp.asin), category: Boolean(rp.category) },
        supplierPricePoints: detail.priceHistory.length,
      });
    } catch (err) {
      // the classic page still renders (e.g. before migration 0013 is applied)
      console.warn(JSON.stringify({ event: "product-market-failed", error: err instanceof Error ? err.message : String(err) }));
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <Link href="/analyse" className="label-caps inline-flex items-center gap-1 hover:text-foreground">
            <ArrowLeft className="size-3" aria-hidden /> Product intelligence
          </Link>
          {!summary ? <h1 className="line-clamp-2 text-lg font-semibold tracking-tight text-balance sm:text-xl">{product.title}</h1> : null}
          {!summary ? <div className="flex flex-wrap items-center gap-2">
            {brief ? (
              <>
                <VerdictChip verdict={brief.decisionLabel} tone={DECISION_TONE[brief.decision]} size="md" data-testid="header-decision" />
                {/* the verdict panel right below carries the strength when the summary is shown */}
                {summary ? null : <Chip tone={STRENGTH_TONE[brief.strength]} className="font-mono text-[10.5px] tracking-[0.04em] uppercase">{brief.strengthLabel}</Chip>}
              </>
            ) : (
              // an earlier snapshot: its decision isn't re-derived — the latest analysis carries the current one
              <VerdictChip verdict="EARLIER SNAPSHOT" tone="muted" data-testid="header-snapshot" />
            )}
            {result.isDemo ? <VerdictChip verdict="DEMO DATA" tone="warn" /> : null}
            <Freshness at={result.calculatedAt} now={new Date()} label="analysed" />
          </div> : null}
        </div>
        <SecondaryActions collapsed={Boolean(summary)}>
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
          <Button asChild variant="outline" size="sm"><Link href={`/studio/listing?product=${product.id}`}>Listing Studio</Link></Button>
          <Button asChild variant="outline" size="sm"><Link href={`/studio/bulk?product=${product.id}`}>Bulk Listing Studio</Link></Button>
          <Button asChild variant="outline" size="sm"><Link href={`/sniper?product=${product.id}`} data-testid="open-sniper">Find suppliers</Link></Button>
        </SecondaryActions>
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

      {summary && brief && marketView && plan ? <ProductSummaryView
        productId={product.id}
        product={{ title: product.title, imageUrl: result.product.imageUrl, sourceLabel: sourceLabelOf(result.product.url), sourceCost: brief.profit.inputs.supplierPrice, currency: cur }}
        brief={brief}
        summary={summary}
        plan={plan}
        now={now}
      /> : null}
      {detail.isLatest && !result.isDemo && <Suspense fallback={<p role="status" className="text-xs">Loading monitoring summary…</p>}><ProductMonitoring userId={user.id} productId={product.id}/></Suspense>}
      <DetailsWrap advanced={Boolean(summary)}>
      {plan ? <ResearchEvidenceList plan={plan} productId={product.id} productResearchAvailable={ctx.settings.productResearchAvailable} now={now} /> : null}
      {summary && marketView ? <MarketDetails productId={product.id} intel={marketView.intel} rank={marketView.rank} period={period} currency={cur} /> : null}
      {brief ? <DecisionBrief brief={brief} currency={cur} showPolicy /> : null}

      <nav aria-label="Sections" className="sticky top-14 z-20 -mx-3 overflow-x-auto border-y border-border/70 bg-background/85 px-3 py-1.5 backdrop-blur sm:-mx-5 sm:px-5 md:-mx-8 md:px-8">
        <ul className="flex gap-1 text-xs whitespace-nowrap">
          {[
            ...(summary ? [["#research-evidence", "Research"], ["#market-details", "eBay market"]] : []),
            ["#product", "Product"],
            ...(intelligence ? [["#intelligence", "Scores"], ["#evidence", "Evidence"]] : []),
            ["#profit", "Profit"],
            ["#market", "Marketplace"],
            ["#history", "History"],
            ["#external", "External"],
            ["#knowledge", "Notes"],
            ["#method", "Method"],
          ].map(([href, label]) => (
            <li key={href}>
              <a href={href} className="inline-flex min-h-8 items-center rounded-md px-2.5 py-1.5 font-medium text-muted-foreground hover:bg-surface-2 hover:text-foreground">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div id="product" className="grid scroll-mt-28 gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <SourceProductCard product={result.product} />
        {intelligence ? (
          <div id="evidence" className="scroll-mt-28">
            <ImportedEvidenceCard evidence={intelligence.evidence} applied={intelligence.intel.importedEvidence.applied} note={intelligence.intel.importedEvidence.note} />
          </div>
        ) : (
          <OpportunityPanel result={result} />
        )}
      </div>

      {!brief && intelligence ? <OpportunityPanel result={result} /> : null}
      {intelligence ? <OpportunityIntelligenceCard intel={intelligence.intel} productId={product.id} scoresOnly={Boolean(brief)} /> : null}

      <div id="market" className="scroll-mt-28 space-y-5">
        {result.listings.length ? (
          <>
            <OpportunityPanel result={result} />
            <ExplainPanel productId={product.id} />
            <DemandPanel result={result} />
            <CompetitionPanel result={result} />
          </>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Marketplace listing data</CardTitle>
              <CardDescription>
                <strong className="font-mono text-foreground">UNAVAILABLE</strong> — no eBay listings were returned (the official eBay API isn&apos;t connected). Nothing is estimated in their place. Demand and competition above come from the evidence you
                captured or imported.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <Link className="inline-flex min-h-8 items-center text-core underline-offset-2 hover:underline" href={`/data?tab=research`}>Import eBay Product Research</Link>
              <Link className="inline-flex min-h-8 items-center text-core underline-offset-2 hover:underline" href={`/companion?product=${product.id}`}>Capture competitor listings you view</Link>
            </CardContent>
          </Card>
        )}
      </div>

      <div>
      <ProfitCalculator
        productId={product.id}
        currency={cur}
        fees={ctx.settings.fees}
        minProfit={ctx.settings.minProfit}
        minMarginPct={ctx.settings.minMarginPct}
        initial={{
          supplierPrice: overrides.supplierPrice ?? brief?.profit.inputs.supplierPrice ?? result.profit.supplierPrice.value,
          supplierShipping: brief?.profit.inputs.supplierShipping ?? result.profit.supplierShipping.value,
          salePrice: overrides.targetSalePrice ?? brief?.profit.inputs.salePrice ?? result.profit.targetSalePrice.value,
          shippingCost: overrides.shippingCost ?? ctx.settings.fees.postageCostPerOrder ?? null,
          otherCosts: overrides.otherCosts ?? ctx.settings.fees.otherCostsPerOrder,
        }}
        salePriceNote={overrides.targetSalePrice != null ? "Your saved target (USER ASSUMPTION)" : brief?.profit.inputs.salePriceNote}
      />
      </div>

      {result.listings.length ? <Card id="listings" className="scroll-mt-28">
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
      </Card> : null}

      <div id="history" className="scroll-mt-28 space-y-5">
        <PriceHistoryCard stats={result.priceHistory} points={detail.priceHistory} currency={cur} />
        {intelligence ? <ObservationHistoryCard observations={intelligence.observations} signals={intelligence.signals} currency={cur} /> : null}
      </div>

      <Suspense fallback={<p role="status" className="text-xs text-muted-foreground">Loading saved context…</p>}>
        <SavedExternalContext userId={user.id} productId={product.id} />
      </Suspense>

      <div id="knowledge" className="scroll-mt-28">
        <VaultSync id={product.id} />
      </div>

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
                      <span className="text-muted-foreground">opportunity</span>
                      <span className="tabular">{h.opportunityScore ?? "—"}</span>
                    </span>
                  </Link>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>
      </DetailsWrap>
    </div>
  );
}

/** Detail sections: under a closed "Advanced details" when the summary is shown, as they are otherwise. */
function DetailsWrap({ advanced, children }: { advanced: boolean; children: React.ReactNode }) {
  return advanced ? <AdvancedDetails>{children}</AdvancedDetails> : <>{children}</>;
}

/** "Amazon" or the supplier's domain — never throws on an odd URL. */
function sourceLabelOf(url: string | null | undefined): string {
  if (!url) return "Supplier";
  if (/amazon\./i.test(url)) return "Amazon";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "Supplier";
  }
}

async function SavedExternalContext({ userId, productId }: { userId: string; productId: string }) {
  let external: ProductExternalView | null = null;
  try { external = await getProductExternalView(userId, productId); } catch { return <p className="text-xs text-muted-foreground">Saved external context is temporarily unavailable. Your product evidence is unchanged.</p>; }
  if (!external) return null;
  return <ProductExternalPanel productId={productId} isDemo={external.isDemo} query={external.query} hasBarcode={external.hasBarcode} items={external.items} connectors={external.connectors} nowIso={new Date().toISOString()} />;
}
