import Link from "next/link";
import { formatMoney } from "@/lib/domain/format";
import type { PerformanceEntry, SellerComparison, SellerDossier, SellerPerformance } from "@/lib/intelligence/seller-intel";
import { Badge } from "@/components/ui/badge";
import { Activity, GitCompare, Layers, ShieldAlert, Tag, TrendingUp, UserSearch } from "lucide-react";
import { Panel } from "@/components/system/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ConfidenceBadge, DemoNotice, ExplainedScoreView, Note } from "@/components/intelligence/shared";

const pct = (n: number) => `${Math.round(n * 100)}%`;

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <div className="label-caps truncate">{label}</div>
      <div className="font-mono text-lg font-semibold tracking-tight tabular">{value ?? <span className="font-sans text-sm font-normal text-muted-foreground italic">Data unavailable</span>}</div>
      {hint ? <div className="text-[11px] text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

function PerformanceList({ title, entries, currency, empty }: { title: string; entries: PerformanceEntry[]; currency: string; empty: string }) {
  return (
    <div className="space-y-2">
      <div className="label-caps">{title}</div>
      {entries.length ? (
        <ul className="space-y-2">
          {entries.map((e) => (
            <li key={e.listingId} className="rounded-md border border-border/70 bg-surface-1/50 p-2.5 text-sm">
              <div className="flex items-start justify-between gap-2">
                <span className="line-clamp-1 font-medium">{e.title}</span>
                <Badge variant={e.evidence === "REAL" ? "info" : e.evidence === "OBSERVED" ? "good" : "warn"} className="shrink-0 text-[10px]">{e.evidence}</Badge>
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                {e.metric}
                {e.price !== null ? ` · ${formatMoney(e.price + (e.shipping ?? 0), currency)}` : ""}
                {!e.active ? " · no longer active" : ""}
              </div>
              {e.signals.length ? (
                <details className="mt-1">
                  <summary className="cursor-pointer font-mono text-[10.5px] tracking-[0.08em] text-core uppercase select-none">Signals</summary>
                  <ul className="mt-1 space-y-0.5 text-[11px] text-muted-foreground">
                    {e.signals.map((s) => (
                      <li key={s}>• {s}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">{empty}</p>
      )}
    </div>
  );
}

export function SellerPerformanceCard({ performance, currency }: { performance: SellerPerformance; currency: string }) {
  return (
    <Panel label="Evidence-ranked" title="Seller product performance" icon={TrendingUp} meta={<ConfidenceBadge confidence={performance.confidence} />} bodyClassName="space-y-4">
        <p className="text-xs text-muted-foreground">
          Ranked only on evidence Arbitra can show: reported sold history, its own observed sold-counter changes, or a clearly labelled estimate. No listing is ranked higher than its evidence supports.
        </p>
        {performance.message ? <Note>{performance.message}</Note> : null}
        <div className="grid gap-4 md:grid-cols-2">
          <PerformanceList title={performance.labels.best} entries={performance.best} currency={currency} empty="No listings with enough evidence to rank." />
          <PerformanceList title={performance.labels.weakest} entries={performance.weakest} currency={currency} empty="No listings with enough evidence to rank." />
          <PerformanceList title={performance.labels.emerging} entries={performance.emerging} currency={currency} empty="Needs repeated observations to spot new, growing listings." />
          <PerformanceList title={performance.labels.declining} entries={performance.declining} currency={currency} empty="Needs repeated observations to spot slowing or removed listings." />
        </div>
        {performance.notes.length ? (
          <ul className="space-y-0.5 text-[11px] text-muted-foreground">
            {performance.notes.map((n) => (
              <li key={n}>• {n}</li>
            ))}
          </ul>
        ) : null}
    </Panel>
  );
}

export function SellerDossierView({ dossier: d, performance, currency }: { dossier: SellerDossier; performance: SellerPerformance; currency: string }) {
  return (
    <div className="space-y-4">
      <DemoNotice show={d.isDemo} />
      <header className="space-y-1.5">
        <p className="label-caps">Intelligence · Seller dossier</p>
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight sm:text-[22px]">
          <span className="font-mono">{d.identity.username}</span>
          <Badge variant="secondary">{d.identity.marketplace}</Badge>
          {d.feedback.topRated ? <Badge variant="good">Top Rated</Badge> : null}
          <ConfidenceBadge confidence={d.confidence} />
        </h1>
        <p className="text-xs text-muted-foreground">{d.provenance.label}</p>
      </header>
      <Panel label={`SELLER DOSSIER — ${d.identity.username}`} icon={UserSearch} tone="core" bodyClassName="space-y-5">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Stat label="Feedback" value={d.feedback.score === null ? null : d.feedback.score.toLocaleString("en-GB")} />
            <Stat label="Positive feedback" value={d.feedback.percentage === null ? null : `${d.feedback.percentage}%`} />
            <Stat label="Active listings in your research" value={d.activeResearchedListings.count} hint={d.activeResearchedListings.label} />
            <Stat label="Your products they compete on" value={d.productOverlap.matchedProductCount} hint={d.productOverlap.label} />
          </div>
          {d.summary.length ? (
            <ul className="space-y-1 text-sm">
              {d.summary.map((s) => (
                <li key={s}>• {s}</li>
              ))}
            </ul>
          ) : null}
          <div className="grid gap-3 md:grid-cols-3">
            <ExplainedScoreView s={d.sellerStrength} />
            <ExplainedScoreView s={d.pricingAggressiveness} />
            <ExplainedScoreView s={d.threatScore} />
          </div>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel label="Products & categories" icon={Layers} bodyClassName="space-y-4 text-sm">
            <p className="text-xs text-muted-foreground">{d.productDiversity.text}</p>
            {d.categoryConcentration ? <p>{d.categoryConcentration.text}</p> : null}
            {d.categories.length ? (
              <ul className="space-y-1">
                {d.categories.slice(0, 8).map((c) => (
                  <li key={c.name} className="space-y-1">
                    <div className="flex justify-between gap-3">
                      <span className="truncate">{c.name}</span>
                      <span className="font-mono text-[11px] text-muted-foreground tabular">
                        {c.count} · {pct(c.share)}
                      </span>
                    </div>
                    <div className="h-1 overflow-hidden rounded-full bg-surface-3" aria-hidden>
                      <div className="h-full rounded-full bg-core/70" style={{ width: `${Math.round(c.share * 100)}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">No category data in your research.</p>
            )}
            {d.matchedProducts.length ? (
              <div className="space-y-1.5 border-t border-border/60 pt-3">
                <div className="label-caps">Your products they compete on</div>
                {d.matchedProducts.map((m) => (
                  <Link key={m.productId} href={`/products/${m.productId}`} className="flex items-center justify-between gap-3 rounded px-1 py-1 hover:bg-surface-2/60">
                    <span className="truncate">{m.title}</span>
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                      {m.role} · {m.matchScore}%{m.sellerPrice !== null ? ` · ${formatMoney(m.sellerPrice, currency)}` : ""}
                      {m.vsMarketMedian !== null ? ` (${m.vsMarketMedian > 0 ? "+" : ""}${Math.round(m.vsMarketMedian * 100)}% vs median)` : ""}
                    </span>
                  </Link>
                ))}
              </div>
            ) : null}
        </Panel>
        <Panel label="Pricing & postage" icon={Tag} meta={<span>incl. postage where known</span>} bodyClassName="grid grid-cols-2 gap-4 text-sm">
            <Stat label="Median listing price" value={d.priceSummary ? formatMoney(d.priceSummary.median, currency) : null} hint={d.priceSummary ? `${formatMoney(d.priceSummary.min, currency)} – ${formatMoney(d.priceSummary.max, currency)} across ${d.priceSummary.count}` : undefined} />
            <Stat label="Price vs market" value={d.pricePositioning ? d.pricePositioning.label : null} hint={d.pricePositioning?.text} />
            <Stat label="Free postage" value={d.shippingStrategy ? pct(d.shippingStrategy.freeShare) : null} hint={d.shippingStrategy?.text ?? "Postage not shown for these listings"} />
            <Stat label="Observed price changes" value={d.observedActivity.priceChanges ? d.observedActivity.priceChanges.total : null} hint={d.observedActivity.priceChanges ? `${d.observedActivity.priceChanges.cuts} cuts, ${d.observedActivity.priceChanges.rises} rises` : "Needs repeated snapshots"} />
        </Panel>
      </div>

      <Panel label="Activity over time" icon={Activity} bodyClassName="space-y-3 text-sm">
          <p className="text-xs text-muted-foreground">{d.observedActivity.label}</p>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Stat label="New listings (7 days)" value={d.observedActivity.additions7} />
            <Stat label="New listings (30 days)" value={d.observedActivity.additions30} />
            <Stat label="Removed (30 days)" value={d.observedActivity.removals30} />
            <Stat label="Observations" value={d.behaviourOverTime.observationCount} />
          </div>
          {[...d.observedActivity.notes, ...d.behaviourOverTime.summary].map((n) => (
            <p key={n} className="text-xs text-muted-foreground">• {n}</p>
          ))}
      </Panel>

      <SellerPerformanceCard performance={performance} currency={currency} />
    </div>
  );
}

export function SellerComparisonView({ comparison: c, currency }: { comparison: SellerComparison; currency: string }) {
  return (
    <div className="space-y-4">
      <DemoNotice show={c.isDemo} />
      <Panel label="COMPARE SELLERS" title={`${c.sellers.length} sellers side by side`} icon={GitCompare} tone="core" meta={<ConfidenceBadge level={c.confidenceLevel} />}>
          <p className="mb-3 text-xs text-muted-foreground">From your own research only. “—” means Arbitra has no data for that seller — it is never shown as zero. The leader on each row is highlighted.</p>
          <div className="overflow-hidden rounded-md border border-border/70">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Metric</TableHead>
                {c.sellers.map((s) => (
                  <TableHead key={s.sellerKey}>
                    <Link href={`/sellers/${s.sellerKey}`} className="hover:underline">{s.username}</Link>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {c.rows.map((r) => (
                <TableRow key={r.key}>
                  <TableCell>
                    <div className="text-sm">{r.label}</div>
                    {r.hint ? <div className="text-[11px] text-muted-foreground">{r.hint}</div> : null}
                  </TableCell>
                  {r.cells.map((cell, i) => (
                    <TableCell key={c.sellers[i].sellerKey} className={r.leaders.includes(i) ? "bg-core/[0.06] font-mono font-semibold text-core tabular" : "font-mono tabular"}>
                      {r.format === "money" && cell.value !== null ? formatMoney(cell.value, currency) : cell.display}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </div>
      </Panel>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel label="Overlap" icon={Layers} bodyClassName="space-y-2 text-sm">
            <p className="text-xs text-muted-foreground">Shared products from your research and shared categories.</p>
            {c.overlaps.map((o) => (
              <div key={`${o.a}-${o.b}`} className="rounded-md border border-border/70 bg-surface-1/50 p-2.5">
                <div className="font-medium">
                  {o.aName} × {o.bName}
                </div>
                <div className="text-xs text-muted-foreground">
                  {o.sharedProducts.length} shared product{o.sharedProducts.length === 1 ? "" : "s"} · {o.sharedCategories.length} shared categor{o.sharedCategories.length === 1 ? "y" : "ies"}
                  {o.sharedProducts.length ? `: ${o.sharedProducts.map((p) => p.title).slice(0, 3).join(", ")}` : ""}
                </div>
              </div>
            ))}
        </Panel>
        <Panel label="Summary" icon={ShieldAlert} bodyClassName="space-y-2 text-sm">
            {c.summaries.map((s) => (
              <p key={s.sellerKey}>
                <span className="font-medium">{s.username}:</span> <span className="text-muted-foreground">{s.text}</span>
              </p>
            ))}
            {c.notes.map((n) => (
              <p key={n} className="text-xs text-muted-foreground">• {n}</p>
            ))}
        </Panel>
      </div>
    </div>
  );
}
