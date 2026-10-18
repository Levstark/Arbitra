import Link from "next/link";
import type { AnalysisSummary } from "@/lib/services/reports-service";
import type { ProductDecisionSummary } from "@/lib/services/analyst/product-case-service";
import { DECISION_LABELS, DECISION_TONE, STRENGTH_LABELS } from "@/lib/analyst/decision";
import { formatMoney } from "@/lib/domain/format";
import { ScoreNumber } from "@/components/metrics/score";
import { VerdictChip } from "@/components/system/verdict";
import { ProductImage } from "./source-product-card";

/** What the analysis knew, in words — only the values that exist (no "– → – median" noise). */
function knownLine(a: AnalysisSummary, currency: string, d?: ProductDecisionSummary): string {
  const parts: string[] = [];
  if (a.sourcePrice !== null) parts.push(`Supplier ${formatMoney(a.sourcePrice, currency)}`);
  if (a.medianPrice !== null) parts.push(`eBay median ${formatMoney(a.medianPrice, currency)}`);
  if (a.sales30 !== null) parts.push(`${a.sales30} sold / 30d`);
  if (a.uniqueSellers !== null && a.medianPrice !== null) parts.push(`${a.uniqueSellers} sellers`);
  if (d?.netProfit != null && d.marginPct !== null) parts.push(`est. ${formatMoney(d.netProfit, currency)} (${Math.round(d.marginPct)}%)`);
  return parts.length ? parts.join(" · ") : "Product identified — details not captured yet";
}

/**
 * Analyses, newest first. With `decisions`, the newest row of each product shows its CURRENT decision
 * (the same one the product page shows); older rows are marked as earlier snapshots. `perProduct`
 * keeps only the newest analysis of each product.
 */
export function AnalysisList({ items, currency = "GBP", decisions, perProduct = false }: { items: AnalysisSummary[]; currency?: string; decisions?: Record<string, ProductDecisionSummary>; perProduct?: boolean }) {
  const seen = new Set<string>();
  const rows = items.flatMap((a) => {
    const first = !seen.has(a.productId);
    seen.add(a.productId);
    return perProduct && !first ? [] : [{ a, first }];
  });
  return (
    <ul className="divide-y divide-border/60">
      {rows.map(({ a, first }) => {
        const d = first ? decisions?.[a.productId] : undefined;
        const current = first && (!decisions || Boolean(d));
        return (
          <li key={a.analysisId}>
            <Link href={current ? `/products/${a.productId}` : `/products/${a.productId}?analysis=${a.analysisId}`} className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-surface-2/60">
              <div className="size-10 shrink-0">
                <ProductImage src={a.imageUrl} alt="" size={40} className="size-10 rounded border border-border/60 bg-surface-2 object-contain" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">{a.title}</div>
                <div className="truncate text-[11px] text-muted-foreground tabular">{knownLine(a, currency, d)}</div>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <ScoreNumber score={d ? d.opportunity : a.opportunity} className="font-mono text-base" />
                <div className="hidden sm:block">
                  {d ? (
                    <VerdictChip verdict={DECISION_LABELS[d.decision]} tone={DECISION_TONE[d.decision]} title={STRENGTH_LABELS[d.strength]} />
                  ) : (
                    <span className="font-mono text-[10px] tracking-[0.06em] text-subtle uppercase">{current ? "" : "earlier snapshot"}</span>
                  )}
                </div>
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
