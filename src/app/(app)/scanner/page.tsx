import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { listScans } from "@/lib/services/scan-service";
import { getUserContext, providersFor } from "@/lib/services/settings-service";
import { DEMO_SELLERS } from "@/lib/providers/demo/catalog";
import { PageHeader } from "@/components/common/page-header";
import { NewScanForm } from "@/components/scanner/new-scan-form";
import { Radar } from "lucide-react";
import { Panel } from "@/components/system/panel";
import { StatusDot } from "@/components/system/status";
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
    <div className="space-y-4">
      <PageHeader eyebrow="Intelligence · Scanner" title="Product Scanner" description="Find a seller's products that sell several times a month, then check competition and whether the same item can be sourced cheaper. Or bulk-analyse a list of Amazon products." />
      {!demo ? (
        <p className="surface-panel rounded-lg px-4 py-3 text-sm" data-testid="scanner-radar-link">
          Without the official eBay API, the{" "}
          <Link href="/discover" className="text-core underline underline-offset-4">Opportunity Radar</Link> finds and ranks products from the eBay searches, sellers&apos; pages and supplier pages you capture.
        </p>
      ) : null}
      <NewScanForm
        defaults={{ minSales: ctx.settings.minSales, minPrice: ctx.settings.minSellingPrice, period: ctx.settings.salesPeriodDays }}
        initialSeller={seller}
        demoSellers={demo ? DEMO_SELLERS.slice(0, 5).map((s) => s.username) : []}
      />
      {scans.length ? (
        <Panel label="Your scans" icon={Radar} meta={<span className="font-mono tabular">{scans.length}</span>} bodyClassName="px-0 py-0">
          <ul className="divide-y divide-border/60">
            {scans.map((s) => {
              const active = s.status === "running" || s.status === "queued";
              const pct = s.total ? Math.round((s.processed / s.total) * 100) : 0;
              return (
                <li key={s.id}>
                  <Link href={`/scanner/${s.id}`} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-surface-2/50">
                    <StatusDot tone={s.status === "completed" ? "good" : s.status === "failed" ? "bad" : active ? "live" : "idle"} label={s.status} pulse={active} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm">{s.name}</div>
                      <div className="font-mono text-[10.5px] text-muted-foreground tabular">
                        {new Date(s.createdAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })} · {s.processed}/{s.total} processed · {s.strongFound} strong
                      </div>
                      {active ? (
                        <div className="mt-1 h-0.5 w-full max-w-xs overflow-hidden rounded-full bg-surface-3" aria-hidden>
                          <div className="h-full bg-core" style={{ width: `${pct}%` }} />
                        </div>
                      ) : null}
                    </div>
                    {s.isDemo ? <Badge variant="excellent">demo</Badge> : null}
                    <Badge variant={STATUS[s.status] ?? "muted"}>{s.status}</Badge>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}
