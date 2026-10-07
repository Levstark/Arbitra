import { BadgeCheck } from "lucide-react";
import type { OwnBusinessIntelligence } from "@/lib/ingestion/own-business";
import { Badge } from "@/components/ui/badge";
import { Note } from "@/components/intelligence/shared";

const money = (n: number | null | undefined, cur: string) => (n === null || n === undefined ? "—" : `${cur === "GBP" ? "£" : `${cur} `}${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const num = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n.toLocaleString("en-GB"));

function Tile({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-good/25 bg-good/5 px-3 py-2">
      <p className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
      {sub ? <p className="text-[11px] text-muted-foreground">{sub}</p> : null}
    </div>
  );
}

/**
 * OWN STORE VERIFIED DATA — visually distinct (green, verified badge) from market estimates and
 * research. Historical: every figure is "as of" the imported report dates.
 */
export function OwnBusinessView({ ob }: { ob: OwnBusinessIntelligence }) {
  const cur = ob.currency;
  if (!ob.hasData) {
    return (
      <Note>
        <strong>No Seller Hub data yet.</strong> Import an orders (or transaction) report above to see your own revenue, units, average selling price, fees, velocity and best products. Add listings, traffic and Promoted Listings reports for conversion and ad efficiency.
      </Note>
    );
  }
  return (
    <section className="space-y-4" data-testid="own-business">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="good" className="gap-1 text-[11px] tracking-wide uppercase">
          <BadgeCheck className="size-3.5" /> {ob.label}
        </Badge>
        {ob.period ? (
          <span className="text-xs text-muted-foreground">
            {ob.period.start.slice(0, 10)} → {ob.period.end.slice(0, 10)} · historical, from your Seller Hub reports
          </span>
        ) : null}
        {ob.stale ? <Badge variant="warn">STALE — import a newer report</Badge> : null}
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Tile label="Revenue" value={money(ob.totals.revenue, cur)} sub={`${num(ob.totals.orders)} order lines`} />
        <Tile label="Units sold" value={num(ob.totals.units)} sub={ob.repeatProducts ? `${ob.repeatProducts} repeat-selling product${ob.repeatProducts === 1 ? "" : "s"}` : undefined} />
        <Tile label="Avg selling price" value={money(ob.totals.avgSellingPrice, cur)} />
        <Tile label="Profit (where costs known)" value={ob.totals.profit === null ? "Needs costs" : money(ob.totals.profit, cur)} sub={ob.totals.profit === null ? "Capture supplier prices (same SKU)" : `${ob.totals.marginPct ?? "—"}% margin · covers ${ob.totals.profitCoveragePct}% of revenue`} />
        <Tile label="eBay fees" value={ob.totals.ebayFees === null ? "Not in report" : money(ob.totals.ebayFees, cur)} />
        <Tile label="Ad fees" value={ob.totals.adFees === null ? "—" : money(ob.totals.adFees, cur)} sub={ob.ads?.acosPct !== null && ob.ads?.acosPct !== undefined ? `ACoS ${ob.ads.acosPct}% · ROAS ${ob.ads.roas ?? "—"}×` : undefined} />
        <Tile label="Velocity (30 days)" value={ob.velocity ? `${num(ob.velocity.units30)} units` : "—"} sub={ob.velocity ? `${ob.velocity.perDay30}/day to ${ob.velocity.windowEnd.slice(0, 10)}` : undefined} />
        <Tile label="Conversion" value={ob.conversion?.salesConversionPct !== null && ob.conversion?.salesConversionPct !== undefined ? `${ob.conversion.salesConversionPct}%` : "—"} sub={ob.conversion ? `${num(ob.conversion.pageViews)} views · CTR ${ob.conversion.clickThroughPct ?? "—"}%` : "Import a traffic report"} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div tabIndex={0} className="overflow-x-auto rounded-md border border-border/70 focus-visible:ring-2 focus-visible:ring-core/40 focus-visible:outline-none lg:col-span-2">
          <table className="w-full text-xs">
            <thead className="bg-surface-2/70">
              <tr>
                {["Product", "Units", "Revenue", "Avg price", "Profit", "Last sale"].map((h) => (
                  <th key={h} className="px-2 py-1.5 text-left font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ob.products.slice(0, 15).map((p) => (
                <tr key={p.key} className="border-t">
                  <td className="max-w-72 truncate px-2 py-1.5" title={p.title}>
                    {p.title} {p.repeat ? <Badge variant="good" className="ml-1 text-[9px]">repeat</Badge> : null}
                    <span className="block text-[10px] text-muted-foreground">{[p.itemId && `Item ${p.itemId}`, p.sku && `SKU ${p.sku}`].filter(Boolean).join(" · ")}</span>
                  </td>
                  <td className="px-2 py-1.5 tabular-nums">{num(p.units)}</td>
                  <td className="px-2 py-1.5 tabular-nums">{money(p.revenue, cur)}</td>
                  <td className="px-2 py-1.5 tabular-nums">{money(p.avgPrice, cur)}</td>
                  <td className="px-2 py-1.5 tabular-nums">{p.profit === null ? <span className="text-muted-foreground">cost unknown</span> : money(p.profit, cur)}</td>
                  <td className="px-2 py-1.5">{p.lastSaleAt.slice(0, 10)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="space-y-3">
          <div className="rounded-md border border-border/70 bg-surface-1/50 p-3">
            <p className="mb-2 text-xs font-semibold">Monthly (seasonal) performance</p>
            <ul className="space-y-1 text-xs">
              {ob.monthly.slice(-12).map((m) => (
                <li key={m.month} className="flex justify-between gap-2">
                  <span>{m.month}</span>
                  <span className="tabular-nums">
                    {num(m.units)} units · {money(m.revenue, cur)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-md border border-border/70 bg-surface-1/50 p-3">
            <p className="mb-2 text-xs font-semibold">Categories</p>
            <ul className="space-y-1 text-xs">
              {ob.categories.slice(0, 8).map((c) => (
                <li key={c.category} className="flex justify-between gap-2">
                  <span className="truncate">{c.category}</span>
                  <span className="tabular-nums">{money(c.revenue, cur)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
      {ob.notes.length ? (
        <Note>
          <ul className="space-y-0.5">
            {ob.notes.map((n) => (
              <li key={n}>• {n}</li>
            ))}
          </ul>
        </Note>
      ) : null}
    </section>
  );
}
