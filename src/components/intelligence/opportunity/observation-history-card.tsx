import type { ProductObservation, Signal } from "@/lib/intelligence/observations";
import { formatMoney } from "@/lib/domain/format";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SignalList } from "@/components/intelligence/signals/signal-list";
import { DECISION_LABELS, DECISION_TONE, decisionFromClassification } from "@/lib/analyst/decision";
import { VerdictChip } from "@/components/system/verdict";

const dash = <span className="text-muted-foreground">—</span>;

/** Arbitra's own observations of this product over time, plus the signals detected between them. */
export function ObservationHistoryCard({ observations, signals, currency }: { observations: ProductObservation[]; signals: Signal[]; currency: string }) {
  // One row per minute (several stored steps of one analysis — capture, import, refresh — land together).
  const seen = new Set<string>();
  const rows = [...observations]
    .reverse()
    .filter((o) => {
      const k = o.observedAt.slice(0, 16);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 12);
  return (
    <Card id="observations">
      <CardHeader>
        <CardTitle>Signals &amp; observation history</CardTitle>
        <CardDescription>
          Recorded by Arbitra each time this product is analysed{observations.length ? ` — since ${new Date(observations[0].observedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}. History is never back-filled.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <SignalList signals={signals} currency={currency} compact max={8} />
        {rows.length ? (
          <div tabIndex={0} className="overflow-x-auto rounded-md focus-visible:ring-2 focus-visible:ring-core/40 focus-visible:outline-none">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Observed</TableHead>
                  <TableHead className="text-right">Opportunity</TableHead>
                  <TableHead title="Score-based call at the time, before evidence-strength checks">Score call</TableHead>
                  <TableHead className="text-right">Supplier</TableHead>
                  <TableHead className="text-right">Market median</TableHead>
                  <TableHead className="text-right">Margin</TableHead>
                  <TableHead className="text-right">Sellers</TableHead>
                  <TableHead className="text-right">Match</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((o) => (
                  <TableRow key={o.id ?? o.observedAt}>
                    <TableCell className="text-xs whitespace-nowrap">
                      {new Date(o.observedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}
                      {o.isDemo ? <span className="ml-1.5 text-[10px] text-excellent uppercase">demo</span> : null}
                    </TableCell>
                    <TableCell className="text-right tabular">{o.opportunityScore ?? dash}</TableCell>
                    <TableCell>
                      {(() => {
                        const dec = decisionFromClassification(o.classification);
                        return <VerdictChip verdict={DECISION_LABELS[dec]} tone={DECISION_TONE[dec]} />;
                      })()}
                    </TableCell>
                    <TableCell className="text-right tabular">{o.supplierPrice === null ? dash : formatMoney(o.supplierPrice, currency)}</TableCell>
                    <TableCell className="text-right tabular">{o.marketMedianPrice === null ? dash : formatMoney(o.marketMedianPrice, currency)}</TableCell>
                    <TableCell className="text-right tabular">{o.marginPct === null ? dash : `${Math.round(o.marginPct)}%`}</TableCell>
                    <TableCell className="text-right tabular">{o.uniqueSellers ?? dash}</TableCell>
                    <TableCell className="text-right tabular">{o.matchConfidence === null ? dash : `${o.matchConfidence}%`}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
