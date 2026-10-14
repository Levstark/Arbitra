import { SALES_WINDOWS, SOLD_HISTORY_SOURCES } from "@/lib/domain/types";
import type { AnalysisResult } from "@/lib/domain/analysis";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Metric } from "@/components/metrics/metric";
import { SourceBadge } from "@/components/metrics/source-badge";
import { TrendBadge } from "@/components/metrics/trend-badge";
import { SalesPaceChart } from "./charts";

export function DemandPanel({ result }: { result: AnalysisResult }) {
  const s = result.sales;
  const hasData = s.listingsWithData > 0;
  // No official/imported sold history behind these numbers (demo pages carry their own DEMO banner).
  const noSoldHistory = !result.isDemo && !SOLD_HISTORY_SOURCES.includes(s.source);
  return (
    <Card id="demand">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Demand analysis</CardTitle>
          <div className="flex items-center gap-2">
            <TrendBadge code={result.trend.code} reason={result.trend.reason} />
            <SourceBadge source={s.source} confidence={s.isEstimated ? s.confidence : undefined} />
          </div>
        </div>
        <CardDescription>
          Sales across closely matched listings only (match ≥ competitor threshold). {result.trend.reason}.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {noSoldHistory && hasData ? (
          <div className="rounded-lg border border-warn/40 bg-warn/5 p-3 text-sm">
            <p className="font-semibold tracking-wide text-warn">HISTORICAL SALES DATA UNAVAILABLE</p>
            <p className="mt-1 text-muted-foreground">
              No connected source provides eBay&apos;s sold history. The figures below are{" "}
              {s.source === "observed" ? (
                <>
                  <strong className="text-foreground">OBSERVED</strong> — changes in eBay&apos;s lifetime sold counter between our own repeated checks
                </>
              ) : (
                <>
                  <strong className="text-foreground">ESTIMATED</strong> — eBay&apos;s lifetime sold counter divided by listing age (average pace, low confidence)
                </>
              )}
              , not reported sales.
            </p>
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
          <Metric label="Sales last 7 days" value={s.windows[7]} format={(v) => String(v)} size="lg" showSource={false} />
          <Metric label="Sales last 30 days" value={s.windows[30]} format={(v) => String(v)} size="lg" showSource={false} />
          <Metric label="Average daily sales" value={s.averageDailySales} format={(v) => v.toFixed(1)} showSource={false} />
          <Metric label="Days since last known sale" value={s.daysSinceLastSale} format={(v) => (v < 1 ? "Today" : `${Math.round(v)}`)} showSource={false} />
          <Metric
            label="Listings with sold data"
            value={{ value: `${s.listingsWithData} of ${result.competition.matchedListings}`, source: s.source }}
            showSource={false}
          />
        </div>
        {hasData ? (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,320px)_1fr]">
            <div className="overflow-hidden rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Period</th>
                    <th className="px-3 py-2 text-right font-medium">Sold</th>
                    <th className="px-3 py-2 text-right font-medium">Type</th>
                  </tr>
                </thead>
                <tbody>
                  {SALES_WINDOWS.map((w) => {
                    const v = s.windows[w];
                    return (
                      <tr key={w} className="border-t">
                        <td className="px-3 py-1.5">Last {w} day{w === 1 ? "" : "s"}</td>
                        <td className="px-3 py-1.5 text-right font-medium tabular">{v.value === null ? <span className="text-xs font-normal text-muted-foreground italic">Data unavailable</span> : v.value}</td>
                        <td className="px-3 py-1.5 text-right">{v.value === null ? null : <SourceBadge source={v.source} confidence={v.confidence} note={v.note} />}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div>
              <p className="mb-2 text-xs text-muted-foreground">Sales velocity — average units per day for each look-back period</p>
              <SalesPaceChart data={SALES_WINDOWS.map((w) => ({ window: w, sold: s.windows[w].value }))} />
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground">
            <p className="font-semibold tracking-wide text-foreground">HISTORICAL SALES DATA UNAVAILABLE</p>
            <p className="mt-1">The connected data sources don&apos;t provide sold history for these listings, so no sales figures are shown (never zero-filled).</p>
            <p className="mt-1">
              Active competitor analysis is still available below. To add demand data: re-scan this product over several days (we record eBay&apos;s sold counters
              ourselves), import eBay Product Research or your Seller Hub sales in the Data Inbox, or connect the eBay Marketplace Insights API if eBay has approved your app.
            </p>
          </div>
        )}
        {s.notes.length ? (
          <ul className="space-y-1 text-xs text-muted-foreground">
            {s.notes.map((n) => (
              <li key={n}>• {n}</li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}
