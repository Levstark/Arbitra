"use client";

import { ArrowRight, CheckCircle2, CircleDashed, Cpu, Loader2, ShieldCheck, XCircle } from "lucide-react";
import { AGENT_LABELS, type AgentRole, type AgentStance } from "@/lib/agents/types";
import { StatusDot } from "@/components/system/status";
import { DecisionChip, VerdictChip, decisionWord } from "@/components/system/verdict";
import { cn } from "@/lib/utils";

/**
 * The ARBITRA CORE execution graph: CORE → wave 1 → wave 2 → EVIDENCE AUDITOR → FINAL VERDICT.
 * Every node reflects a REAL event (planned, started, finished, failed). An agent is only shown
 * as running between its genuine start and end events, and agents that were not invoked never
 * appear in the graph — they are listed separately with the reason.
 */

export type NodeState = "queued" | "running" | "completed" | "failed";
export type RunPhase = "idle" | "planning" | "evidence" | "executing" | "concluding" | "done" | "error";

export interface PipelineAgent {
  role: AgentRole;
  wave: 1 | 2 | 3;
  state: NodeState;
  verdict?: string | null;
  stance?: AgentStance;
  durationMs?: number;
  error?: string | null;
}

const STANCE_TONE: Record<AgentStance, "good" | "warn" | "bad" | "muted" | "info"> = { positive: "good", caution: "warn", hold: "warn", negative: "bad", insufficient: "muted", info: "info" };
const WAVE_LABEL: Record<number, string> = { 1: "Wave 1 · lead / independent", 2: "Wave 2 · vetting", 3: "Evidence Auditor" };

function Node({ a }: { a: PipelineAgent }) {
  const Icon = a.state === "completed" ? CheckCircle2 : a.state === "failed" ? XCircle : a.state === "running" ? Loader2 : CircleDashed;
  return (
    <li
      className={cn(
        "relative flex min-w-0 items-center gap-2 rounded-md border px-2.5 py-2 transition-colors duration-200",
        a.state === "running" && "border-core/60 bg-core/[0.07]",
        a.state === "completed" && "border-border-strong/60 bg-surface-2/60",
        a.state === "failed" && "border-bad/50 bg-bad/[0.07]",
        a.state === "queued" && "border-dashed border-border bg-transparent",
      )}
      data-testid="pipeline-node"
      data-role={a.role}
      data-state={a.state}
    >
      <Icon className={cn("size-3.5 shrink-0", a.state === "completed" && "text-good", a.state === "failed" && "text-bad", a.state === "running" && "animate-spin text-core motion-reduce:animate-none", a.state === "queued" && "text-subtle")} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block font-mono text-[10.5px] leading-tight font-semibold tracking-[0.06em] break-words" title={AGENT_LABELS[a.role]}>{AGENT_LABELS[a.role]}</span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-muted-foreground">
          <span className="truncate">{a.state === "queued" ? "selected · waiting" : a.state === "running" ? "running" : a.state === "failed" ? (a.error ?? "failed") : typeof a.durationMs === "number" ? `${a.durationMs} ms` : "done"}</span>
          {a.state === "completed" && a.verdict ? <VerdictChip verdict={decisionWord(a.verdict)} tone={a.stance ? STANCE_TONE[a.stance] : undefined} className="max-w-full truncate" /> : null}
        </span>
      </span>
      <span className="sr-only">{a.state}</span>
    </li>
  );
}

function Connector({ active }: { active: boolean }) {
  return (
    <div className="flex items-center justify-center py-1 lg:px-1 lg:py-0" aria-hidden>
      <ArrowRight className={cn("size-4 rotate-90 lg:rotate-0", active ? "text-core" : "text-border-strong")} />
    </div>
  );
}

export function AgentPipeline({ phase, agents, coreVerdict, coreLabel, className }: { phase: RunPhase; agents: PipelineAgent[]; coreVerdict?: string | null; coreLabel?: string | null; className?: string }) {
  const waves = ([1, 2, 3] as const).map((w) => ({ w, list: agents.filter((a) => a.wave === w) })).filter((x) => x.list.length);
  const corePhaseText: Record<RunPhase, string> = {
    idle: "ready",
    planning: "reading the objective",
    evidence: "loading your evidence (read-only)",
    executing: "agents running",
    concluding: "resolving the verdict",
    done: "verdict given",
    error: "stopped",
  };
  const coreBusy = phase === "planning" || phase === "evidence" || phase === "concluding";
  return (
    <div className={cn("flex flex-col items-stretch lg:flex-row lg:items-stretch", className)} data-testid="agent-pipeline-graph" data-phase={phase}>
      {/* CORE */}
      <div className={cn("flex shrink-0 flex-col justify-center rounded-lg border px-3 py-2.5 lg:w-36", coreBusy ? "border-core/60 bg-core/[0.07]" : "border-border-strong/60 bg-surface-2/60")}>
        <span className="flex items-center gap-2">
          <Cpu className="size-4 text-core" aria-hidden />
          <span className="font-mono text-[11px] font-semibold tracking-[0.1em]">ARBITRA CORE</span>
          <StatusDot tone={phase === "error" ? "bad" : phase === "done" ? "good" : coreBusy || phase === "executing" ? "live" : "idle"} label={corePhaseText[phase]} pulse={coreBusy || phase === "executing"} />
        </span>
        <span className="mt-1 text-[11px] text-muted-foreground">{corePhaseText[phase]}</span>
      </div>
      {waves.map(({ w, list }) => (
        <div key={w} className="flex min-w-0 flex-col lg:flex-1 lg:flex-row">
          <Connector active={list.some((a) => a.state !== "queued")} />
          <div className="min-w-0 flex-1 rounded-lg border border-border/70 bg-surface-1/60 p-2">
            <p className="label-caps mb-1.5 flex items-center gap-1 text-[9.5px]">
              {w === 3 ? <ShieldCheck className="size-3" aria-hidden /> : null}
              {WAVE_LABEL[w]}
            </p>
            <ul className="space-y-1.5">
              {list.map((a) => (
                <Node key={a.role} a={a} />
              ))}
            </ul>
          </div>
        </div>
      ))}
      <Connector active={phase === "done"} />
      <div className={cn("flex shrink-0 flex-col justify-center rounded-lg border px-3 py-2.5 lg:w-36", phase === "done" ? "border-core/50 bg-surface-2/70" : "border-dashed border-border")} data-testid="pipeline-verdict">
        <span className="label-caps text-[9.5px]">Final verdict</span>
        <span className="mt-1">{phase === "done" ? coreLabel || coreVerdict ? <DecisionChip verdict={coreVerdict ?? coreLabel} size="md" /> : <span className="text-xs text-muted-foreground">conclusion (no buying verdict)</span> : <span className="text-xs text-subtle">pending</span>}</span>
      </div>
    </div>
  );
}

/** Real per-agent timings (from startedAt / finishedAt) — overlapping bars mean the agents genuinely ran in parallel. */
export function ExecutionTimeline({ rows }: { rows: Array<{ role: AgentRole; startedAt: string; finishedAt: string; status: string }> }) {
  const t = rows.map((r) => ({ ...r, s: Date.parse(r.startedAt), e: Date.parse(r.finishedAt) })).filter((r) => Number.isFinite(r.s) && Number.isFinite(r.e));
  if (!t.length) return null;
  const t0 = Math.min(...t.map((r) => r.s));
  const total = Math.max(1, Math.max(...t.map((r) => r.e)) - t0);
  return (
    <figure className="space-y-1.5" data-testid="execution-timeline">
      <figcaption className="flex items-baseline justify-between">
        <span className="label-caps">Execution timeline</span>
        <span className="font-mono text-[10.5px] text-subtle tabular">0 – {total} ms</span>
      </figcaption>
      <ul className="space-y-1">
        {t.map((r) => (
          <li key={r.role} className="grid grid-cols-[8.5rem_1fr_3rem] items-center gap-2 text-[10.5px]">
            <span className="truncate font-mono text-muted-foreground">{AGENT_LABELS[r.role]}</span>
            <span className="relative h-2 rounded-full bg-surface-3">
              <span className={cn("absolute inset-y-0 rounded-full", r.status === "failed" ? "bg-bad" : "bg-core/80")} style={{ left: `${((r.s - t0) / total) * 100}%`, width: `${Math.max(2, ((r.e - r.s) / total) * 100)}%` }} />
            </span>
            <span className="text-right font-mono text-subtle tabular">{r.e - r.s} ms</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
