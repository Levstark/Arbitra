import Link from "next/link";
import { ScanSearch, Users } from "lucide-react";
import type { AnalysisSummary } from "@/lib/services/reports-service";
import { formatMoney } from "@/lib/domain/format";
import { VerdictBadge } from "@/components/metrics/verdict-badge";
import { VerdictChip } from "@/components/system/verdict";
import { DECISION_LABELS, DECISION_TONE, STRENGTH_LABELS } from "@/lib/analyst/decision";
import type { ProductDecisionSummary } from "@/lib/services/analyst/product-case-service";
import { ScoreNumber } from "@/components/metrics/score";
import { SourceBadge } from "@/components/metrics/source-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ProductImage } from "./source-product-card";
import { QuickSaveButton } from "./product-actions";

/** A product's analysis at a glance: verdict, the four readings, and what is (and is not) known. */
export function ProductCard({ item, currency, decision }: { item: AnalysisSummary; currency: string; decision?: ProductDecisionSummary }) {
  const a = item;
  const d = decision;
  const demand = d ? d.demand : a.demand;
  const competition = d ? d.competition : a.competition;
  const profit = d ? d.profitability : a.profit;
  const opportunity = d ? d.opportunity : a.opportunity;
  const net = d ? d.netProfit : a.estimatedProfit;
  const margin = d ? d.marginPct : a.estimatedMargin;
  const sold = d ? d.sold30 : a.sales30;
  const sellers = d ? d.sellers : a.uniqueSellers;
  return (
    <Card className="group gap-0 overflow-hidden py-0 transition-colors hover:border-core/40">
      <Link href={`/products/${a.productId}`} className="flex gap-3.5 p-3.5 focus-visible:outline-none sm:gap-4 sm:p-4">
        <div className="size-16 shrink-0 sm:size-20">
          <ProductImage src={a.imageUrl} alt="" size={80} className="size-16 rounded-md border border-border/60 bg-surface-2 object-contain sm:size-20" />
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="line-clamp-2 text-sm leading-snug font-medium group-hover:text-foreground">{a.title}</div>
          <div className="font-mono text-[11px] text-muted-foreground tabular">
            Supplier {formatMoney(a.sourcePrice, currency)}{a.medianPrice !== null ? ` · eBay median ${formatMoney(a.medianPrice, currency)}` : ""}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {d ? <VerdictChip verdict={DECISION_LABELS[d.decision]} tone={DECISION_TONE[d.decision]} /> : <VerdictBadge code={a.verdict} />}
            {d ? <span className="text-[10.5px] text-muted-foreground">{STRENGTH_LABELS[d.strength]}</span> : null}
            {a.isDemo ? <SourceBadge source="demo" /> : null}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="label-caps text-[9.5px]">Opportunity</div>
          <ScoreNumber score={opportunity} className="font-mono text-2xl" />
        </div>
      </Link>
      <dl className="grid grid-cols-3 divide-x divide-border/70 border-t border-border/70 bg-surface-1/40 text-center">
        <div className="px-2 py-1.5">
          <dt className="label-caps text-[9.5px]">Demand</dt>
          <dd className="font-mono text-sm">
            <ScoreNumber score={demand} />
          </dd>
        </div>
        <div className="px-2 py-1.5">
          <dt className="label-caps text-[9.5px]">Competition</dt>
          <dd className="font-mono text-sm">
            <ScoreNumber score={competition} kind="lower-better" />
          </dd>
        </div>
        <div className="px-2 py-1.5">
          <dt className="label-caps text-[9.5px]">Profit</dt>
          <dd className="font-mono text-sm">
            <ScoreNumber score={profit} />
          </dd>
        </div>
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-border/70 px-3.5 py-2 text-[11px] sm:px-4">
        <span className="text-muted-foreground tabular">
          {sold === null ? "Sold data unavailable" : `≈ ${sold} sold / 30 days${d?.sold30Scope === "search" ? " (search)" : d?.sold30Scope === "own" ? " (yours)" : ""}`} · {sellers === null ? "Competition unavailable" : `${sellers} competing seller${sellers === 1 ? "" : "s"}`}
        </span>
        <span className="font-mono tabular">
          {net !== null ? (
            <>
              <span className="font-semibold">{formatMoney(net, currency)}</span> <span className="text-muted-foreground">· {margin === null ? "—" : `${Math.round(margin)}%`}</span>
            </>
          ) : (
            <span className="text-muted-foreground">Profit —</span>
          )}
        </span>
      </div>
      <div className="flex gap-1 border-t border-border/70 px-1.5 py-1">
        <Button asChild variant="ghost" size="sm" className="flex-1">
          <Link href={`/products/${a.productId}`}>
            <ScanSearch /> Analyse
          </Link>
        </Button>
        <Button asChild variant="ghost" size="sm" className="flex-1">
          <Link href={`/competitors?product=${a.productId}`}>
            <Users /> Competitors
          </Link>
        </Button>
        <QuickSaveButton productId={a.productId} className="flex-1" />
      </div>
    </Card>
  );
}
