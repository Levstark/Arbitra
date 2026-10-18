import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { ProductBrief } from "@/lib/analyst/brief";
import { DECISION_TONE, STRENGTH_TONE } from "@/lib/analyst/decision";
import type { ProductSummary, SummaryTile, TileTone } from "@/lib/market/summary";
import type { ResearchPlan } from "@/lib/market/orchestrator";
import { EVIDENCE_LABELS, PERIOD_LABELS, PERIOD_LONG, PERIODS } from "@/lib/market/types";
import { Chip, VerdictChip } from "@/components/system/verdict";
import { ProductImage } from "./product-image";
import { MarketResearchDialog } from "./market-research-dialog";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/domain/format";
import { cn } from "@/lib/utils";

const TILE_TEXT: Record<TileTone, string> = { good: "text-good", info: "text-info", warn: "text-warn", bad: "text-bad", muted: "text-muted-foreground" };

function ago(at: string, now: Date): string {
  const mins = Math.max(0, Math.round((now.getTime() - Date.parse(at)) / 60_000));
  if (mins < 1) return "captured just now";
  if (mins < 60) return `captured ${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 48) return `captured ${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  return `captured ${d} days ago`;
}

function MetricRow({ tile }: { tile: SummaryTile }) {
  // asking prices belong to the active-market view (Advanced), never in the sold-price row
  const asking = tile.key === "price" && /ASKING/i.test(tile.detail);
  const missing = tile.state === "gap" || asking;
  const stale = /STALE/.test(tile.value);
  const label = tile.key === "price" ? "Typical sold price" : tile.key === "profit" ? "Est. profit" : tile.key === "trend" ? "Momentum" : tile.label;
  const waiting = stale ? "Refresh market data" : tile.key === "profit" ? "Waiting for selling price" : tile.key === "rank" ? "Building market benchmark" : tile.key === "trend" ? "Building history" : "Waiting for market data";
  return (
    <div className="flex min-h-11 min-w-0 items-center justify-between gap-5 border-b border-border/50 py-2.5 last:border-0" data-testid={`tile-${tile.key}`} data-state={missing ? "gap" : tile.state}>
      <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">
        <span className={cn("block text-sm font-semibold break-words", missing ? "font-normal text-muted-foreground" : TILE_TEXT[tile.tone])} data-testid={`tile-${tile.key}-value`}>
          {missing ? waiting : tile.value}
        </span>
        {!missing && (tile.key === "profit" || tile.key === "rank") ? <span className="block text-[11px] leading-snug text-muted-foreground">{tile.key === "rank" ? "among comparable products Arbitra has observed" : tile.detail}</span> : null}
      </dd>
    </div>
  );
}

/**
 * The product page's first screen: product, ONE verdict with its evidence strength, market-data
 * freshness, ONE primary action, a short list of answers (demand, momentum, competition, sold price,
 * profit, rank), WHY (≤ 3 lines) and at most two follow-ups. Everything technical is in Advanced.
 */
export function ProductSummaryView({ productId, product, brief, summary, plan, now }: {
  productId: string;
  product: { title: string; imageUrl: string | null; sourceLabel: string; sourceCost: number | null; currency: string };
  brief: Pick<ProductBrief, "decision" | "decisionLabel" | "headline" | "strength" | "opportunityScore">;
  summary: ProductSummary;
  plan: ResearchPlan;
  now: Date;
}) {
  const research = plan.research;
  const hasMarket = research.freshness.at !== null;
  const keys = hasMarket ? ["demand", "trend", "competition", "price", "profit", "rank"] : ["demand", "competition", "price", "profit"];
  const metrics = keys.map((key) => summary.tiles.find((tile) => tile.key === key)).filter((tile): tile is SummaryTile => Boolean(tile));
  const why = summary.why.slice(0, 3);
  const stale = research.freshness.label === "STALE";
  const showScore = brief.decision !== "RESEARCH_REQUIRED" && brief.opportunityScore !== null;
  const a = plan.nextAction;
  const headline = !hasMarket ? (product.sourceCost !== null ? "We know the product and source cost. We need recent eBay market evidence." : "We know the product. We need its source cost and recent eBay market evidence.") : brief.headline;
  return (
    <div className="mx-auto max-w-4xl space-y-5" data-testid="product-summary">
      <section aria-label="Product and verdict" className="space-y-4">
        <div className="flex items-center gap-4 sm:gap-6">
          <div className="size-24 shrink-0 overflow-hidden rounded-xl border border-border/60 bg-surface-1 p-2 sm:size-32">
            <ProductImage src={product.imageUrl} alt={product.title} size={128} priority className="size-full rounded-lg object-contain" />
          </div>
          <div className="min-w-0 space-y-1.5">
            <h1 className="line-clamp-3 text-base leading-snug font-semibold text-balance break-words sm:text-2xl">{product.title}</h1>
            <p className="text-sm text-muted-foreground" data-testid="summary-source">
              {product.sourceLabel} <span aria-hidden>·</span> <span className="font-mono text-foreground">{product.sourceCost !== null ? formatMoney(product.sourceCost, product.currency) : "source price not captured"}</span>
            </p>
          </div>
        </div>

        <div className="space-y-2 rounded-xl border border-border/70 bg-surface-1/60 px-4 py-4 text-center sm:px-6">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span data-testid="header-decision">
              <VerdictChip verdict={brief.decisionLabel} tone={DECISION_TONE[brief.decision]} size="lg" data-testid="summary-decision" />
            </span>
            {showScore ? <span className="font-mono text-lg font-semibold tabular-nums" data-testid="summary-score">{brief.opportunityScore}/100</span> : null}
          </div>
          {brief.strength !== "RESEARCH_REQUIRED" ? (
            <Chip tone={STRENGTH_TONE[brief.strength]} className="mx-auto font-mono text-[11px] uppercase" data-testid="summary-strength">
              Evidence: {EVIDENCE_LABELS[brief.strength]}
            </Chip>
          ) : null}
          <p className="mx-auto max-w-xl text-sm leading-relaxed text-muted-foreground" data-testid="summary-headline">{headline}</p>
          {hasMarket ? (
            <p className="text-xs" data-testid="market-freshness">
              <span className={cn("font-mono font-semibold", stale ? "text-warn" : "text-core")}>{research.freshness.label} MARKET DATA</span> <span aria-hidden className="text-muted-foreground">·</span>{" "}
              <time className="text-muted-foreground" dateTime={research.freshness.at!}>{ago(research.freshness.at!, now)}</time>
            </p>
          ) : null}
          <div className="space-y-1.5 pt-1" data-testid="summary-next">
            {a.kind === "GET_EBAY_MARKET_DATA" || a.kind === "REFRESH_MARKET_DATA" ? (
              <MarketResearchDialog productId={productId} title={product.title} query={plan.query} action={a.kind} />
            ) : (
              <Button asChild className="min-h-11 w-full sm:w-auto" data-testid="primary-market-action">
                <Link href={a.href ?? `/products/${productId}`}>{a.label}</Link>
              </Button>
            )}
            {/* one sentence on what the action does — only once there is market data to act on */}
            {hasMarket ? <p className="mx-auto max-w-md text-[11px] leading-snug text-muted-foreground" data-testid="next-why">{a.why}</p> : null}
          </div>
        </div>
      </section>

      <section aria-label="Market snapshot" className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="period-selector">
          <nav aria-label="Time period" className="inline-flex gap-1 rounded-lg border border-border bg-surface-1 p-1">
            {PERIODS.filter((p) => (p !== "6m" && p !== "1y") || research.historyReady[p]).map((p) => (
              <Link
                key={p}
                href={p === "30d" ? `/products/${productId}` : `/products/${productId}?period=${p}`}
                scroll={false}
                replace
                aria-current={p === summary.period ? "true" : undefined}
                aria-label={`${PERIOD_LABELS[p]} — ${PERIOD_LONG[p]}`}
                data-testid={`period-${p}`}
                className={cn("inline-flex min-h-11 min-w-12 items-center justify-center rounded-md px-3 font-mono text-xs font-semibold", p === summary.period ? "bg-core/15 text-foreground ring-1 ring-core/60 ring-inset" : "text-muted-foreground hover:bg-surface-2 hover:text-foreground")}
              >
                {PERIOD_LABELS[p]}
              </Link>
            ))}
          </nav>
          <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10.5px] tracking-wide text-muted-foreground">
            {(["6m", "1y"] as const)
              .filter((p) => !research.historyReady[p])
              .map((p) => (
                <span key={p} data-testid={`period-${p}`} aria-disabled="true" title="Arbitra builds longer history from your repeated captures">
                  {PERIOD_LABELS[p]} · BUILDING HISTORY
                </span>
              ))}
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground" data-testid="period-note">
          {PERIOD_LONG[summary.period].charAt(0).toUpperCase() + PERIOD_LONG[summary.period].slice(1)} · observed eBay market
        </p>
        <dl className="px-1" data-testid="summary-tiles">
          {metrics.map((tile) => (
            <MetricRow key={tile.key} tile={tile} />
          ))}
        </dl>
      </section>

      <section aria-label="Why" className="space-y-2 border-t border-border/60 pt-4" data-testid="summary-why">
        <h2 className="label-caps text-core">Why</h2>
        <ul className="space-y-1.5 text-sm leading-snug">
          {why.map((text) => (
            <li key={text} className="flex gap-2">
              <span className="mt-[7px] size-1 shrink-0 rounded-full bg-core" aria-hidden />
              <span>{text}</span>
            </li>
          ))}
        </ul>
      </section>

      {plan.followUps.length ? (
        <section aria-label="Then" className="space-y-1.5 border-t border-border/60 pt-4" data-testid="summary-followups">
          <h2 className="label-caps text-muted-foreground">Then</h2>
          <ul className="space-y-1 text-sm">
            {plan.followUps.map((f) => (
              <li key={f.label}>
                {f.href ? (
                  <Link href={f.href} className="inline-flex min-h-11 items-center gap-1 text-core underline-offset-2 hover:underline">
                    {f.label} <ArrowRight className="size-3.5" aria-hidden />
                  </Link>
                ) : (
                  <span>{f.label}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
