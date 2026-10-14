"use client";

import { useState } from "react";
import Link from "next/link";
import { DecisionChip } from "@/components/system/verdict";
import { STRENGTH_LABELS } from "@/lib/analyst/decision";
import { filterDiscovery, type DiscoveryFilters, type DiscoveryItem } from "@/lib/intelligence/discovery";
import { Panel } from "@/components/system/panel";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfidenceBadge } from "@/components/intelligence/shared";

export function StoredDiscovery({ items }: { items: DiscoveryItem[] }) {
  const [filters, setFilters] = useState<DiscoveryFilters>({});
  const shown = filterDiscovery(items, filters);
  const choices = (key: "category" | "seasons") => [...new Set(items.flatMap((i) => i[key] ?? []))].sort();
  const selectClass = "mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm";
  const numbers: Array<[keyof DiscoveryFilters, string]> = [["minPrice", "Min supplier price"], ["maxPrice", "Max supplier price"], ["minMargin", "Min estimated margin %"], ["maxSellers", "Max observed sellers"], ["minVelocity", "Min observed sold / day"], ["maxAgeDays", "Observed within days"]];
  const money = (n: number | null, currency: string) => n === null ? "UNAVAILABLE" : new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(n);
  return <section className="space-y-4" aria-label="Discover from saved evidence">
    <Panel label="Your evidence universe" title="Discover from what you know" meta={<Badge variant="info">{items.length} research items</Badge>}>
      <p className="text-sm text-muted-foreground">Captures, imports, watchlists and historical research. Opportunity rankings require legitimate sales evidence, cost data and at least medium confidence. API access is optional.</p>
      <label className="mt-4 block text-xs text-muted-foreground">Search saved research<Input className="mt-1" placeholder="Product, keyword or source…" value={filters.query ?? ""} onChange={(e) => setFilters({ ...filters, query: e.target.value })} /></label>
      <details className="mt-3"><summary className="min-h-11 cursor-pointer py-3 text-sm text-core">Evidence filters</summary>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{numbers.map(([key, label]) => <label key={key} className="text-xs text-muted-foreground">{label}<Input className="mt-1" type="number" step="any" value={String(filters[key] ?? "")} onChange={(e) => setFilters({ ...filters, [key]: e.target.value === "" ? undefined : Number(e.target.value) })} /></label>)}
          <label className="text-xs text-muted-foreground">Min confidence<select className={selectClass} value={filters.confidence ?? ""} onChange={(e) => setFilters({ ...filters, confidence: e.target.value as DiscoveryFilters["confidence"] })}><option value="">Any / unknown</option>{["LOW", "MEDIUM", "HIGH", "VERY_HIGH"].map((s) => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}</select></label>
          <label className="text-xs text-muted-foreground">Category<select className={selectClass} value={filters.category ?? ""} onChange={(e) => setFilters({ ...filters, category: e.target.value })}><option value="">All categories</option>{choices("category").map((s) => <option key={s}>{s}</option>)}</select></label>
          <label className="text-xs text-muted-foreground">Seasonal window<select className={selectClass} value={filters.season ?? ""} onChange={(e) => setFilters({ ...filters, season: e.target.value })}><option value="">All windows</option>{choices("seasons").map((s) => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}</select></label>
          <label className="text-xs text-muted-foreground">Risk flags<select className={selectClass} value={filters.risk ?? ""} onChange={(e) => setFilters({ ...filters, risk: e.target.value })}><option value="">All / unknown</option><option value="flagged">Risk flagged</option><option value="none">No recorded risk flag</option></select></label>
          <label className="text-xs text-muted-foreground">Supplier availability<select className={selectClass} value={filters.stock ?? ""} onChange={(e) => setFilters({ ...filters, stock: e.target.value })}><option value="">Any</option><option value="in_stock">In stock when observed</option><option value="out_of_stock">Out of stock</option><option value="unknown">Unknown</option></select></label>
        </div><p className="mt-3 text-xs text-muted-foreground">Missing values do not pass numerical filters. Prices use each item’s displayed currency; compare items in the same currency. Freshness refers to the latest source observation, not a new calculation.</p>
      </details>
      {Object.values(filters).some((v) => v !== undefined && v !== "") ? <Button variant="ghost" onClick={() => setFilters({})}>Clear filters</Button> : null}
    </Panel>
    <p role="status" className="font-mono text-xs text-muted-foreground">{shown.length} of {items.length} items · stronger evidence first, then decision and opportunity</p>
    <div className="grid gap-3 xl:grid-cols-2">{shown.map((i) => <article key={i.id} className="surface-panel min-w-0 rounded-lg p-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><h2 className="min-w-0 flex-1 break-words text-sm font-semibold"><Link className="text-core hover:underline" href={i.href}>{i.title}</Link></h2><span className="flex flex-wrap items-center gap-1.5">{i.decision ? <DecisionChip verdict={i.decision} /> : <Badge variant="warn">RESEARCH REQUIRED</Badge>}{i.opportunity !== null ? <Badge variant="info">Opportunity {i.opportunity}/100</Badge> : null}</span></div>
      <div className="mt-3 flex flex-wrap gap-2">{i.strength ? <Badge variant={i.strength === "STRONG" ? "good" : i.strength === "MODERATE" ? "info" : "warn"}>{STRENGTH_LABELS[i.strength]}</Badge> : <ConfidenceBadge level={i.confidence} />}{i.risk ? <Badge variant="bad">Risk flagged</Badge> : null}{i.provenance.map((p) => <Badge key={p} variant="secondary">{p.replaceAll("_", " ")}</Badge>)}</div>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-xs">{[["Supplier price", money(i.price, i.currency)], ["Est. margin", i.margin === null ? "UNAVAILABLE" : `${Math.round(i.margin)}%`], ["Sellers", i.sellers ?? "UNAVAILABLE"], [i.velocitySearchLevel ? "≈ Sold / 30 days (search)" : "≈ Sold / 30 days", i.soldPerDay === null ? "UNAVAILABLE" : String(Math.round(i.soldPerDay * 30))], ["Supplier stock", i.stock?.replaceAll("_", " ") ?? "UNAVAILABLE"], ["Latest observation", i.observedAt ? new Date(i.observedAt).toLocaleDateString("en-GB") : "NO DATA YET"]].map(([k,v]) => <div key={k}><dt className="text-muted-foreground">{k}</dt><dd className="mt-1 break-words font-mono">{v}</dd></div>)}</dl>
      {i.velocityBasis ? <p className="mt-3 text-xs text-muted-foreground">Velocity basis: {i.velocityBasis}.</p> : null}<p className="mt-3 text-xs leading-relaxed text-muted-foreground">{i.note}</p>
      <Link href={i.href} className="mt-3 inline-flex min-h-11 items-center text-sm text-core underline">Inspect evidence</Link>
    </article>)}</div>
    {!shown.length ? <div className="surface-panel rounded-lg p-6"><p className="font-medium">{items.length ? "No items match these filters" : "NO DATA YET"}</p><p className="mt-2 text-sm text-muted-foreground">Capture a supplier page, import a report or save a product reference. Research leads appear here as evidence arrives.</p><div className="mt-3 flex flex-wrap gap-3">{[["/companion", "Browser Companion"], ["/data", "Import data"], ["/analyse", "Analyse a product"]].map(([href,label]) => <Link className="inline-flex min-h-11 items-center text-sm text-core underline" key={href} href={href}>{label}</Link>)}</div></div> : null}
  </section>;
}
