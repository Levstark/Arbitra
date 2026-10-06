"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Play, Trash2, Workflow, X } from "lucide-react";
import type { MultiAgentRunResult } from "@/lib/agents/types";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { RunView } from "./run-view";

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
}

/** /agents: give ARBITRA CORE an objective, see which agents it chose, what each found, the audit and the verdict. */
export function AgentsWorkspace({ runs, initialRun, contextProduct, examples }: AgentsWorkspaceProps) {
  const router = useRouter();
  const [current, setCurrent] = useState(initialRun);
  const [objective, setObjective] = useState(contextProduct ? `Should I sell the ${contextProduct.title}?` : "");
  const [product, setProduct] = useState(contextProduct);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start(text: string) {
    const q = text.trim();
    if (!q || pending) return;
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/agents/runs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ objective: q, ...(product ? { productIds: [product.productId] } : {}) }) });
      const json = (await res.json().catch(() => ({}))) as { error?: { message?: string }; runId?: string | null; result?: MultiAgentRunResult };
      if (!res.ok || !json.result) throw new Error(json.error?.message ?? `Request failed (${res.status})`);
      setCurrent({ id: json.runId ?? "", result: json.result });
      if (json.runId) router.replace(`/agents?run=${json.runId}`, { scroll: false });
      router.refresh();
    } catch (err) {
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

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_16rem]">
      <div className="min-w-0 space-y-4">
        <form
          className="space-y-2 rounded-xl border bg-card p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void start(objective);
          }}
          data-testid="agents-form"
        >
          <label htmlFor="objective" className="text-sm font-medium">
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
            <Button type="submit" size="sm" disabled={pending || !objective.trim()} className="ml-auto" data-testid="agents-run">
              {pending ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" /> : <Play className="size-4" />} {pending ? "Running…" : "Start run"}
            </Button>
          </div>
          {!current && !pending ? (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {examples.map((q) => (
                <button key={q} type="button" className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => void start(q)}>
                  {q}
                </button>
              ))}
            </div>
          ) : null}
          <p className="text-[11px] text-muted-foreground">Agents only read your Arbitra evidence and recommend. They never buy, order, change listings, message anyone or touch passwords or payment details. Deterministic — no paid AI service.</p>
        </form>

        {pending ? (
          <div className="flex items-center gap-2 rounded-xl border p-4 text-sm text-muted-foreground" role="status" aria-live="polite" data-testid="agents-pending">
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" /> ARBITRA CORE is selecting agents and running them on your evidence…
          </div>
        ) : null}
        {error ? (
          <p className="rounded-md border border-bad/40 bg-bad/5 p-3 text-sm text-bad" role="alert" data-testid="agents-error">
            {error}
          </p>
        ) : null}
        {current && !pending ? <RunView run={current.result} prefix={`r${current.id.slice(0, 6) || "x"}`} /> : null}
        {!current && !pending ? (
          <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground" data-testid="agents-empty">
            <Workflow className="mx-auto mb-2 size-6" aria-hidden />
            Give ARBITRA CORE an objective. It picks only the specialist agents it needs, has the Evidence Auditor check their claims, resolves disagreements by evidence quality and gives one grounded verdict.
          </div>
        ) : null}
      </div>

      <aside className="space-y-2" aria-label="Previous runs">
        <h2 className="text-sm font-semibold">Previous runs</h2>
        {runs.length ? (
          <ul className="space-y-1" data-testid="agents-runs">
            {runs.map((r) => (
              <li key={r.id} className={`group flex items-start gap-1 rounded-md border p-2 text-xs ${current?.id === r.id ? "border-primary/50 bg-primary/5" : ""}`}>
                <Link href={`/agents?run=${r.id}`} className="min-w-0 flex-1">
                  <span className="line-clamp-2 font-medium">{r.objective}</span>
                  <span className="mt-0.5 block text-muted-foreground">
                    {r.verdictLabel ?? r.status} · {r.agentsInvoked} agents{r.auditStatus ? ` · audit ${r.auditStatus}` : ""} · {r.createdAt.slice(0, 10)}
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
