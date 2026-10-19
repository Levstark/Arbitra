import { Download, History, Users } from "lucide-react";
import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { getCompetitorRows, listProductsForPicker } from "@/lib/services/reports-service";
import { getUserContext } from "@/lib/services/settings-service";
import { getResearchSession, listCompetitors, listResearchSessions, type CompetitorSort } from "@/lib/services/competitors/competitor-db-service";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/empty-state";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/system/panel";
import { CompetitorTable } from "@/components/product/competitor-table";
import { CompetitorDatabase } from "@/components/competitors/competitor-database";
import { formatMoney } from "@/lib/domain/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Competitor Research" };

const SORTS: Array<[CompetitorSort, string]> = [["sold", "Most dated sales"], ["listings", "Most listings seen"], ["products", "Most overlap with your products"], ["price", "Highest median sold price"], ["recent", "Seen most recently"], ["name", "Name"]];
type Search = { product?: string; period?: string; days?: string; sort?: string; page?: string; search?: string; minSold?: string; overlap?: string; session?: string };

export default async function CompetitorsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const custom = sp.period === "custom" ? Number(sp.days) : NaN;
  const periodDays = Number.isFinite(custom) && custom >= 1 ? Math.min(365, Math.round(custom)) : [7, 30, 90].includes(Number(sp.period)) ? Number(sp.period) : 30;
  const sort = (SORTS.find(([s]) => s === sp.sort)?.[0] ?? "sold") as CompetitorSort;
  const query = { periodDays, sort, page: Number(sp.page ?? 1) || 1, search: sp.search?.trim() || undefined, minSold: Number(sp.minSold ?? 0) || undefined, overlapOnly: sp.overlap === "1" };
  const [db, sessions, session, rows, products, ctx] = await Promise.all([
    listCompetitors(user.id, query),
    listResearchSessions(user.id),
    sp.session ? getResearchSession(user.id, sp.session) : Promise.resolve(null),
    getCompetitorRows(user.id, sp.product),
    listProductsForPicker(user.id),
    getUserContext(user.id),
  ]);
  const cur = ctx.settings.currency;
  const qs = (over: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    const all = { period: sp.period ?? String(periodDays), days: sp.days, sort, search: query.search, minSold: query.minSold, overlap: query.overlapOnly ? "1" : undefined, ...over };
    for (const [k, v] of Object.entries(all)) if (v !== undefined && v !== "") p.set(k, String(v));
    return p.toString();
  };
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Intelligence · Competitors"
        title="Competitor Research"
        description="Every eBay seller seen on the result pages you captured — deduplicated, with the dated sales, listings and prices those pages showed. Select competitors to research them together. Nothing is fetched; seller revenue is never estimated."
      />

      {session ? (
        <Panel label="Research session" icon={History} title={session.name} meta={<a href={`/api/competitors/sessions/${session.id}?format=csv`} className="inline-flex items-center gap-1 hover:text-foreground"><Download className="size-3.5" aria-hidden /> Export CSV</a>} tone="core">
          <ul className="space-y-2" data-testid="competitor-session">
            {session.results.map((r) => (
              <li key={r.seller} className="rounded-md border border-border px-3 py-2 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-semibold break-all">{r.seller}</span>
                  <span className="text-xs text-muted-foreground">{r.sellerPagesCaptured ? `${r.productsFound} product${r.productsFound === 1 ? "" : "s"} on their captured pages` : "Their own pages aren't captured yet"}</span>
                </div>
                {r.topProducts.length ? (
                  <ul className="mt-1 space-y-0.5 text-xs">
                    {r.topProducts.map((p) => <li key={p.title} className="flex justify-between gap-3"><span className="min-w-0 truncate">{p.title}</span><span className="shrink-0 font-mono tabular text-muted-foreground">{p.sold30 ?? 0} sold/30d · {formatMoney(p.typicalPrice, cur)}</span></li>)}
                  </ul>
                ) : null}
                {!r.sellerPagesCaptured && r.captureLinks ? <a href={r.captureLinks.sold} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-11 items-center text-xs text-core underline">Open their sold items, then capture with the Companion</a> : null}
                {r.error ? <p className="mt-1 text-xs text-bad">{r.error}</p> : null}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-muted-foreground">Saved {new Date(session.createdAt).toLocaleString("en-GB")} · {session.periodDays}-day period · from your stored captures at that time.</p>
        </Panel>
      ) : null}

      <nav aria-label="Period" className="flex flex-wrap items-center gap-2" data-testid="competitor-periods">
        {[7, 30, 90].map((d) => (
          <Link key={d} href={`/competitors?${qs({ period: d, days: undefined, page: undefined })}`} aria-current={periodDays === d && sp.period !== "custom" ? "true" : undefined} className={`inline-flex min-h-11 min-w-14 items-center justify-center rounded-md border px-3 font-mono text-xs font-semibold ${periodDays === d && sp.period !== "custom" ? "border-core/60 bg-core/15" : "border-border text-muted-foreground hover:bg-surface-2"}`}>
            {d}D
          </Link>
        ))}
        {sp.period === "custom" ? <span className="rounded-md border border-core/60 bg-core/15 px-3 py-2 font-mono text-xs font-semibold">{periodDays}D</span> : null}
      </nav>
      <details className="surface-panel rounded-lg p-3" open={Boolean(query.search || query.minSold || query.overlapOnly || sp.period === "custom" || sp.sort)}>
      <summary className="min-h-11 cursor-pointer py-2 text-sm">Filters, sorting and custom period</summary>
      <form method="get" className="grid gap-2 pt-2 sm:grid-cols-2 lg:grid-cols-6 lg:items-end" data-testid="competitor-filters">
        <label className="text-xs">
          <span className="label-caps mb-1 block">Period</span>
          <select name="period" defaultValue={sp.period === "custom" ? "custom" : String(periodDays)} className="h-11 w-full rounded-md border border-border bg-surface-1 px-2 text-sm">
            <option value="7">7 days</option>
            <option value="30">30 days</option>
            <option value="90">90 days</option>
            <option value="custom">Custom</option>
          </select>
        </label>
        <label className="text-xs">
          <span className="label-caps mb-1 block">Custom days</span>
          <input name="days" type="number" min={1} max={365} defaultValue={sp.days ?? ""} className="h-11 w-full rounded-md border border-border bg-surface-1 px-2 text-sm" placeholder="1–365" />
        </label>
        <label className="text-xs">
          <span className="label-caps mb-1 block">Sort</span>
          <select name="sort" defaultValue={sort} className="h-11 w-full rounded-md border border-border bg-surface-1 px-2 text-sm">
            {SORTS.map(([s, l]) => <option key={s} value={s}>{l}</option>)}
          </select>
        </label>
        <label className="text-xs">
          <span className="label-caps mb-1 block">Seller name</span>
          <input name="search" defaultValue={query.search ?? ""} className="h-11 w-full rounded-md border border-border bg-surface-1 px-2 text-sm" placeholder="Search" />
        </label>
        <label className="text-xs">
          <span className="label-caps mb-1 block">Min. dated sales</span>
          <input name="minSold" type="number" min={0} defaultValue={query.minSold ?? ""} className="h-11 w-full rounded-md border border-border bg-surface-1 px-2 text-sm" />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex min-h-11 items-center gap-2 text-xs"><input type="checkbox" name="overlap" value="1" defaultChecked={query.overlapOnly} className="size-5" /> Competes on my products</label>
          <Button type="submit" size="sm" className="min-h-11">Apply</Button>
        </div>
      </form>
      </details>

      <Panel label="Competitor database" icon={Users} title={`${db.total} seller${db.total === 1 ? "" : "s"} seen on your captured pages`} meta={<a href={`/api/competitors?${qs({ format: "csv" })}`} className="inline-flex items-center gap-1 hover:text-foreground" data-testid="competitor-export"><Download className="size-3.5" aria-hidden /> Export CSV</a>}>
        {db.rows.length ? (
          <>
            <CompetitorDatabase rows={db.rows} periodDays={db.periodDays} currency={cur} />
            {db.pages > 1 ? (
              <nav className="mt-3 flex flex-wrap items-center gap-2 text-sm" aria-label="Pages">
                {db.page > 1 ? <Link className="inline-flex min-h-11 items-center rounded-md border border-border px-3" href={`/competitors?${qs({ page: db.page - 1 })}`}>Previous</Link> : null}
                <span className="text-xs text-muted-foreground">Page {db.page} of {db.pages}</span>
                {db.page < db.pages ? <Link className="inline-flex min-h-11 items-center rounded-md border border-border px-3" href={`/competitors?${qs({ page: db.page + 1 })}`}>Next</Link> : null}
              </nav>
            ) : null}
          </>
        ) : (
          <EmptyState
            icon={Users}
            title={query.search || query.minSold || query.overlapOnly ? "No sellers match these filters" : "No competitors seen yet"}
            description="Competitors come from eBay result pages you capture with the Browser Companion — product searches, wider searches and sellers' own sold pages. Listings that don't show a seller name are never counted as a seller."
            action={<Button asChild><Link href="/companion">Browser Companion</Link></Button>}
          />
        )}
      </Panel>

      {sessions.length ? (
        <Panel label="Saved research sessions" icon={History} title={`${sessions.length} session${sessions.length === 1 ? "" : "s"}`}>
          <ul className="divide-y divide-border/60 text-sm" data-testid="competitor-sessions">
            {sessions.slice(0, 10).map((s) => (
              <li key={s.id}><Link href={`/competitors?session=${s.id}`} className="flex min-h-11 items-center justify-between gap-3 hover:underline"><span className="min-w-0 truncate">{s.name}</span><span className="shrink-0 text-xs text-muted-foreground">{(s.sellers as string[]).length} sellers · {s.periodDays}d</span></Link></li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {rows.length || sp.product ? (
        <details className="surface-panel rounded-lg p-3" open={Boolean(sp.product) || (!db.rows.length && rows.length > 0)}>
          <summary className="min-h-11 cursor-pointer py-2 text-sm">Listings returned by marketplace analyses (official API) · {rows.length}</summary>
          <CompetitorTable rows={rows} products={products} selectedProduct={sp.product ?? null} currency={cur} />
        </details>
      ) : null}
    </div>
  );
}
