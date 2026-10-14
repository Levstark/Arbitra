import type { PriceHistoryStats } from "@/lib/domain/price-history";
import { formatMoney } from "@/lib/domain/format";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PriceHistoryChart } from "./charts";

export function PriceHistoryCard({ stats, points, currency }: { stats: PriceHistoryStats; points: Array<{ capturedAt: string; price: number }>; currency: string }) {
  // a chart needs observations on at least two different days; same-day repeats collapse to the latest
  const byDay = new Map<string, { capturedAt: string; price: number }>();
  for (const p of points) byDay.set(p.capturedAt.slice(0, 10), p);
  const daily = [...byDay.values()];
  return (
    <Card id="price-history">
      <CardHeader>
        <CardTitle>Source price history</CardTitle>
        <CardDescription>Built only from our own observations — each analysis or refresh records the supplier price. We don&apos;t claim history we didn&apos;t collect.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
          <S label="Observations" value={String(stats.observations)} />
          <S label="7-day average" value={formatMoney(stats.avg7d, currency)} />
          <S label="30-day average" value={formatMoney(stats.avg30d, currency)} />
          <S label="Volatility (30d)" value={stats.volatilityPct === null ? "Needs 3+ observations" : `${stats.volatilityPct.toFixed(1)}%`} />
          <S label="Change vs ~7 days ago" value={stats.change7dPct === null ? "—" : `${stats.change7dPct > 0 ? "+" : ""}${stats.change7dPct.toFixed(1)}%`} />
        </div>
        {daily.length >= 2 ? (
          <PriceHistoryChart points={points} currency={currency} />
        ) : (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            {points.length ? "Observations from one day only so far." : "No observations yet."} Refresh this product on other days (or save it to your watchlist and refresh) to build a price history.
          </p>
        )}
        {daily.length ? (
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
            {daily.slice(-8).map((p) => (
              <span key={p.capturedAt} className="tabular">
                {new Date(p.capturedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} <span className="text-foreground">{formatMoney(p.price, currency)}</span>
              </span>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function S({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-sm font-semibold tabular">{value}</div>
    </div>
  );
}
