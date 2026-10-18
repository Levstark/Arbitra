import { MARKETPLACE_LABELS as LABELS } from "@/lib/domain/settings";
import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { getUserContext, providersFor } from "@/lib/services/settings-service";
import { listScans } from "@/lib/services/scan-service";
import { getOpportunityRadar } from "@/lib/services/opportunity/radar-service";
import { PageHeader } from "@/components/common/page-header";
import { DiscoverForm } from "@/components/discover/discover-form";
import { FindMore, RadarView } from "@/components/opportunity/radar-view";
import { Note } from "@/components/intelligence/shared";
import { StatusDot } from "@/components/system/status";
import { Badge } from "@/components/ui/badge";
import { resolveEbayCredentials } from "@/lib/providers/registry";

export const dynamic = "force-dynamic";
export const metadata = { title: "Opportunity Radar" };

/**
 * OPPORTUNITY RADAR — "what should I sell?". Products Arbitra found in the evidence you already
 * captured (eBay searches, sellers' pages, supplier pages, imports, your products), deduplicated,
 * researched and ranked, each with one next step. The optional official-API search is under Advanced.
 */
export default async function DiscoverPage() {
  const user = await requireUser();
  // independent reads run together; the (collapsed) API search categories never hold up the radar
  const ctxPromise = getUserContext(user.id);
  const categoriesPromise = ctxPromise
    .then(async (c) => ({ categories: ((await providersFor(c).marketplace.listCategories?.()) ?? []) as Array<{ id: string; name: string }>, error: null as string | null }))
    .catch(() => ({ categories: [] as Array<{ id: string; name: string }>, error: "Categories are temporarily unavailable" as string | null }));
  const [ctx, radar, allScans, { categories, error: categoryError }] = await Promise.all([ctxPromise, getOpportunityRadar(user.id), listScans(user.id), categoriesPromise]);
  const providers = providersFor(ctx);
  const scans = allScans.filter((s) => s.type === "discover").slice(0, 10);
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Intelligence · Product Hunter" title="Opportunity Radar" description="What to sell next — products Arbitra found in what you've captured, matched, researched and ranked. Strongest first." />
      <RadarView radar={radar} />
      <FindMore open={radar.candidates.length === 0} />
      <details className="surface-panel rounded-xl p-4" data-testid="radar-advanced">
        <summary className="min-h-11 cursor-pointer py-2 text-sm text-muted-foreground">Advanced — official eBay API search</summary>
        <div className="mt-3 space-y-4">
          {providers.mode !== "demo" ? <p className="text-xs text-muted-foreground">Official eBay API: {resolveEbayCredentials(ctx.connections) ? "CONFIGURED" : "NOT CONFIGURED"}. The radar above never needs it.</p> : null}
          {categoryError ? <Note className="border-warn/30 text-warn">{categoryError} — you can still search by keyword.</Note> : null}
          <DiscoverForm categories={categories} marketplaceLabel={LABELS[ctx.settings.ebayMarketplace] ?? ctx.settings.ebayMarketplace} defaults={{ minSales: ctx.settings.minSales, minPrice: ctx.settings.minSellingPrice, period: ctx.settings.salesPeriodDays }} />
          {scans.length ? (
            <ul className="divide-y divide-border/60 rounded-lg border border-border/60" aria-label="Previous API searches">
              {scans.map((s) => {
                const active = s.status === "running" || s.status === "queued";
                return (
                  <li key={s.id}>
                    <Link href={`/scanner/${s.id}`} className="flex min-h-11 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-surface-2/50">
                      <StatusDot tone={s.status === "completed" ? "good" : s.status === "failed" ? "bad" : active ? "live" : "idle"} label={s.status} pulse={active} />
                      <span className="min-w-0 flex-1 truncate text-sm">{s.name}</span>
                      <span className="font-mono text-[11px] text-muted-foreground tabular">{s.strongFound} strong</span>
                      <Badge variant={s.status === "completed" ? "good" : s.status === "failed" ? "bad" : "info"}>{s.status}</Badge>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      </details>
    </div>
  );
}
