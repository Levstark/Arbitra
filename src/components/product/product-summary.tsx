import Link from "next/link";
import type { ProductBrief } from "@/lib/analyst/brief";
import { DECISION_TONE, STRENGTH_TONE } from "@/lib/analyst/decision";
import type { ProductSummary, SummaryTile, TileTone } from "@/lib/market/summary";
import type { MarketResearchState } from "@/lib/market/research";
import { PERIOD_LABELS, PERIOD_LONG, PERIODS } from "@/lib/market/types";
import { Chip, VerdictChip } from "@/components/system/verdict";
import { ProductImage } from "./product-image";
import { MarketResearchDialog } from "./market-research-dialog";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/domain/format";
import { cn } from "@/lib/utils";

const TILE_TEXT: Record<TileTone, string> = { good: "text-good", info: "text-info", warn: "text-warn", bad: "text-bad", muted: "text-muted-foreground" };

function MetricRow({ tile }: { tile: SummaryTile }) {
  // Asking prices belong in the detailed ACTIVE MARKET view, never in the sold-price row.
  const asking = tile.key === "price" && /ASKING/i.test(tile.detail);
  const missing = tile.state === "gap" || asking;
  const label = tile.key === "price" ? "Typical sold price" : tile.key === "profit" ? "Estimated profit" : tile.key === "trend" ? "Momentum" : tile.label;
  const waiting = tile.key === "profit" ? "Waiting for selling price" : tile.key === "rank" ? "Building market benchmark" : tile.key === "trend" ? "Building history" : "Waiting for market data";
  return <div className="flex min-h-11 min-w-0 items-center justify-between gap-5 border-b border-border/50 py-2.5 last:border-0" data-testid={`tile-${tile.key}`} data-state={missing ? "gap" : tile.state}>
    <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
    <dd className="min-w-0 text-right">
      <span className={cn("block text-sm font-medium break-words", missing ? "text-muted-foreground" : TILE_TEXT[tile.tone])} data-testid={`tile-${tile.key}-value`}>{missing ? waiting : tile.value}</span>
      {!missing && tile.key === "profit" ? <span className="block text-[11px] text-muted-foreground">{tile.detail}</span> : null}
    </dd>
  </div>;
}

/** One decision and one next action. The complete evidence and rationale remain in Advanced details. */
export function ProductSummaryView({ productId, product, brief, summary, research }: {
  productId: string;
  product: { title: string; imageUrl: string | null; sourceLabel: string; sourceCost: number | null; currency: string };
  brief: Pick<ProductBrief, "decision" | "decisionLabel" | "headline" | "decisionMeaning" | "strength" | "strengthLabel">;
  summary: ProductSummary;
  research: MarketResearchState;
}) {
  const hasMarket = research.freshness.at !== null;
  const keys = hasMarket ? ["demand", "trend", "competition", "price", "profit", "rank"] : ["demand", "competition", "price", "profit"];
  const metrics = keys.map((key) => summary.tiles.find((tile) => tile.key === key)).filter((tile): tile is SummaryTile => Boolean(tile));
  const why = hasMarket ? summary.why.slice(0, 3) : ["We do not yet have enough matched eBay sales evidence."];
  const capturedAt = research.freshness.at ? new Date(research.freshness.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : null;
  return <div className="mx-auto max-w-4xl space-y-5" data-testid="product-summary">
    <section aria-label="Product and verdict" className="space-y-4">
      <div className="flex items-center gap-4 sm:gap-6">
        <div className="size-24 shrink-0 overflow-hidden rounded-xl border border-border/60 bg-surface-1 p-2 sm:size-36">
          <ProductImage src={product.imageUrl} alt={product.title} className="size-full rounded-lg object-contain" />
        </div>
        <div className="min-w-0 space-y-2">
          <h1 className="text-base leading-snug font-semibold text-balance break-words sm:text-2xl">{product.title}</h1>
          <p className="text-sm text-muted-foreground">{product.sourceLabel} <span aria-hidden>·</span> <span className="font-mono text-foreground">{product.sourceCost !== null ? formatMoney(product.sourceCost, product.currency) : "Source price not captured"}</span></p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span data-testid="header-decision"><VerdictChip verdict={brief.decisionLabel} tone={DECISION_TONE[brief.decision]} size="lg" data-testid="summary-decision" /></span>
        {brief.strength !== "RESEARCH_REQUIRED" ? <Chip tone={STRENGTH_TONE[brief.strength]} className="font-mono text-[11px] uppercase" data-testid="summary-strength">Evidence: {brief.strengthLabel}</Chip> : null}
      </div>
      <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground" data-testid="summary-headline">{hasMarket ? brief.headline : product.sourceCost !== null ? "We know the product and source cost. We still need eBay market evidence." : "We know the product. Add its source cost and capture eBay market evidence."}</p>
      {capturedAt ? <p className="text-xs text-muted-foreground" data-testid="market-freshness"><span className={cn("font-mono", research.freshness.label === "STALE" ? "text-warn" : "text-core")}>{research.freshness.label} MARKET DATA</span> <span aria-hidden>·</span> <time dateTime={research.freshness.at!}>{capturedAt}</time></p> : null}
      <div data-testid="summary-next">
        {research.nextAction === "CREATE_LISTING" ? <Button asChild className="min-h-11 w-full sm:w-auto" data-testid="primary-market-action"><Link href={`/studio/listing?product=${productId}`}>CREATE LISTING</Link></Button> : <MarketResearchDialog productId={productId} title={product.title} query={research.query} action={research.nextAction} />}
      </div>
    </section>

    <section aria-label="Market snapshot" className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="period-selector">
        <nav aria-label="Time period" className="inline-flex gap-1 rounded-lg border border-border bg-surface-1 p-1">
          {PERIODS.filter((p) => p !== "6m" && p !== "1y" || research.historyReady[p]).map((p) => <Link key={p} href={p === "30d" ? `/products/${productId}` : `/products/${productId}?period=${p}`} scroll={false} replace aria-current={p === summary.period ? "true" : undefined} aria-label={`${PERIOD_LABELS[p]} — ${PERIOD_LONG[p]}`} data-testid={`period-${p}`} className={cn("inline-flex min-h-11 min-w-12 items-center justify-center rounded-md px-3 font-mono text-xs font-semibold", p === summary.period ? "bg-core/15 text-foreground ring-1 ring-core/60 ring-inset" : "text-muted-foreground hover:bg-surface-2 hover:text-foreground")}>{PERIOD_LABELS[p]}</Link>)}
        </nav>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] tracking-wide text-muted-foreground">
          {(["6m", "1y"] as const).filter((p) => !research.historyReady[p]).map((p) => <span key={p} data-testid={`period-${p}`} aria-disabled="true">{PERIOD_LABELS[p]} · BUILDING HISTORY</span>)}
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground" data-testid="period-note">{PERIOD_LONG[summary.period]} · observed market</p>
      <dl className="px-1" data-testid="summary-tiles">{metrics.map((tile) => <MetricRow key={tile.key} tile={tile} />)}</dl>
    </section>

    <section aria-label="Why" className="space-y-2 border-t border-border/60 pt-4" data-testid="summary-why">
      <h2 className="label-caps text-core">Why</h2>
      <ul className="space-y-1.5 text-sm leading-snug text-muted-foreground">{why.map((text) => <li key={text} className="flex gap-2"><span className="mt-[7px] size-1 shrink-0 rounded-full bg-core" aria-hidden /><span className="line-clamp-2">{text}</span></li>)}</ul>
    </section>
  </div>;
}
