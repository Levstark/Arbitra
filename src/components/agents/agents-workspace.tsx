"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Database, Play, Trash2, Workflow, X } from "lucide-react";
import { AGENT_LABELS, type AgentEvent, type MultiAgentRunResult, type SkippedAgent } from "@/lib/agents/types";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/system/panel";
import { ErrorState } from "@/components/system/states";
import { DecisionChip, VerdictChip } from "@/components/system/verdict";
import { relativeAge } from "@/components/system/status";
import { RunView } from "./run-view";
import { AgentPipeline, type PipelineAgent, type RunPhase } from "./pipeline";

export interface RunListItem {
  id: string;
  objective: string;
  verdictLabel: string | null;
  status: string;
  auditStatus: string | null;
  agentsInvoked: number;
  createdAt: string;
}

export interface AgentsWorkspaceProps {
  runs: RunListItem[];
  initialRun: { id: string; result: MultiAgentRunResult } | null;
  contextProduct: { productId: string; title: string } | null;
  examples: string[];
  /** Prefilled from the command palette (?objective=) — nothing runs until the user presses Start run. */
  initialObjective?: string;
}

interface Live {
  phase: RunPhase;
  agents: PipelineAgent[];
  skipped: SkippedAgent[];
  tools: Array<{ tool: string; ok: boolean; note: string | null }>;
  plannedTools: string[];
  candidates: number;
  core: { verdict: string | null; label: string | null } | null;
}

const EMPTY_LIVE: Live = { phase: "idle", agents: [], skipped: [], tools: [], plannedTools: [], candidates: 0, core: null };

/** /agents: give ARBITRA CORE an objective and watch the real execution — routing, evidence loading, each agent, the audit, the verdict. */
export function AgentsWorkspace({ runs, initialRun, contextProduct, examples, initialObjective = "" }: AgentsWorkspaceProps) {
  const router = useRouter();
  const [current, setCurrent] = useState(initialRun);
  const [objective, setObjective] = useState(initialObjective || (contextProduct ? `Should I sell the ${contextProduct.title}?` : ""));
  const [product, setProduct] = useState(contextProduct);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<Live>(EMPTY_LIVE);
  const liveRef = useRef<Live>(EMPTY_LIVE);
  const update = (fn: (l: Live) => Live) => {
    liveRef.current = fn(liveRef.current);
    setLive(liveRef.current);
  };

  function apply(e: AgentEvent): { runId: string | null; result: MultiAgentRunResult } | null {
    switch (e.type) {
      case "plan":
        update((l) => ({ ...l, phase: "evidence", plannedTools: e.tools, candidates: e.candidates.length, skipped: e.skipped }));
        return null;
      case "evidence":
        update((l) => ({ ...l, phase: "executing", tools: e.tools }));
        return null;
      case "wave":
        update((l) => ({ ...l, agents: [...l.agents, ...e.roles.filter((r) => !l.agents.some((a) => a.role === r)).map((role): PipelineAgent => ({ role, wave: e.wave, state: "queued" }))], skipped: [...l.skipped, ...e.skipped.filter((s) => !l.skipped.some((x) => x.role === s.role))] }));
        return null;
      case "agent_start":
        update((l) => ({ ...l, agents: l.agents.some((a) => a.role === e.role) ? l.agents.map((a) => (a.role === e.role ? { ...a, state: "running" } : a)) : [...l.agents, { role: e.role, wave: e.wave, state: "running" }] }));
        return null;
      case "agent_end":
        update((l) => ({ ...l, agents: l.agents.map((a) => (a.role === e.role ? { ...a, state: e.status === "failed" ? "failed" : "completed", verdict: e.verdict, stance: e.stance, durationMs: e.durationMs, error: e.error } : a)) }));
        return null;
      case "core":
        update((l) => ({ ...l, phase: "concluding", core: { verdict: e.verdict, label: e.label } }));
        return null;
      case "done":
        update((l) => ({ ...l, phase: "done" }));
        return { runId: e.runId, result: e.result };
      case "error":
        throw new Error(e.message);
    }
  }

  async function start(text: string) {
    const q = text.trim();
    if (!q || pending) return;
    setPending(true);
    setError(null);
    setCurrent(null);
    update(() => ({ ...EMPTY_LIVE, phase: "planning" }));
    try {
      const res = await fetch("/api/agents/runs/stream", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ objective: q, ...(product ? { productIds: [product.productId] } : {}) }) });
      if (!res.ok || !res.body) {
        const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(json.error?.message ?? `Request failed (${res.status})`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let done: { runId: string | null; result: MultiAgentRunResult } | null = null;
      for (;;) {
        const { value, done: end } = await reader.read();
        if (value) buf += decoder.decode(value, { stream: true });
        let nl = buf.indexOf("\n");
        while (nl >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) done = apply(JSON.parse(line) as AgentEvent) ?? done;
          nl = buf.indexOf("\n");
        }
        if (end) break;
      }
      if (!done) throw new Error("The run ended without a result.");
      setCurrent({ id: done.runId ?? "", result: done.result });
      if (done.runId) router.replace(`/agents?run=${done.runId}`, { scroll: false });
      router.refresh();
    } catch (err) {
      update((l) => ({ ...l, phase: "error" }));
      setError(err instanceof Error ? err.message : "The run failed.");
    } finally {
      setPending(false);
    }
  }

  async function remove(id: string) {
    const res = await fetch(`/api/agents/runs/${id}`, { method: "DELETE" });
    if (res.ok) {
      if (current?.id === id) {
        setCurrent(null);
        router.replace("/agents", { scroll: false });
      }
      router.refresh();
    }
  }

  const showLive = pending || (live.phase === "error" && live.agents.length > 0);
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_17rem]">
      <div className="min-w-0 space-y-4">
        <form
          className="surface-panel space-y-2 rounded-lg p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void start(objective);
          }}
          data-testid="agents-form"
        >
          <label htmlFor="objective" className="label-caps">
            Objective for ARBITRA CORE
          </label>
          <Textarea
            id="objective"
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            placeholder="e.g. Should I sell the pet water fountain? · What should I sell this month? · How is my store doing?"
            rows={2}
            maxLength={1000}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void start(objective);
              }
            }}
            data-testid="agents-objective"
          />
          <div className="flex flex-wrap items-center gap-2">
            {product ? (
              <Badge variant="info" className="gap-1" data-testid="agents-context">
                Product: {product.title}
                <button type="button" onClick={() => setProduct(null)} aria-label="Remove product context" className="rounded hover:bg-info/20">
                  <X className="size-3" />
                </button>
              </Badge>
            ) : null}
            <Button type="submit" disabled={pending || !objective.trim()} className="ml-auto" data-testid="agents-run">
              <Play className="size-4" /> {pending ? "Running…" : "Start run"}
            </Button>
          </div>
          {!current && !pending ? (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {examples.map((q) => (
                <button key={q} type="button" className="rounded-full border border-border bg-surface-2/50 px-2.5 py-1 text-xs text-muted-foreground hover:border-core/40 hover:text-foreground" onClick={() => void start(q)}>
                  {q}
                </button>
              ))}
            </div>
          ) : null}
          <p className="text-[11px] text-subtle">Agents only read your Arbitra evidence and recommend. They never buy, order, change listings, message anyone or touch passwords or payment details. Deterministic — no paid AI service.</p>
        </form>

        {showLive ? (
          <Panel label="Live execution" title={live.phase === "evidence" ? "Loading your evidence through the read-only tools" : live.phase === "executing" ? "Agents running" : live.phase === "concluding" ? "Resolving the verdict" : live.phase === "error" ? "Run stopped" : "Reading the objective"} meta={<span>{live.agents.filter((a) => a.state === "completed" || a.state === "failed").length}/{live.agents.length} finished</span>} tone="core" data-testid="agents-pending" role="status" aria-live="polite" bodyClassName="space-y-3 overflow-x-auto">
            <AgentPipeline phase={live.phase} agents={live.agents} coreVerdict={live.core?.verdict} coreLabel={live.core?.label} />
            {live.plannedTools.length ? (
              <div className="text-[11px]">
                <p className="label-caps mb-1 flex items-center gap-1">
                  <Database className="size-3" aria-hidden /> Evidence {live.tools.length ? "loaded" : "loading"}
                </p>
                <ul className="flex flex-wrap gap-1">
                  {(live.tools.length ? live.tools.map((t) => ({ tool: t.tool, note: t.note, ok: t.ok })) : live.plannedTools.map((t) => ({ tool: t, note: null, ok: true }))).map((t) => (
                    <li key={t.tool} className={t.ok ? "rounded border border-border bg-surface-2/60 px-1.5 py-0.5 font-mono text-muted-foreground" : "rounded border border-bad/40 px-1.5 py-0.5 font-mono text-bad"} title={t.note ?? undefined}>
                      {t.tool}
                      {t.note && /ms$/.test(t.note) ? <span className="ml-1 text-subtle">{t.note.split(" · ").pop()}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {live.skipped.length ? <p className="text-[11px] text-subtle">Not invoked: {live.skipped.map((s) => AGENT_LABELS[s.role]).join(", ")}</p> : null}
          </Panel>
        ) : null}
        {error ? <ErrorState title="The run didn't complete" detail={<span data-testid="agents-error">{error}</span>} /> : null}
        {current && !pending ? <RunView run={current.result} prefix={`r${current.id.slice(0, 6) || "x"}`} /> : null}
        {!current && !pending && !error ? (
          <div className="rounded-lg border border-dashed border-border-strong/60 p-6 text-center text-sm text-muted-foreground" data-testid="agents-empty">
            <Workflow className="mx-auto mb-2 size-6 text-core/80" aria-hidden />
            Give ARBITRA CORE an objective. It picks only the specialist agents it needs, has the Evidence Auditor check their claims, resolves disagreements by evidence quality and gives one grounded verdict — you watch it happen.
          </div>
        ) : null}
      </div>

      <aside className="space-y-2" aria-label="Previous runs">
        <h2 className="label-caps">Previous runs</h2>
        {runs.length ? (
          <ul className="space-y-1.5" data-testid="agents-runs">
            {runs.map((r) => (
              <li key={r.id} className={`group surface-panel flex items-start gap-1 rounded-md p-2 text-xs ${current?.id === r.id ? "border-core/50" : ""}`}>
                <Link href={`/agents?run=${r.id}`} className="min-w-0 flex-1">
                  <span className="line-clamp-2 font-medium">{r.objective}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-1 text-muted-foreground">
                    <DecisionChip verdict={r.verdictLabel ?? r.status} />
                    {r.auditStatus ? <VerdictChip verdict={r.auditStatus} /> : null}
                    <span suppressHydrationWarning>
                      {r.agentsInvoked} agents · {relativeAge(r.createdAt, new Date())}
                    </span>
                  </span>
                </Link>
                <button type="button" onClick={() => void remove(r.id)} className="rounded p-1 text-muted-foreground opacity-60 hover:text-bad group-hover:opacity-100" aria-label={`Delete run: ${r.objective}`}>
                  <Trash2 className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">No runs yet.</p>
        )}
      </aside>
    </div>
  );
}
