import Link from "next/link";
import { AlertTriangle, CalendarDays, Database, FileInput, MousePointerClick, ScanSearch, ShieldAlert, Sparkles, Store, Workflow, Zap } from "lucide-react";
import type { CommandCenter, CommandMarket, StreamEvent } from "@/lib/services/command/command-center-service";
import { PROVENANCE_LABELS, type ProvenanceClass } from "@/lib/analyst/types";
import { Freshness, StatusDot, relativeAge } from "@/components/system/status";
import { Chip, DecisionChip, VerdictChip } from "@/components/system/verdict";
import { cn } from "@/lib/utils";

const money = (n: number | null, cur: string) => (n === null ? "—" : `${cur === "GBP" ? "£" : cur === "EUR" ? "€" : cur === "USD" ? "$" : `${cur} `}${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

// ---------------------------------------------------------------------------
// Market state
// ---------------------------------------------------------------------------

export function MarketState({ market }: { market: CommandMarket }) {
  const max = Math.max(1, ...market.sections.map((s) => s.count));
  if (!market.total) return <p className="text-sm text-muted-foreground">Market Pulse needs analysed products — it reads only your own research, never the whole market.</p>;
  return (
    <ul className="space-y-2.5" data-testid="market-state">
      {market.sections.map((s) => (
        <li key={s.section}>
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <Link href={`/pulse#pulse-${s.section.toLowerCase()}`} className="font-medium hover:underline" title={s.description}>
              {s.title}
            </Link>
            <span className={cn("font-mono tabular", s.count ? (s.section === "THREAT" ? "text-bad" : s.section === "WATCH" ? "text-warn" : "text-foreground") : "text-subtle")}>{s.count}</span>
          </div>
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-3" aria-hidden>
            <div className={cn("h-full rounded-full transition-[width] duration-500", s.section === "THREAT" ? "bg-bad" : s.section === "WATCH" ? "bg-warn" : "bg-core")} style={{ width: `${(s.count / max) * 100}%` }} />
          </div>
          {s.top.length ? <p className="mt-1 truncate text-[11px] text-muted-foreground">{s.top.map((t) => t.title).join(" · ")}</p> : null}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Intelligence stream
// ---------------------------------------------------------------------------

const KIND_ICON: Record<StreamEvent["kind"], typeof Zap> = { signal: Zap, agents: Workflow, analyst: Sparkles, capture: MousePointerClick, import: FileInput, analysis: ScanSearch };
const KIND_LABEL: Record<StreamEvent["kind"], string> = { signal: "signal", agents: "agents", analyst: "analyst", capture: "capture", import: "import", analysis: "analysis" };
const TONE_TEXT: Record<StreamEvent["tone"], string> = { good: "text-good", warn: "text-warn", bad: "text-bad", info: "text-info", core: "text-core", idle: "text-subtle" };

export function IntelligenceStream({ events, now }: { events: StreamEvent[]; now: Date }) {
  if (!events.length) return <p className="text-sm text-muted-foreground">Nothing has happened yet. Analyses, captures, imports, signals and agent runs appear here as they happen.</p>;
  return (
    <ol className="relative space-y-0.5" data-testid="intelligence-stream">
      <span className="absolute top-2 bottom-2 left-[11px] w-px bg-border" aria-hidden />
      {events.map((e) => {
        const Icon = KIND_ICON[e.kind];
        const body = (
          <>
            <span className={cn("relative z-10 mt-0.5 flex size-[22px] shrink-0 items-center justify-center rounded-full border border-border bg-surface-1", TONE_TEXT[e.tone])}>
              <Icon className="size-3" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2">
                <span className="truncate text-[13px] font-medium">{e.title}</span>
                <span className="ml-auto shrink-0 font-mono text-[10px] text-subtle tabular">{relativeAge(e.at, now)}</span>
              </span>
              <span className="block truncate text-[11px] text-muted-foreground">
                <span className="label-caps mr-1.5 text-[9px]">{KIND_LABEL[e.kind]}</span>
                {e.detail}
              </span>
            </span>
          </>
        );
        return (
          <li key={e.id}>
            {e.href ? (
              <Link href={e.href} className="flex gap-2.5 rounded-md px-1 py-1.5 hover:bg-surface-2/60">
                {body}
              </Link>
            ) : (
              <div className="flex gap-2.5 px-1 py-1.5">{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

// ---------------------------------------------------------------------------
// Signals
// ---------------------------------------------------------------------------

const SEV_TEXT = { bad: "text-bad", warn: "text-warn", good: "text-good", info: "text-info" } as const;

export function ActiveSignals({ signals, now }: { signals: CommandCenter["signals"]; now: Date }) {
  const c = signals.counts7;
  return (
    <div className="space-y-3" data-testid="active-signals">
      <div className="grid grid-cols-4 gap-1.5 text-center">
        {(
          [
            ["critical", "bad", "Critical"],
            ["warning", "warn", "Warning"],
            ["positive", "good", "Positive"],
            ["info", "info", "Info"],
          ] as const
        ).map(([k, tone, label]) => (
          <div key={k} className="rounded-md border border-border/70 bg-surface-2/50 px-1 py-1.5">
            <p className={cn("text-lg font-semibold tabular", c[k] ? SEV_TEXT[tone] : "text-subtle")}>{c[k] ?? 0}</p>
            <p className="label-caps text-[9px]">{label}</p>
          </div>
        ))}
      </div>
      <p className="text-[11px] text-subtle">Last 7 days · {signals.total30} in 30 days. A signal is a change between two stored observations — never back-filled.</p>
      {signals.recent.length ? (
        <ul className="space-y-1.5">
          {signals.recent.slice(0, 5).map((s) => (
            <li key={s.key} className="flex items-start gap-2 text-xs">
              <StatusDot tone={s.severity === "critical" ? "bad" : s.severity === "warning" ? "warn" : s.severity === "positive" ? "good" : "info"} label={s.severity} className="mt-1" />
              <Link href={`/products/${s.productId}`} className="min-w-0 flex-1 hover:underline">
                <span className="block truncate font-medium">{s.title}</span>
                <span className="block truncate text-muted-foreground">
                  {s.productTitle}
                  {s.isDemo ? " · DEMO" : ""}
                </span>
              </Link>
              <span className="shrink-0 font-mono text-[10px] text-subtle">{relativeAge(s.detectedAt, now)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">No signals yet — they appear after a product has two observations (re-analyse, import or capture again).</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Agent activity
// ---------------------------------------------------------------------------

export function AgentActivity({ agents, now }: { agents: CommandCenter["agents"]; now: Date }) {
  if (!agents.runs.length)
    return (
      <div className="space-y-2 text-sm">
        <p className="text-muted-foreground">No multi-agent runs yet. Give ARBITRA CORE an objective and it selects only the specialists it needs.</p>
        <Link href="/agents" className="inline-flex items-center gap-1 text-xs font-medium text-core hover:underline">
          <Workflow className="size-3.5" aria-hidden /> Start a run
        </Link>
      </div>
    );
  return (
    <ul className="space-y-2" data-testid="agent-activity">
      {agents.runs.slice(0, 5).map((r) => (
        <li key={r.id}>
          <Link href={`/agents?run=${r.id}`} className="block rounded-md border border-border/60 bg-surface-2/40 px-2.5 py-2 hover:border-core/40">
            <span className="flex items-center gap-2">
              <DecisionChip verdict={r.verdictLabel ?? r.status} />
              {r.auditStatus ? <VerdictChip verdict={r.auditStatus} /> : null}
              <span className="ml-auto font-mono text-[10px] text-subtle">{relativeAge(r.createdAt, now)}</span>
            </span>
            <span className="mt-1 block truncate text-xs">{r.objective}</span>
            <span className="block text-[11px] text-muted-foreground">
              {r.agentsInvoked} agent{r.agentsInvoked === 1 ? "" : "s"} ran{r.agentsFailed ? ` · ${r.agentsFailed} failed` : ""}
            </span>
          </Link>
        </li>
      ))}
      <li className="text-[11px] text-subtle">{agents.last7} run{agents.last7 === 1 ? "" : "s"} in the last 7 days</li>
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Confidence + evidence status
// ---------------------------------------------------------------------------

const PROV_ORDER: ProvenanceClass[] = ["OWN_STORE_VERIFIED", "MARKETPLACE_API", "IMPORTED", "DIRECTLY_OBSERVED", "USER_SUPPLIED", "EXTERNAL_API", "THIRD_PARTY", "INFERRED", "DEMO", "UNAVAILABLE"];
const PROV_BG: Record<ProvenanceClass, string> = {
  OWN_STORE_VERIFIED: "bg-prov-own",
  MARKETPLACE_API: "bg-prov-api",
  IMPORTED: "bg-prov-imported",
  DIRECTLY_OBSERVED: "bg-prov-observed",
  USER_SUPPLIED: "bg-prov-user",
  INFERRED: "bg-inferred",
  EXTERNAL_API: "bg-prov-external",
  THIRD_PARTY: "bg-prov-third",
  DEMO: "bg-excellent/60",
  UNAVAILABLE: "bg-surface-3",
};

export function ConfidenceEvidence({ confidence, evidence, count }: { confidence: CommandCenter["confidence"]; evidence: CommandCenter["evidence"]; count: number }) {
  const lv = [
    ["VERY_HIGH", "Very high", "bg-good"],
    ["HIGH", "High", "bg-good/70"],
    ["MEDIUM", "Medium", "bg-ok"],
    ["LOW", "Low", "bg-warn"],
    ["INSUFFICIENT_DATA", "Insufficient", "bg-subtle"],
  ] as const;
  const maxB = Math.max(1, ...Object.values(confidence.buckets));
  return (
    <div className="space-y-4" data-testid="confidence-evidence">
      <div>
        <div className="mb-2 flex items-baseline justify-between">
          <p className="label-caps">Analyst confidence</p>
          <p className="text-xs text-muted-foreground">
            avg <b className="text-foreground tabular">{confidence.average ?? "—"}</b>/100 · {count} product{count === 1 ? "" : "s"}
          </p>
        </div>
        <ul className="space-y-1">
          {lv.map(([k, label, bg]) => (
            <li key={k} className="grid grid-cols-[5.5rem_1fr_1.5rem] items-center gap-2 text-[11px]">
              <span className="text-muted-foreground">{label}</span>
              <span className="h-1.5 overflow-hidden rounded-full bg-surface-3">
                <span className={cn("block h-full rounded-full", bg)} style={{ width: `${(confidence.buckets[k] / maxB) * 100}%` }} />
              </span>
              <span className="text-right font-mono tabular">{confidence.buckets[k]}</span>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <div className="mb-2 flex items-baseline justify-between">
          <p className="label-caps">Evidence provenance</p>
          <p className="text-xs text-muted-foreground">
            <b className="text-foreground tabular">{evidence.independentShare ?? "—"}%</b> independent · <b className="text-inferred tabular">{evidence.inferredShare ?? "—"}%</b> inferred
          </p>
        </div>
        {evidence.total ? (
          <>
            <div className="flex h-2 overflow-hidden rounded-full bg-surface-3" role="img" aria-label={PROV_ORDER.filter((p) => evidence.counts[p]).map((p) => `${PROVENANCE_LABELS[p]}: ${evidence.counts[p]}`).join(", ")}>
              {PROV_ORDER.map((p) => (evidence.counts[p] ? <span key={p} className={PROV_BG[p]} style={{ width: `${((evidence.counts[p] ?? 0) / evidence.total) * 100}%` }} /> : null))}
            </div>
            <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[10.5px]">
              {PROV_ORDER.filter((p) => evidence.counts[p]).map((p) => (
                <li key={p} className="flex items-center gap-1.5 truncate text-muted-foreground">
                  <span className={cn("size-2 shrink-0 rounded-[2px]", PROV_BG[p])} aria-hidden />
                  <span className="truncate">{PROVENANCE_LABELS[p]}</span>
                  <span className="ml-auto font-mono tabular">{evidence.counts[p]}</span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">No evidence stored yet.</p>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Data freshness
// ---------------------------------------------------------------------------

export function DataFreshness({ rows, now }: { rows: CommandCenter["freshness"]; now: Date }) {
  return (
    <ul className="divide-y divide-border/60" data-testid="data-freshness">
      {rows.map((r) => (
        <li key={r.key} className="flex items-center gap-2 py-1.5">
          <Database className="size-3.5 shrink-0 text-subtle" aria-hidden />
          <Link href={r.href} className="min-w-0 flex-1 hover:underline">
            <span className="block truncate text-xs font-medium">{r.label}</span>
            <span className="block truncate text-[10.5px] text-subtle">{r.note}</span>
          </Link>
          {r.at ? <Freshness at={r.at} now={now} /> : <span className="text-[11px] text-subtle">never</span>}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Risk
// ---------------------------------------------------------------------------

export function RiskModule({ risk, researched }: { risk: CommandCenter["risk"]; researched?: number }) {
  return (
    <div className="space-y-2" data-testid="risk-module">
      <p className="text-[11px] text-muted-foreground">
        <b className={cn("tabular", risk.flagged.length ? "text-bad" : "text-foreground")}>{risk.flagged.length}</b> AVOID{researched !== undefined ? <> of <b className="tabular text-foreground">{researched}</b> researched product{researched === 1 ? "" : "s"}</> : <> decision{risk.flagged.length === 1 ? "" : "s"}</>} · <b className={cn("tabular", risk.warnings7 ? "text-warn" : "text-foreground")}>{risk.warnings7}</b> warning signal{risk.warnings7 === 1 ? "" : "s"} this week
      </p>
      {risk.flagged.length > 6 && <p className="text-xs text-muted-foreground">Showing 6 of {risk.flagged.length} AVOID decisions.</p>}
      {risk.flagged.length ? (
        <ul className="space-y-1.5">
          {risk.flagged.slice(0, 6).map((f) => (
            <li key={f.productId} className="flex items-start gap-2 text-xs">
              <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-bad" aria-hidden />
              <Link href={`/products/${f.productId}`} className="min-w-0 flex-1 hover:underline">
                <span className="block truncate font-medium">{f.title}</span>
                <span className="block truncate text-muted-foreground">{f.reason}</span>
              </Link>
              <DecisionChip verdict={f.verdict} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">No reviewed product currently has an AVOID decision.</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Seasonal windows
// ---------------------------------------------------------------------------

export function SeasonalWindows({ windows }: { windows: CommandCenter["seasonal"] }) {
  if (!windows.length) return <p className="text-sm text-muted-foreground">No UK seasonal window opens in the next 60 days.</p>;
  return (
    <ul className="space-y-2" data-testid="seasonal-windows">
      {windows.map((w) => (
        <li key={w.eventId} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1">
          <Link href={`/seasonal`} className="min-w-0 hover:underline">
            <span className="flex items-center gap-1.5">
              <CalendarDays className="size-3.5 shrink-0 text-subtle" aria-hidden />
              <span className="truncate text-xs font-medium">{w.name}</span>
            </span>
          </Link>
          <span className="flex items-center gap-1.5">
            <Chip tone={w.phase === "selling" || w.phase === "peak" ? "good" : w.phase === "closing" ? "warn" : "info"}>{w.phase}</Chip>
            {w.lateEntryRisk !== "LOW" ? <Chip tone={w.lateEntryRisk === "HIGH" || w.lateEntryRisk === "TOO_LATE" ? "bad" : "warn"}>late-entry {w.lateEntryRisk.toLowerCase().replace(/_/g, " ")}</Chip> : null}
          </span>
          <span className="col-span-2 text-[11px] text-muted-foreground tabular">
            {w.daysUntilSellingStart > 0 ? `selling starts in ${w.daysUntilSellingStart}d (${w.sellingStart})` : `selling until ${w.sellingEnd} · ${w.daysRemaining}d left`} · {w.fit} of your products fit
          </span>
        </li>
      ))}
      <li className="text-[10.5px] text-subtle">UK calendar timing — never a demand forecast.</li>
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Own business
// ---------------------------------------------------------------------------

export function OwnBusinessHealth({ own, now }: { own: CommandCenter["own"]; now: Date }) {
  if (!own?.hasData)
    return (
      <div className="space-y-2 text-sm">
        <p className="text-muted-foreground">No Seller Hub data imported yet. OWN STORE VERIFIED results (revenue, units, conversion) come only from your own reports.</p>
        <Link href="/data" className="inline-flex items-center gap-1 text-xs font-medium text-core hover:underline">
          <Store className="size-3.5" aria-hidden /> Import Seller Hub reports
        </Link>
      </div>
    );
  return (
    <div className="space-y-3" data-testid="own-business-health">
      <div className="grid grid-cols-3 gap-2">
        <div>
          <p className="label-caps">Revenue</p>
          <p className="mt-1 text-lg font-semibold tabular">{money(own.revenue, own.currency)}</p>
        </div>
        <div>
          <p className="label-caps">Units</p>
          <p className="mt-1 text-lg font-semibold tabular">{own.units ?? "—"}</p>
        </div>
        <div>
          <p className="label-caps">Conversion</p>
          <p className={cn("mt-1 text-lg font-semibold tabular", own.conversionPct === null ? "text-subtle" : own.conversionPct < 1 ? "text-warn" : "text-foreground")}>{own.conversionPct === null ? "—" : `${own.conversionPct.toFixed(2)}%`}</p>
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">
        {own.period ? `${own.period.start.slice(0, 10)} → ${own.period.end.slice(0, 10)}` : "period not shown"} · {own.units30 ?? "—"} units in the last 30 days of your data · profit known for {own.profitCoveragePct === null ? "—" : `${Math.round(own.profitCoveragePct)}%`} of revenue
      </p>
      <div className="flex items-center gap-2 text-[11px]">
        <Chip tone="good">OWN STORE VERIFIED</Chip>
        {own.period ? <Freshness at={own.period.end} now={now} label="data to" /> : null}
        {own.stale ? (
          <Chip tone="warn">
            <AlertTriangle className="size-3" aria-hidden /> stale — import a fresh report
          </Chip>
        ) : null}
      </div>
    </div>
  );
}
