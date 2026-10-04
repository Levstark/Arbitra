import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { listScans } from "@/lib/services/scan-service";
import { getUserContext, providersFor } from "@/lib/services/settings-service";
import { DEMO_SELLERS } from "@/lib/providers/demo/catalog";
import { PageHeader } from "@/components/common/page-header";
import { NewScanForm } from "@/components/scanner/new-scan-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";
export const metadata = { title: "Scanner" };

const STATUS: Record<string, "good" | "info" | "bad" | "muted"> = { completed: "good", running: "info", queued: "info", failed: "bad", cancelled: "muted" };

export default async function ScannerPage({ searchParams }: { searchParams: Promise<{ seller?: string }> }) {
  const user = await requireUser();
  const { seller } = await searchParams;
  const [scans, ctx] = await Promise.all([listScans(user.id), getUserContext(user.id)]);
  let demo = false;
  try {
    demo = providersFor(ctx).mode === "demo";
  } catch {
    // layout banner explains
  }
  return (
    <div className="space-y-6">
      <PageHeader title="Product Scanner" description="Find a seller's products that sell several times a month, then check competition and whether the same item can be sourced cheaper. Or bulk-analyse a list of Amazon products." />
      <NewScanForm
        defaults={{ minSales: ctx.settings.minSales, minPrice: ctx.settings.minSellingPrice, period: ctx.settings.salesPeriodDays }}
        initialSeller={seller}
        demoSellers={demo ? DEMO_SELLERS.slice(0, 5).map((s) => s.username) : []}
      />
      {scans.length ? (
        <Card>
          <CardHeader>
            <CardTitle>Your scans</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="divide-y">
              {scans.map((s) => (
                <Link key={s.id} href={`/scanner/${s.id}`} className="flex items-center gap-3 py-2.5 hover:bg-muted/30">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm">{s.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {new Date(s.createdAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })} · {s.processed}/{s.total} processed · {s.strongFound} strong
                    </div>
                  </div>
                  {s.isDemo ? <Badge variant="excellent">demo</Badge> : null}
                  <Badge variant={STATUS[s.status] ?? "muted"}>{s.status}</Badge>
                </Link>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
