import Link from "next/link";
import type { AnalysisSummary } from "@/lib/services/reports-service";
import { formatMoney } from "@/lib/domain/format";
import { VerdictBadge } from "@/components/metrics/verdict-badge";
import { ScoreNumber } from "@/components/metrics/score";
import { ProductImage } from "./source-product-card";

export function AnalysisList({ items, currency = "GBP" }: { items: AnalysisSummary[]; currency?: string }) {
  return (
    <ul className="divide-y divide-border/60">
      {items.map((a) => (
        <li key={a.analysisId}>
          <Link href={`/products/${a.productId}?analysis=${a.analysisId}`} className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-surface-2/60">
            <div className="size-10 shrink-0">
              <ProductImage src={a.imageUrl} alt="" className="size-10 rounded border border-border/60 bg-surface-2 object-contain" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm">{a.title}</div>
              <div className="truncate font-mono text-[10.5px] text-muted-foreground tabular">
                {formatMoney(a.sourcePrice, currency)} → {formatMoney(a.medianPrice, currency)} median · {a.sales30 ?? "—"} sold/30d · {a.uniqueSellers} sellers
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <ScoreNumber score={a.opportunity} className="font-mono text-base" />
              <div className="hidden sm:block">
                <VerdictBadge code={a.verdict} />
              </div>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}
