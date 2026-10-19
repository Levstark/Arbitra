import { MonitoringOverview } from "@/components/monitoring/streams";
import { ActionQueueSummary } from "@/components/actions/action-summary";
import Link from "next/link";
import { Suspense } from "react";
import { Activity, ArrowDownRight, ArrowUpRight, CalendarDays, Crosshair, Database, Gauge, History, Radar, ScanSearch, ShieldAlert, Sparkles, Store, Users, Workflow, Zap } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { getCommandCenter } from "@/lib/services/command/command-center-service";
import { getDashboard } from "@/lib/services/reports-service";
import { getUserContext } from "@/lib/services/settings-service";
import { getProductDecisions, type ProductDecisionSummary } from "@/lib/services/analyst/product-case-service";
import { ProductCard } from "@/components/product/product-card";
import { EmptyState } from "@/components/common/empty-state";
import { VerdictChip } from "@/components/system/verdict";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/system/panel";
import { IntelligenceCore } from "@/components/command/intelligence-core";
import { Freshness } from "@/components/system/status";
import { OpportunityRadar } from "@/components/command/opportunity-radar";
import { LoadingRows, MarketStateStream, TodaysPriorities } from "@/components/command/today";
import { ActiveSignals, AgentActivity, ConfidenceEvidence, DataFreshness, IntelligenceStream, OwnBusinessHealth, RiskModule, SeasonalWindows } from "@/components/command/modules";

export const dynamic = "force-dynamic";
export const metadata = { title: "Command Center" };

/**
 * ARBITRA COMMAND CENTER — the intelligence core. Every module is real data from the user's own
 * evidence; a module without data says what is missing and how to get it. The first viewport
 * (today's priorities and decision counts) renders from the stored case files; the Radar, Market
 * Pulse and recent-research sections stream in their own boundaries and never block it.
 */
export default async function CommandCenterPage() {
  const user = await requireUser();
  const now = new Date();
  const cc = await getCommandCenter(user.id, { now });
  const latest = cc.freshness.map((f) => f.at).filter((x): x is string => Boolean(x)).sort().pop() ?? null;

  return (
    <div className="space-y-4 md:space-y-5" data-testid="command-center">
      {/* ---- header ---- */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0 space-y-2">
          <p className="label-caps flex items-center gap-2.5 text-core"><span className="h-px w-5 bg-core/70" aria-hidden />Arbitra · Command Center</p>
          <h1 className="text-xl font-semibold tracking-tight sm:text-[24px]">Welcome back{user.displayName ? `, ${user.displayName}` : ""}</h1>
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

      <TodaysPriorities cc={cc} userId={user.id} now={now} />

      <Suspense fallback={<LoadingRows rows={1} label="Loading the action queue…" />}><ActionQueueSummary userId={user.id} /></Suspense>

      {/* The CORE is the first instrument on phones; radar and market sit beside it on desktop. */}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,0.83fr)_minmax(0,1.17fr)]">
        <IntelligenceCore cc={cc} now={now} />
        <div className="grid min-w-0 gap-4">
          <Panel label="Your products map" icon={Crosshair} title="Opportunity × evidence confidence" meta={<span className="flex flex-wrap items-center gap-3"><span>{cc.radar.filter((p) => p.opportunity !== null).length} of {cc.portfolio.products} plotted</span><Link href="/discover" className="hover:text-foreground">Find new products →</Link></span>} tone="core">
            <OpportunityRadar points={cc.radar} />
          </Panel>
          <Panel label="Market State" icon={Activity} title="Market Pulse over your products" meta={<Link href="/pulse" className="hover:text-foreground">Open →</Link>}>
            <Suspense fallback={<LoadingRows rows={4} label="Reading Market Pulse…" />}>
              <MarketStateStream userId={user.id} now={now} />
            </Suspense>
          </Panel>
        </div>
      </div>

      <Suspense fallback={<LoadingRows rows={1} label="Loading monitoring summary…" />}><MonitoringOverview userId={user.id} now={now.getTime()}/></Suspense>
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
        <Panel id="freshness" label="Data Freshness" icon={Database} title="Newest evidence per source" meta={<Link href="/data" className="hover:text-foreground">Data Inbox →</Link>}>
          <DataFreshness rows={cc.freshness} now={now} />
        </Panel>
        <Panel id="risk" label="Risk" icon={ShieldAlert} title="AVOID decisions only — not your whole portfolio" tone={cc.risk.flagged.length ? "bad" : undefined}>
          <RiskModule risk={cc.risk} researched={cc.radar.length} />
        </Panel>
      </div>

      {/* ---- recent research (streams in; below the first viewport) ---- */}
      <Suspense fallback={<LoadingRows rows={4} label="Loading recent research…" />}>
        <RecentResearch userId={user.id} now={now} decisions={cc.decisions} />
      </Suspense>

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

/** Recently analysed products, score changes and scans — below the fold, streamed. */
async function RecentResearch({ userId, now, decisions: known }: { userId: string; now: Date; decisions: Record<string, ProductDecisionSummary> }) {
  const [dash, ctx] = await Promise.all([getDashboard(userId), getUserContext(userId)]);
  const missing = dash.recent.map((a) => a.productId).filter((id) => !known[id]);
  const decisions = missing.length ? await getProductDecisions(userId, missing, now).catch(() => new Map<string, ProductDecisionSummary>()) : new Map<string, ProductDecisionSummary>();
  return (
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
              <ProductCard key={a.analysisId} item={a} currency={ctx.settings.currency} decision={known[a.productId] ?? decisions.get(a.productId)} />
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
  );
}
