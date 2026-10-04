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
import { VerdictBadge } from "@/components/metrics/verdict-badge";
import { SourceBadge } from "@/components/metrics/source-badge";
import { ProductImage } from "@/components/product/source-product-card";
import { AlertsDialog } from "@/components/product/product-actions";
import { alertLabel } from "@/lib/alert-labels";
import { WatchlistRowActions } from "@/components/product/watchlist-row-actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Watchlist" };

const STATUS = {
  IMPROVING: { variant: "good", label: "🟢 Improving" },
  DECLINING: { variant: "bad", label: "🔴 Declining" },
  UNCHANGED: { variant: "muted", label: "→ Unchanged" },
  NEW: { variant: "info", label: "New — refresh to compare" },
} as const;

function Change({ label, from, to, fmt, lowerIsBetter }: { label: string; from: number | null; to: number | null; fmt: (v: number | null) => string; lowerIsBetter?: boolean }) {
  const changed = from !== null && to !== null && from !== to;
  const better = changed && (lowerIsBetter ? to! < from! : to! > from!);
  return (
    <div className="min-w-0">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="text-sm tabular">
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
  const cur = ctx.settings.currency;
  const m = (v: number | null) => formatMoney(v, cur);
  const n = (v: number | null) => (v === null ? "—" : String(v));
  return (
    <div>
      <PageHeader title="My Watchlist" description="Saved products with what's changed since you saved them. Refresh to re-check supplier price, competitors, sales and opportunity — alerts are checked on every refresh." />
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
            const st = STATUS[it.status];
            return (
              <Card key={it.id} className="gap-4 px-5 py-4">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
                  <Link href={`/products/${it.product.id}`} className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="size-14 shrink-0">
                      <ProductImage src={it.product.imageUrl} alt="" className="size-14 rounded-lg bg-muted object-contain" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="line-clamp-2 text-sm font-medium">{it.product.title}</div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {c.verdict ? <VerdictBadge code={c.verdict} /> : null}
                        <Badge variant={st.variant}>{st.label}</Badge>
                        {it.product.isDemo ? <SourceBadge source="demo" /> : null}
                      </div>
                    </div>
                  </Link>
                  <div className="grid flex-[1.4] grid-cols-2 gap-3 sm:grid-cols-5">
                    <Change label="Supplier price" from={b.supplierPrice} to={c.supplierPrice} fmt={m} lowerIsBetter />
                    <Change label="Competitors" from={b.competitors} to={c.competitors} fmt={n} lowerIsBetter />
                    <Change label="Sold / 30 days" from={b.sales30} to={c.sales30} fmt={n} />
                    <Change label="Margin" from={b.margin} to={c.margin} fmt={(v) => (v === null ? "—" : `${v.toFixed(1)}%`)} />
                    <Change label="Opportunity" from={b.opportunity} to={c.opportunity} fmt={n} />
                  </div>
                  <div className="flex items-center gap-1">
                    <AlertsDialog productId={it.product.id} alerts={it.alerts.map((a) => ({ id: a.id, type: a.type, threshold: a.threshold, active: a.active }))} />
                    <WatchlistRowActions productId={it.product.id} />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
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
