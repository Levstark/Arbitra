import Link from "next/link";
import { AlarmClock, BellRing, ListChecks } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { listAlertsPage } from "@/lib/services/alert-service";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/empty-state";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/system/panel";
import { StatusDot } from "@/components/system/status";
import { alertLabel } from "@/lib/alert-labels";
import { AlertToggle, MarkReadButton } from "@/components/product/alerts-page-actions";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Alerts" };

export default async function AlertsPage() {
  const user = await requireUser();
  const { alerts, events } = await listAlertsPage(user.id);
  const unread = events.filter((e) => !e.readAt).length;
  const activeRules = alerts.filter((a) => a.active).length;
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Tracking · Alerts"
        title="Alerts"
        description="Rules you set on saved products. They're evaluated whenever a product is refreshed or re-scanned and fire at most once a day while true."
        actions={unread ? <MarkReadButton /> : null}
      />
      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <Panel
          label="Triggered alerts"
          icon={BellRing}
          tone={unread ? "warn" : undefined}
          meta={<StatusDot tone={unread ? "warn" : "good"} label={unread ? `${unread} unread` : "All caught up"} showLabel />}
          bodyClassName="px-0 py-0"
        >
          {events.length ? (
            <ul className="divide-y divide-border/60">
              {events.map((e) => (
                <li key={e.id}>
                  <Link href={`/products/${e.productId}`} className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-surface-2/60" data-read={e.readAt ? "true" : "false"}>
                    <BellRing className={cn("mt-0.5 size-4 shrink-0", e.readAt ? "text-subtle" : "text-warn")} aria-hidden />
                    <div className="min-w-0 flex-1">
                      <div className={cn("text-sm", e.readAt ? "text-muted-foreground" : "font-medium")}>
                        {e.readAt ? null : <span className="sr-only">Unread: </span>}
                        {e.message}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">{e.productTitle}</div>
                    </div>
                    <time dateTime={new Date(e.triggeredAt).toISOString()}className="shrink-0 font-mono text-[10.5px] text-subtle tabular">
                      {new Date(e.triggeredAt).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}
                    </time>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-6 text-sm text-muted-foreground">Nothing has triggered yet. Alerts are checked each time a saved product is refreshed.</p>
          )}
        </Panel>
        <Panel label="Your alert rules" icon={ListChecks} meta={alerts.length ? <span className="font-mono tabular">{activeRules}/{alerts.length} active</span> : null} bodyClassName="px-0 py-0">
          <p className="border-b border-border/60 px-4 py-2 text-xs text-muted-foreground">Add rules from a product page or your watchlist.</p>
          {alerts.length ? (
            <ul className="divide-y divide-border/60">
              {alerts.map((a) => (
                <li key={a.id} className="flex items-center gap-3 px-4 py-2.5">
                  <StatusDot tone={a.active ? "good" : "idle"} label={a.active ? "Active" : "Paused"} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm">{alertLabel(a.type, a.threshold)}</div>
                    <Link href={`/products/${a.productId}`} className="block truncate text-xs text-muted-foreground hover:underline">
                      {a.productTitle}
                    </Link>
                    {a.lastTriggeredAt ? (
                      <Badge variant="info" className="mt-1">
                        Last fired {new Date(a.lastTriggeredAt).toLocaleDateString("en-GB")}
                      </Badge>
                    ) : null}
                  </div>
                  <AlertToggle id={a.id} active={a.active} />
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={AlarmClock} title="No alert rules" description="Open a saved product and choose Alerts → e.g. “Supplier price drops below £9.99”." className="rounded-none border-0 bg-transparent py-8" />
          )}
        </Panel>
      </div>
    </div>
  );
}
