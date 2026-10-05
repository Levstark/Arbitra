import Link from "next/link";
import { CONFIDENCE_LABELS, CONFIDENCE_ORDER } from "@/lib/intelligence/core";
import { PULSE_SECTION_META, PULSE_SECTIONS, type MarketPulse, type PulseFilters, type PulseSection } from "@/lib/intelligence/market-pulse";
import { SIGNAL_LABELS } from "@/lib/intelligence/signals";
import { formatMoney } from "@/lib/domain/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfidenceBadge } from "@/components/intelligence/shared";
import { EvidenceBadges } from "@/components/intelligence/evidence-badge";
import { ClassificationBadge } from "@/components/intelligence/opportunity/opportunity-card";

const SECTION_ORDER: PulseSection[] = ["HIGH_OPPORTUNITY", "EMERGING", "MOMENTUM", "COMPETITION_COOLING", "MARGIN_EXPANSION", "WATCH", "THREAT"];

const selectClass = "h-9 w-full rounded-md border border-input bg-background/40 px-2 text-sm";

/** GET form — filters live in the URL, so a filtered pulse can be bookmarked or shared. Works without JavaScript. */
export function PulseFiltersForm({ filters, categories, marketplaces, seasons }: { filters: PulseFilters; categories: string[]; marketplaces: string[]; seasons: Array<{ id: string; name: string }> }) {
  return (
    <form method="get" action="/pulse" className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2 lg:grid-cols-5">
      <div className="space-y-1">
        <Label htmlFor="f-category" className="text-xs">Category</Label>
        <select id="f-category" name="category" defaultValue={filters.category ?? ""} className={selectClass}>
          <option value="">Any</option>
          {categories.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="f-marketplace" className="text-xs">Marketplace</Label>
        <select id="f-marketplace" name="marketplace" defaultValue={filters.marketplace ?? ""} className={selectClass}>
          <option value="">Any</option>
          {marketplaces.map((m) => (
            <option key={m} value={m}>{m}</option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label htmlFor="f-minc" className="text-xs">Supplier cost min</Label>
          <Input id="f-minc" name="minSupplierCost" type="number" min={0} step="0.01" defaultValue={filters.minSupplierCost ?? ""} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="f-maxc" className="text-xs">max</Label>
          <Input id="f-maxc" name="maxSupplierCost" type="number" min={0} step="0.01" defaultValue={filters.maxSupplierCost ?? ""} />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="f-margin" className="text-xs">Min margin %</Label>
        <Input id="f-margin" name="minMargin" type="number" step="1" defaultValue={filters.minMargin ?? ""} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="f-comp" className="text-xs">Max competing sellers</Label>
        <Input id="f-comp" name="maxCompetition" type="number" min={0} step="1" defaultValue={filters.maxCompetition ?? ""} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="f-conf" className="text-xs">Min confidence</Label>
        <select id="f-conf" name="minConfidence" defaultValue={filters.minConfidence ?? ""} className={selectClass}>
          <option value="">Any</option>
          {CONFIDENCE_ORDER.filter((l) => l !== "INSUFFICIENT_DATA").map((l) => (
            <option key={l} value={l}>{CONFIDENCE_LABELS[l]}</option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="f-opp" className="text-xs">Min opportunity</Label>
        <Input id="f-opp" name="minOpportunity" type="number" min={0} max={100} step="1" defaultValue={filters.minOpportunity ?? ""} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="f-season" className="text-xs">Season</Label>
        <select id="f-season" name="season" defaultValue={filters.season ?? ""} className={selectClass}>
          <option value="">Any</option>
          {seasons.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="f-age" className="text-xs">Freshness (max days old)</Label>
        <Input id="f-age" name="maxAgeDays" type="number" min={0} step="1" defaultValue={filters.maxAgeDays ?? ""} />
      </div>
      <div className="flex items-end gap-2">
        <Button type="submit" size="sm">Apply filters</Button>
        <Button asChild type="button" size="sm" variant="ghost">
          <Link href="/pulse">Reset</Link>
        </Button>
      </div>
    </form>
  );
}

export function MarketPulseView({ pulse, currency }: { pulse: MarketPulse; currency: string }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {SECTION_ORDER.filter((s) => PULSE_SECTIONS.includes(s)).map((section) => {
        const meta = PULSE_SECTION_META[section];
        const entries = pulse.sections[section];
        const total = pulse.sectionTotals[section];
        return (
          <Card key={section} id={`pulse-${section.toLowerCase()}`}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm tracking-wide uppercase">
                {meta.title}
                <Badge variant={entries.length ? (section === "THREAT" ? "bad" : "secondary") : "muted"} className="text-[10px]">{total}</Badge>
              </CardTitle>
              <CardDescription className="text-xs">{meta.description}</CardDescription>
            </CardHeader>
            <CardContent>
              {entries.length ? (
                <ul className="divide-y">
                  {entries.map(({ item, reason }) => (
                    <li key={item.productId} className="py-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <Link href={`/products/${item.productId}`} className="min-w-0 text-sm font-medium hover:underline">
                          <span className="line-clamp-1">{item.title}</span>
                        </Link>
                        <span className="shrink-0 text-sm font-semibold tabular">{item.opportunity ?? "—"}</span>
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">{reason}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <ClassificationBadge code={item.classification} className="text-[10px]" />
                        <ConfidenceBadge level={item.confidenceLevel} prefix={null} />
                        {item.isDemo ? <Badge variant="excellent" className="text-[10px]">DEMO</Badge> : null}
                        <EvidenceBadges badges={(item.evidenceBadges ?? []).filter((b) => b !== "DEMO_DATA")} />
                        <span>Margin {item.marginPct === null ? "—" : `${item.marginPct.toFixed(1)}%`}</span>
                        <span>· Sellers {item.uniqueSellers ?? "—"}</span>
                        <span>· Supplier {item.supplierPrice === null ? "—" : formatMoney(item.supplierPrice, currency)}</span>
                        {item.sellThroughPct !== null && item.sellThroughPct !== undefined ? <span>· Sell-through {item.sellThroughPct}%</span> : null}
                        {item.historicalSalesUnavailable ? <span>· no sold data</span> : null}
                        {item.signals.slice(0, 2).map((s) => (
                          <Badge key={s.key} variant="outline" className="text-[10px]">{SIGNAL_LABELS[s.type]}</Badge>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{meta.empty}</p>
              )}
              {total > entries.length ? <p className="mt-2 text-xs text-muted-foreground">Showing {entries.length} of {total}.</p> : null}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
