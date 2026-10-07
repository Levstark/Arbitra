import Link from "next/link";
import { Zap } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import type { SignalSeverity } from "@/lib/intelligence/observations";
import { loadSignals, loadUserSettings } from "@/lib/services/intelligence/observation-service";
import { loadCatalog } from "@/lib/services/analyst/tools";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/empty-state";
import { Panel } from "@/components/system/panel";
import { SignalList } from "@/components/intelligence/signals/signal-list";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Signals" };

const RANGES = [7, 30, 90] as const;
const SEVERITIES: Array<{ key: SignalSeverity | "all"; label: string }> = [
  { key: "all", label: "All" },
  { key: "critical", label: "Critical" },
  { key: "warning", label: "Warning" },
  { key: "positive", label: "Positive" },
  { key: "info", label: "Info" },
];

/** Every detected signal across the user's products — each one a change between two stored observations. */
export default async function SignalsPage({ searchParams }: { searchParams: Promise<{ days?: string; severity?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const days = RANGES.includes(Number(sp.days) as (typeof RANGES)[number]) ? Number(sp.days) : 30;
  const severity = SEVERITIES.some((s) => s.key === sp.severity) ? (sp.severity as SignalSeverity | "all") : "all";
  const db = await getDb();
  const now = new Date();
  const [signals, settings, catalog] = await Promise.all([loadSignals(db, user.id, { sinceDays: days, limit: 500 }), loadUserSettings(db, user.id), loadCatalog(db, user.id, now)]);
  const titleOf = new Map(catalog.products.map((p) => [p.productId, p.title]));
  const shown = severity === "all" ? signals : signals.filter((s) => s.severity === severity);
  const byProduct = new Map<string, typeof shown>();
  for (const s of shown) byProduct.set(s.productId, [...(byProduct.get(s.productId) ?? []), s]);
  const groups = [...byProduct.entries()].sort((a, b) => (b[1][0]?.detectedAt ?? "").localeCompare(a[1][0]?.detectedAt ?? ""));
  const count = (k: SignalSeverity) => signals.filter((s) => s.severity === k).length;
  const href = (o: { days?: number; severity?: string }) => `/signals?days=${o.days ?? days}&severity=${o.severity ?? severity}`;

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Command · Signals"
        title="Signals"
        description="What changed in your research: competition, supplier prices, margins, sell-through, search interest, stock and seasonal windows. Each signal compares two stored observations — history starts at your first analysis and is never back-filled."
      />
      <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="Filter signals">
        <div className="inline-flex rounded-md border bg-surface-2/60 p-0.5" role="group" aria-label="Period">
          {RANGES.map((d) => (
            <Link key={d} href={href({ days: d })} aria-current={d === days ? "true" : undefined} className={cn("rounded-[5px] px-2.5 py-1 text-xs font-medium", d === days ? "bg-surface-3 text-foreground" : "text-muted-foreground hover:text-foreground")}>
              {d} days
            </Link>
          ))}
        </div>
        <div className="inline-flex flex-wrap rounded-md border bg-surface-2/60 p-0.5" role="group" aria-label="Severity">
          {SEVERITIES.map((s) => (
            <Link key={s.key} href={href({ severity: s.key })} aria-current={s.key === severity ? "true" : undefined} className={cn("rounded-[5px] px-2.5 py-1 text-xs font-medium", s.key === severity ? "bg-surface-3 text-foreground" : "text-muted-foreground hover:text-foreground")}>
              {s.label}
              {s.key !== "all" ? <span className="ml-1 font-mono text-[10px] text-subtle tabular">{count(s.key)}</span> : <span className="ml-1 font-mono text-[10px] text-subtle tabular">{signals.length}</span>}
            </Link>
          ))}
        </div>
      </div>
      {!groups.length ? (
        <EmptyState icon={Zap} title={signals.length ? "No signals match this filter" : "No signals in this period"} description="Signals appear when a product has two stored observations that differ meaningfully — re-analyse a product, import fresh research or capture its supplier page again." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2" data-testid="signals-page">
          {groups.map(([productId, list]) => (
            <Panel key={productId} label={`${list.length} signal${list.length === 1 ? "" : "s"}`} title={<Link href={`/products/${productId}`} className="hover:underline">{titleOf.get(productId) ?? "Product"}</Link>} tone={list.some((s) => s.severity === "critical") ? "bad" : list.some((s) => s.severity === "warning") ? "warn" : list.some((s) => s.severity === "positive") ? "good" : undefined}>
              <SignalList signals={list} currency={settings.currency} compact max={6} />
            </Panel>
          ))}
        </div>
      )}
    </div>
  );
}
