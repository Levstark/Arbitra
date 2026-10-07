import Link from "next/link";
import { Activity, ArrowDownRight, ArrowUpRight, CalendarDays, Crosshair, Database, Gauge, History, Radar, ScanSearch, ShieldAlert, Sparkles, Store, Users, Workflow, Zap } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { getCommandCenter } from "@/lib/services/command/command-center-service";
import { getDashboard } from "@/lib/services/reports-service";
import { getUserContext } from "@/lib/services/settings-service";
import { ProductCard } from "@/components/product/product-card";
import { EmptyState } from "@/components/common/empty-state";
import { VerdictChip } from "@/components/system/verdict";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/system/panel";
import { Metric } from "@/components/system/metric";
import { Freshness } from "@/components/system/status";
import { OpportunityRadar } from "@/components/command/opportunity-radar";
import { ActiveSignals, AgentActivity, ConfidenceEvidence, DataFreshness, IntelligenceStream, MarketState, OwnBusinessHealth, RiskModule, SeasonalWindows } from "@/components/command/modules";

export const dynamic = "force-dynamic";
export const metadata = { title: "Command Center" };

/**
 * ARBITRA COMMAND CENTER — the intelligence core. Every module is real data from the user's own
 * evidence; a module without data says what is missing and how to get it.
 */
export default async function CommandCenterPage() {
  const user = await requireUser();
  const now = new Date();
  const [cc, dash, ctx] = await Promise.all([getCommandCenter(user.id, { now }), getDashboard(user.id), getUserContext(user.id)]);
  const v = cc.verdictCounts;
  const latest = cc.freshness.map((f) => f.at).filter((x): x is string => Boolean(x)).sort().pop() ?? null;
  const evidenced = v.STRONG_SELL + v.SELL;

  return (
    <div className="space-y-4 md:space-y-5" data-testid="command-center">
      {/* ---- header ---- */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0 space-y-1.5">
          <p className="label-caps">Arbitra · Command Center</p>
          <h1 className="text-xl font-semibold tracking-tight sm:text-[22px]">Welcome back{user.displayName ? `, ${user.displayName}` : ""}</h1>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>
              <b className="text-foreground tabular">{cc.portfolio.products}</b> product{cc.portfolio.products === 1 ? "" : "s"} tracked
              {cc.portfolio.demo ? <span className="text-excellent"> · {cc.portfolio.demo} demo</span> : null}
            </span>
            <span>
              <b className="text-foreground tabular">{cc.portfolio.watched}</b> on watch
            </span>
            {latest ? <Freshness at={latest} now={now} label="latest evidence" /> : <span className="text-subtle">no evidence yet</span>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/analyse">
              <ScanSearch /> Analyse product
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/agents">
              <Workflow /> Run agents
            </Link>
          </Button>
          <Button asChild variant="outline" className="hidden sm:inline-flex">
            <Link href="/analyst">
              <Sparkles /> Ask analyst
            </Link>
          </Button>
        </div>
      </div>

      {/* ---- key readings ---- */}
      <section aria-label="Key readings" className="surface-panel grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg px-4 py-3 sm:grid-cols-3 lg:grid-cols-6">
        <Metric label="Evidenced" value={evidenced} tone={evidenced ? "good" : "default"} hint="SELL / STRONG SELL" href="/pulse" />
        <Metric label="Worth watching" value={v.WATCH} tone={v.WATCH ? "info" : "default"} hint="WATCH" />
        <Metric label="Need research" value={v.RESEARCH_MORE} hint="evidence gaps" />
        <Metric label="Risk flags" value={cc.risk.flagged.length} tone={cc.risk.flagged.length ? "bad" : "default"} hint="AVOID / high risk" />
        <Metric label="Signals · 7 days" value={(cc.signals.counts7.warning ?? 0) + (cc.signals.counts7.critical ?? 0) + (cc.signals.counts7.positive ?? 0) + (cc.signals.counts7.info ?? 0)} tone={cc.risk.warnings7 ? "warn" : "default"} hint={`${cc.risk.warnings7} warning`} href="/signals" />
        <Metric label="Avg confidence" value={cc.confidence.average} unit="/100" tone="core" hint="analyst, not the score" />
      </section>

      {/* ---- radar + market ---- */}
      <div className="grid gap-4 xl:grid-cols-12">
        <Panel label="Opportunity Radar" icon={Crosshair} title="Opportunity × evidence confidence" meta={<span>{cc.radar.length} of {cc.portfolio.products} plotted</span>} className="xl:col-span-8" tone="core">
          <OpportunityRadar points={cc.radar} />
        </Panel>
        <Panel label="Market State" icon={Activity} title="Market Pulse over your products" meta={<Link href="/pulse" className="hover:text-foreground">Open →</Link>} className="xl:col-span-4">
          <MarketState market={cc.market} />
        </Panel>
      </div>

      {/* ---- stream / signals / agents ---- */}
      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-12">
        <Panel label="Intelligence Stream" icon={Radar} title="What happened, newest first" className="xl:col-span-5" bodyClassName="max-h-[26rem] overflow-y-auto">
          <IntelligenceStream events={cc.stream} now={now} />
        </Panel>
        <Panel label="Active Signals" icon={Zap} title="Changes between observations" meta={<Link href="/signals" className="hover:text-foreground">All →</Link>} className="xl:col-span-3" tone={cc.risk.warnings7 ? "warn" : undefined}>
          <ActiveSignals signals={cc.signals} now={now} />
        </Panel>
        <Panel label="Agent Activity" icon={Workflow} title="ARBITRA CORE runs" meta={<Link href="/agents" className="hover:text-foreground">Agents →</Link>} className="lg:col-span-2 xl:col-span-4">
          <AgentActivity agents={cc.agents} now={now} />
        </Panel>
      </div>

      {/* ---- confidence / freshness / risk ---- */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel label="Confidence & Evidence" icon={Gauge} title="How much the conclusions can be trusted">
          <ConfidenceEvidence confidence={cc.confidence} evidence={cc.evidence} count={cc.radar.length} />
        </Panel>
        <Panel label="Data Freshness" icon={Database} title="Newest evidence per source" meta={<Link href="/data" className="hover:text-foreground">Data Inbox →</Link>}>
          <DataFreshness rows={cc.freshness} now={now} />
        </Panel>
        <Panel label="Risk" icon={ShieldAlert} title="Products to keep away from" tone={cc.risk.flagged.length ? "bad" : undefined}>
          <RiskModule risk={cc.risk} />
        </Panel>
      </div>

      {/* ---- recent research ---- */}
      <div className="grid gap-4 xl:grid-cols-12">
        <section className="space-y-3 xl:col-span-8" aria-labelledby="recent-products">
          <div className="flex items-center justify-between">
            <h2 id="recent-products" className="label-caps">
              Recently discovered products
            </h2>
            <Link href="/history" className="text-xs text-muted-foreground hover:text-foreground">
              View history →
            </Link>
          </div>
          {dash.recent.length ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {dash.recent.map((a) => (
                <ProductCard key={a.analysisId} item={a} currency={ctx.settings.currency} />
              ))}
            </div>
          ) : (
            <EmptyState
              icon={ScanSearch}
              title="No products analysed yet"
              description="Paste an Amazon product link to see matching eBay listings, demand, competition and estimated profit — every figure with its source."
              action={
                <Button asChild>
                  <Link href="/analyse">Analyse your first product</Link>
                </Button>
              }
            />
          )}
        </section>
        <div className="space-y-4 xl:col-span-4">
          <Panel label="Opportunity changes" icon={History} title="Score moved since the previous analysis">
            {dash.changes.length ? (
              <ul className="divide-y divide-border/60" data-testid="opportunity-changes">
                {dash.changes.map((c) => (
                  <li key={c.analysisId}>
                    <Link href={`/products/${c.productId}`} className="flex items-center gap-2 py-1.5 hover:bg-surface-2/50">
                      <span className="min-w-0 flex-1 truncate text-xs">{c.title}</span>
                      <span className="font-mono text-[11px] text-muted-foreground tabular">
                        {c.previous} → <b className="text-foreground">{c.opportunity}</b>
                      </span>
                      <span className={c.delta > 0 ? "inline-flex items-center text-[11px] text-good tabular" : "inline-flex items-center text-[11px] text-bad tabular"}>
                        {c.delta > 0 ? <ArrowUpRight className="size-3.5" aria-hidden /> : <ArrowDownRight className="size-3.5" aria-hidden />}
                        {c.delta > 0 ? "+" : ""}
                        {c.delta}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">Refresh a product (or re-run a scan) to see how its opportunity changes over time.</p>
            )}
          </Panel>
          <Panel label="Recent scans" icon={Radar} title="Background scans keep running if you leave" meta={<span className="tabular">{dash.stats.usageThisMonth} searches this month</span>}>
            {dash.recentScans.length ? (
              <ul className="divide-y divide-border/60">
                {dash.recentScans.map((sc) => (
                  <li key={sc.id}>
                    <Link href={`/scanner/${sc.id}`} className="flex items-center gap-2 py-1.5 hover:bg-surface-2/50">
                      <span className="min-w-0 flex-1 truncate text-xs">{sc.name}</span>
                      <span className="font-mono text-[11px] text-muted-foreground tabular">
                        {sc.processed}/{sc.total} · {sc.strongFound} strong
                      </span>
                      <VerdictChip verdict={sc.status} tone={sc.status === "completed" ? "good" : sc.status === "failed" ? "bad" : sc.status === "cancelled" ? "muted" : "info"} />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>No scans yet.</span>
                <Link href="/scanner" className="inline-flex items-center gap-1 text-core hover:underline">
                  <Radar className="size-3.5" aria-hidden /> Scanner
                </Link>
                <Link href="/competitors" className="inline-flex items-center gap-1 text-core hover:underline">
                  <Users className="size-3.5" aria-hidden /> Competitor research
                </Link>
              </div>
            )}
          </Panel>
        </div>
      </div>

      {/* ---- seasonal / own business ---- */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel label="Seasonal Windows" icon={CalendarDays} title="UK calendar, next 60 days" meta={<Link href="/seasonal" className="hover:text-foreground">Seasonal →</Link>}>
          <SeasonalWindows windows={cc.seasonal} />
        </Panel>
        <Panel label="Own-Business Health" icon={Store} title="Your store (historical, verified)" meta={<Link href="/data?tab=sellerhub" className="hover:text-foreground">Seller Hub →</Link>}>
          <OwnBusinessHealth own={cc.own} now={now} />
        </Panel>
      </div>
    </div>
  );
}
