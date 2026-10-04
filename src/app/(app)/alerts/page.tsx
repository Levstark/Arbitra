import Link from "next/link";
import { AlarmClock, BellRing } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { listAlertsPage } from "@/lib/services/alert-service";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/empty-state";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { alertLabel } from "@/lib/alert-labels";
import { AlertToggle, MarkReadButton } from "@/components/product/alerts-page-actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Alerts" };

export default async function AlertsPage() {
  const user = await requireUser();
  const { alerts, events } = await listAlertsPage(user.id);
  const unread = events.filter((e) => !e.readAt).length;
  return (
    <div>
      <PageHeader
        title="Alerts"
        description="Rules you set on saved products. They're evaluated whenever a product is refreshed or re-scanned and fire at most once a day while true."
        actions={unread ? <MarkReadButton /> : null}
      />
      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Triggered alerts</CardTitle>
            <CardDescription>{unread ? `${unread} unread` : "All caught up"}</CardDescription>
          </CardHeader>
          <CardContent>
            {events.length ? (
              <div className="divide-y">
                {events.map((e) => (
                  <Link key={e.id} href={`/products/${e.productId}`} className="flex items-start gap-3 py-3 hover:bg-muted/30">
                    <BellRing className={`mt-0.5 size-4 shrink-0 ${e.readAt ? "text-muted-foreground" : "text-primary"}`} />
                    <div className="min-w-0 flex-1">
                      <div className={`text-sm ${e.readAt ? "text-muted-foreground" : "font-medium"}`}>{e.message}</div>
                      <div className="truncate text-xs text-muted-foreground">{e.productTitle}</div>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground">{new Date(e.triggeredAt).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}</span>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Nothing has triggered yet.</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Your alert rules</CardTitle>
            <CardDescription>Add rules from a product page or your watchlist.</CardDescription>
          </CardHeader>
          <CardContent>
            {alerts.length ? (
              <div className="divide-y">
                {alerts.map((a) => (
                  <div key={a.id} className="flex items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="text-sm">{alertLabel(a.type, a.threshold)}</div>
                      <Link href={`/products/${a.productId}`} className="block truncate text-xs text-muted-foreground hover:underline">
                        {a.productTitle}
                      </Link>
                      {a.lastTriggeredAt ? <Badge variant="info" className="mt-1">Last fired {new Date(a.lastTriggeredAt).toLocaleDateString("en-GB")}</Badge> : null}
                    </div>
                    <AlertToggle id={a.id} active={a.active} />
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState icon={AlarmClock} title="No alert rules" description="Open a saved product and choose Alerts → e.g. “Supplier price drops below £9.99”." className="py-8" />
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
