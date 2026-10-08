import { MARKETPLACE_LABELS as LABELS } from "@/lib/domain/settings";
import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { getUserContext, providersFor } from "@/lib/services/settings-service";
import { listScans } from "@/lib/services/scan-service";
import { PageHeader } from "@/components/common/page-header";
import { DiscoverForm } from "@/components/discover/discover-form";
import { Note } from "@/components/intelligence/shared";
import { History } from "lucide-react";
import { Panel } from "@/components/system/panel";
import { StatusDot } from "@/components/system/status";
import { Badge } from "@/components/ui/badge";
import { StoredDiscovery } from "@/components/discover/stored-discovery";
import { storedDiscovery } from "@/lib/services/intelligence/discovery-service";
import { resolveEbayCredentials } from "@/lib/providers/registry";

export const dynamic = "force-dynamic";
export const metadata = { title: "Discover" };


export default async function DiscoverPage() {
  const user = await requireUser();
  const ctx = await getUserContext(user.id);
  let categories: Array<{ id: string; name: string }> = [];
  let categoryError: string | null = null;
  try {
    const p = providersFor(ctx);
    categories = (await p.marketplace.listCategories?.()) ?? [];
  } catch {
    categoryError = "Categories are temporarily unavailable";
  }
  const scans = (await listScans(user.id)).filter((s) => s.type === "discover").slice(0, 10);
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Intelligence · Discover" title="Discover" description="Find the next product to research from your own evidence." />
      <StoredDiscovery items={await storedDiscovery(user.id)} />
      <details open={providersFor(ctx).mode === "demo"} className="surface-panel rounded-lg p-4"><summary className="min-h-11 cursor-pointer py-3 text-sm text-core">Optional marketplace search</summary>
      {providersFor(ctx).mode !== "demo" ? <p className="mb-4 text-xs text-muted-foreground">Official eBay API: {resolveEbayCredentials(ctx.connections) ? "CONFIGURED" : "NOT CONFIGURED"}. Saved evidence above remains available.</p> : null}
      {categoryError ? <Note className="border-warn/30 text-warn">{categoryError} — you can still search by keyword.</Note> : null}
      <DiscoverForm
        categories={categories}
        marketplaceLabel={LABELS[ctx.settings.ebayMarketplace] ?? ctx.settings.ebayMarketplace}
        defaults={{ minSales: ctx.settings.minSales, minPrice: ctx.settings.minSellingPrice, period: ctx.settings.salesPeriodDays }}
      />
      </details>
      {scans.length ? (
        <Panel label="Previous discoveries" icon={History} meta={<span className="font-mono tabular">{scans.length}</span>} bodyClassName="px-0 py-0">
          <ul className="divide-y divide-border/60">
            {scans.map((s) => {
              const active = s.status === "running" || s.status === "queued";
              return (
                <li key={s.id}>
                  <Link href={`/scanner/${s.id}`} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-surface-2/50">
                    <StatusDot tone={s.status === "completed" ? "good" : s.status === "failed" ? "bad" : active ? "live" : "idle"} label={s.status} pulse={active} />
                    <span className="min-w-0 flex-1 truncate text-sm">{s.name}</span>
                    <span className="font-mono text-[11px] text-muted-foreground tabular">{s.strongFound} strong</span>
                    <Badge variant={s.status === "completed" ? "good" : s.status === "failed" ? "bad" : "info"}>{s.status}</Badge>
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
