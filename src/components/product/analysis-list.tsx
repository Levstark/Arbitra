import Link from "next/link";
import type { AnalysisSummary } from "@/lib/services/reports-service";
import { formatMoney } from "@/lib/domain/format";
import { VerdictBadge } from "@/components/metrics/verdict-badge";
import { ScoreNumber } from "@/components/metrics/score";
import { ProductImage } from "./source-product-card";

export function AnalysisList({ items, currency = "GBP" }: { items: AnalysisSummary[]; currency?: string }) {
  return (
    <div className="divide-y">
      {items.map((a) => (
        <Link key={a.analysisId} href={`/products/${a.productId}?analysis=${a.analysisId}`} className="flex items-center gap-3 px-1 py-2.5 transition-colors hover:bg-muted/40">
          <div className="size-10 shrink-0">
            <ProductImage src={a.imageUrl} alt="" className="size-10 rounded bg-muted object-contain" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm">{a.title}</div>
            <div className="text-xs text-muted-foreground">
              {formatMoney(a.sourcePrice, currency)} → {formatMoney(a.medianPrice, currency)} median · {a.sales30 ?? "—"} sold/30d · {a.uniqueSellers} sellers
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <ScoreNumber score={a.opportunity} className="text-base" />
            <div className="hidden sm:block">
              <VerdictBadge code={a.verdict} />
            </div>
          </div>
        </Link>
      ))}
    </div>
  );
}
