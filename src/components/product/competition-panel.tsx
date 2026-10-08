import type { AnalysisResult } from "@/lib/domain/analysis";
import { formatMoney } from "@/lib/domain/format";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div className="space-y-1">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-base font-semibold tabular">{value ?? <span className="text-sm font-normal text-muted-foreground italic">Data unavailable</span>}</div>
      {sub ? <div className="text-[11px] text-muted-foreground">{sub}</div> : null}
    </div>
  );
}

export function CompetitionPanel({ result }: { result: AnalysisResult }) {
  const c = result.competition;
  const cur = result.product.currency;
  const ratioTone = c.salesToCompetitionRatio === null ? "muted" : c.salesToCompetitionRatio >= 1.5 ? "good" : c.salesToCompetitionRatio >= 0.75 ? "ok" : c.salesToCompetitionRatio >= 0.3 ? "warn" : "bad";
  return (
    <Card id="competition">
      <CardHeader>
        <CardTitle>Competition &amp; saturation</CardTitle>
        <CardDescription>Saturation compares competition with demand — many sellers is only a problem when they share too few sales.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex flex-col gap-4 rounded-lg border bg-muted/30 p-4 sm:flex-row sm:items-center">
          <div>
            <div className="text-xs text-muted-foreground">Sales-to-competition ratio</div>
            <div className="text-3xl font-semibold tracking-tight tabular">{c.salesToCompetitionRatio === null ? "—" : c.salesToCompetitionRatio.toFixed(2)}</div>
          </div>
          <div className="flex-1 space-y-1 text-sm">
            <Badge variant={ratioTone}>{c.ratioLabel ?? "Needs sold data"}</Badge>
            <p className="text-xs text-muted-foreground">
              30-day matched sales ÷ max(closely matched sellers, 1). One signal among several — not the whole score.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-5 md:grid-cols-4">
          <Stat label="Closely matched listings" value={result.listings.length ? c.matchedListings : null} />
          <Stat label="Unique competing sellers" value={result.listings.length ? c.uniqueSellers : null} />
          <Stat label="Sellers with ≥90% match" value={result.listings.length ? c.veryHighConfidenceSellers : null} />
          <Stat label="Similar (not identical) listings" value={result.listings.length ? c.similarListings : null} />
          <Stat label="Lowest price" value={c.lowestPrice !== null ? formatMoney(c.lowestPrice, cur) : null} sub="incl. postage" />
          <Stat label="Median price" value={c.medianPrice !== null ? formatMoney(c.medianPrice, cur) : null} />
          <Stat label="Average price" value={c.averagePrice !== null ? formatMoney(c.averagePrice, cur) : null} />
          <Stat label="Highest price" value={c.highestPrice !== null ? formatMoney(c.highestPrice, cur) : null} />
          <Stat label="Offering free postage" value={c.freeShippingPct !== null ? `${c.freeShippingPct}%` : null} />
          <Stat label="Price concentration" value={c.priceConcentration !== null ? `${Math.round(c.priceConcentration * 100)}%` : null} sub="within 5% of the lowest price" />
          <Stat label="Seller concentration" value={c.sellerConcentration !== null ? c.sellerConcentration.toFixed(2) : null} sub="HHI, 1.00 = one seller" />
          <Stat label="Below your break-even" value={result.listings.length ? c.pricedBelowBreakEven : null} sub={c.pricedNearBreakEven ? `${c.pricedNearBreakEven} more within 5%` : undefined} />
        </div>
      </CardContent>
    </Card>
  );
}
