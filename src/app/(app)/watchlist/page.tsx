import { monitoringFor } from "@/lib/services/monitoring/service";
import { summarise } from "@/lib/monitoring/engine";
import { MonitoringSummaryView } from "@/components/monitoring/summary";
import Link from "next/link";
import { Bookmark } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { listWatchlist, type WatchMetrics } from "@/lib/services/watchlist-service";
import { getUserContext } from "@/lib/services/settings-service";
import { formatMoney } from "@/lib/domain/format";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/empty-state";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DecisionChip } from "@/components/system/verdict";
import { SourceBadge } from "@/components/metrics/source-badge";
import { ProductImage } from "@/components/product/source-product-card";
import { AlertsDialog } from "@/components/product/product-actions";
import { alertLabel } from "@/lib/alert-labels";
import { WatchlistRowActions } from "@/components/product/watchlist-row-actions";
import { StatusDot } from "@/components/system/status";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Watchlist" };

const STATUS = {
  NEEDS_ATTENTION: { variant: "warn", label: "Needs attention", tone: "warn", rail: "before:bg-warn" },
  IMPROVING: { variant: "good", label: "Improving", tone: "good", rail: "before:bg-good" },
  DETERIORATING: { variant: "bad", label: "Deteriorating", tone: "bad", rail: "before:bg-bad" },
  STABLE: { variant: "muted", label: "Stable", tone: "idle", rail: "before:bg-border-strong" },
  INSUFFICIENT_HISTORY: { variant: "info", label: "Insufficient history", tone: "info", rail: "before:bg-info" },
} as const;

function Change({ label, from, to, fmt, lowerIsBetter }: { label: string; from: number | null; to: number | null; fmt: (v: number | null) => string; lowerIsBetter?: boolean }) {
  const changed = from !== null && to !== null && from !== to;
  const better = changed && (lowerIsBetter ? to! < from! : to! > from!);
  return (
    <div className="min-w-0 rounded-md border border-border/60 bg-surface-1/50 px-2.5 py-1.5">
      <div className="label-caps text-[9.5px]">{label}</div>
      <div className="mt-0.5 font-mono text-[13px] tabular">
        {changed ? (
          <>
            <span className="text-muted-foreground">{fmt(from)}</span> → <span className={better ? "font-semibold text-good" : "font-semibold text-bad"}>{fmt(to)}</span>
          </>
        ) : (
          <span className="font-medium">{fmt(to)}</span>
        )}
      </div>
    </div>
  );
}

export default async function WatchlistPage() {
  const user = await requireUser();
  const [items, ctx] = await Promise.all([listWatchlist(user.id), getUserContext(user.id)]);
  const monitoring = await monitoringFor(user.id, items.map(it => it.product.id));
  const priority = (id: string) => { const s=monitoring.get(id); return s?.actions.includes("STOCK ACTION REQUIRED") ? 3 : s?.actions.includes("PRICE ACTION REQUIRED") ? 2 : s?.actions.length ? 1 : 0; };
  items.sort((a,b)=>priority(b.product.id)-priority(a.product.id));
  const cur = ctx.settings.currency;
  const m = (v: number | null) => formatMoney(v, cur);
  const n = (v: number | null) => (v === null ? "—" : String(v));
  return (
    <div>
      <PageHeader eyebrow="Tracking · Watchlist" title="My Watchlist" description="Saved products with what's changed since you saved them. Refresh to re-check supplier price, competitors, sales and opportunity — alerts are checked on every refresh." />
      {items.length === 0 ? (
        <EmptyState
          icon={Bookmark}
          title="Your watchlist is empty"
          description="Open any analysed product and press “Save product” to track its supplier price, competitor count and opportunity over time."
          action={
            <Button asChild>
              <Link href="/analyse">Analyse a product</Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {items.map((it) => {
            const b = it.baseline as WatchMetrics;
            const c = it.current;
            const ms = monitoring.get(it.product.id) ?? summarise([]);
            const st = STATUS[ms.trend];
            return (
              <Card key={it.id} className={cn("relative gap-3 overflow-hidden px-4 py-3.5 before:absolute before:inset-y-0 before:left-0 before:w-[2px] sm:px-5", st.rail)} data-status={ms.trend}>
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
                  <Link href={`/products/${it.product.id}`} className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="size-14 shrink-0">
                      <ProductImage src={it.product.imageUrl} alt="" className="size-14 rounded-lg bg-muted object-contain" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="line-clamp-2 text-sm font-medium">{it.product.title}</div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {c.verdict ? <DecisionChip verdict={c.verdict} /> : null}
                        <Badge variant={st.variant}>
                          <StatusDot tone={st.tone} label="" />
                          {st.label}
                        </Badge>
                        {it.product.isDemo ? <SourceBadge source="demo" /> : null}
                      </div>
                    </div>
                  </Link>
                  <div className="grid flex-[1.4] grid-cols-2 gap-1.5 sm:grid-cols-5">
                    <Change label="Supplier price" from={b.supplierPrice} to={c.supplierPrice} fmt={m} lowerIsBetter />
                    <Change label="Sellers" from={b.competitors} to={c.competitors} fmt={n} lowerIsBetter />
                    <Change label="Sold / 30 days" from={b.sales30} to={c.sales30} fmt={n} />
                    <Change label="Margin" from={b.margin} to={c.margin} fmt={(v) => (v === null ? "—" : `${Math.round(v)}%`)} />
                    <Change label="Opportunity" from={b.opportunity} to={c.opportunity} fmt={n} />
                  </div>
                  <div className="flex items-center gap-1">
                    <AlertsDialog productId={it.product.id} alerts={it.alerts.map((a) => ({ id: a.id, type: a.type, threshold: a.threshold, active: a.active }))} />
                    <WatchlistRowActions productId={it.product.id} />
                  </div>
                </div>
                {!it.product.isDemo && <MonitoringSummaryView summary={ms}/>}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10.5px] text-subtle">
                  <span>Saved {new Date(it.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
                  {c.at ? <span>Last checked {new Date(c.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span> : null}
                  {it.alerts.length ? <span>Alerts: {it.alerts.map((a) => alertLabel(a.type, a.threshold)).join(" · ")}</span> : null}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
