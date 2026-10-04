import Link from "next/link";
import { ScanSearch, Users } from "lucide-react";
import type { AnalysisSummary } from "@/lib/services/reports-service";
import { formatMoney } from "@/lib/domain/format";
import { VerdictBadge } from "@/components/metrics/verdict-badge";
import { ScoreNumber } from "@/components/metrics/score";
import { SourceBadge } from "@/components/metrics/source-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ProductImage } from "./source-product-card";
import { QuickSaveButton } from "./product-actions";

export function ProductCard({ item, currency }: { item: AnalysisSummary; currency: string }) {
  const a = item;
  return (
    <Card className="gap-0 overflow-hidden py-0 transition-colors hover:border-primary/40">
      <Link href={`/products/${a.productId}`} className="flex gap-4 p-4">
        <div className="size-20 shrink-0">
          <ProductImage src={a.imageUrl} alt="" className="size-20 rounded-lg bg-muted object-contain" />
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="line-clamp-2 text-sm leading-snug font-medium">{a.title}</div>
          <div className="text-xs text-muted-foreground tabular">
            Amazon {formatMoney(a.sourcePrice, currency)} · eBay median {formatMoney(a.medianPrice, currency)}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <VerdictBadge code={a.verdict} />
            {a.isDemo ? <SourceBadge source="demo" /> : null}
          </div>
        </div>
        <div className="text-right">
          <div className="text-[10px] tracking-wider text-muted-foreground uppercase">Opportunity</div>
          <ScoreNumber score={a.opportunity} className="text-2xl" />
        </div>
      </Link>
      <div className="grid grid-cols-3 border-t text-center text-xs">
        <div className="border-r px-2 py-2">
          <div className="text-muted-foreground">Demand</div>
          <ScoreNumber score={a.demand} />
        </div>
        <div className="border-r px-2 py-2">
          <div className="text-muted-foreground">Competition</div>
          <ScoreNumber score={a.competition} kind="lower-better" />
        </div>
        <div className="px-2 py-2">
          <div className="text-muted-foreground">Profit</div>
          <ScoreNumber score={a.profit} />
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 border-t px-4 py-2.5 text-xs">
        <span className="text-muted-foreground tabular">
          {a.sales30 === null ? "Sold data unavailable" : `${a.sales30} sold / 30 days`} · {a.uniqueSellers} competing seller{a.uniqueSellers === 1 ? "" : "s"}
        </span>
        <span className="tabular">
          {a.estimatedProfit !== null ? (
            <>
              <span className="font-semibold">{formatMoney(a.estimatedProfit, currency)}</span> <span className="text-muted-foreground">· {a.estimatedMargin?.toFixed(0)}%</span>
            </>
          ) : (
            <span className="text-muted-foreground">Profit —</span>
          )}
        </span>
      </div>
      <div className="flex gap-1 border-t px-2 py-1.5">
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
