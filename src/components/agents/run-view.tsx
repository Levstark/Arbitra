import { AlertTriangle, ArrowDown, Ban, CheckCircle2, CircleSlash2, Clock, Scale, ShieldCheck, Wrench, XCircle } from "lucide-react";
import Link from "next/link";
import { VERDICT_TONE, type AnalystVerdict } from "@/lib/analyst/types";
import { AGENT_DESCRIPTIONS, AGENT_LABELS, STANCE_LABELS, type AgentResult, type AgentStance, type AuditReport, type MultiAgentRunResult } from "@/lib/agents/types";
import { Badge } from "@/components/ui/badge";
import { EvidenceCard, Section, StatementList } from "@/components/analyst/answer-view";
import { cn } from "@/lib/utils";

/**
 * Renders one multi-agent run: ARBITRA CORE's final verdict and the rules that decided it, the
 * agents that ACTUALLY ran (by wave, with status, timing, tools and findings), the agents that
 * were not invoked and why, disagreements, the Evidence Auditor's report and the evidence cards.
 * Nothing is animated as "running": only completed or failed agents are shown as having run.
 */

const STANCE_TONE: Record<AgentStance, "good" | "warn" | "bad" | "muted" | "info"> = { positive: "good", caution: "warn", hold: "warn", negative: "bad", insufficient: "muted", info: "info" };
const LEVEL_TONE = { VERY_HIGH: "good", HIGH: "good", MEDIUM: "ok", LOW: "warn", INSUFFICIENT_DATA: "muted" } as const;
const WAVE_TITLE: Record<number, string> = { 1: "Wave 1 — lead / independent agents", 2: "Wave 2 — vetting the shortlist", 3: "Wave 3 — Evidence Auditor" };

function AgentCard({ r, wave, index, prefix }: { r: AgentResult; wave: number; index: Map<string, number>; prefix: string }) {
  const failed = r.status === "failed";
  return (
    <details className={cn("group rounded-lg border bg-card", failed && "border-bad/50 bg-bad/5")} data-testid="agent-card" data-role={r.role} data-status={r.status} data-wave={wave}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 p-3 [&::-webkit-details-marker]:hidden">
        {failed ? <XCircle className="size-4 text-bad" aria-hidden /> : <CheckCircle2 className="size-4 text-good" aria-hidden />}
        <span className="text-xs font-semibold tracking-widest">{r.label}</span>
        <Badge variant={failed ? "bad" : "muted"} className="text-[10px] uppercase">{failed ? "failed" : "ran"}</Badge>
        {r.verdict ? <Badge variant={STANCE_TONE[r.stance]} data-testid="agent-verdict">{r.verdict}</Badge> : null}
        {!failed ? <span className="text-xs text-muted-foreground">{STANCE_LABELS[r.stance]} · confidence {r.confidence.score}/100</span> : null}
        <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums">
          <Clock className="size-3" aria-hidden /> {r.durationMs} ms
        </span>
      </summary>
      <div className="space-y-3 border-t p-3 text-sm">
        <p className="text-muted-foreground">
          <span className="font-medium text-foreground">Task:</span> {r.task}
        </p>
        <p className="font-medium">{r.headline}</p>
        {failed ? (
          <p className="text-bad" data-testid="agent-error">
            {r.error}
          </p>
        ) : null}
        {r.subjects.length ? (
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {r.subjects.map((s) => (
              <li key={`${s.kind}-${s.id}`} className="rounded-md border p-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">{s.title}</span>
                  {s.verdict ? <Badge variant={STANCE_TONE[s.stance]}>{s.verdict}</Badge> : null}
                  {s.blocking ? <Badge variant="bad">hard stop</Badge> : null}
                </div>
                <p className="mt-1 text-muted-foreground">{s.note}</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  confidence {s.confidence}/100{typeof s.inferredShare === "number" ? ` · ${Math.round(s.inferredShare * 100)}% inferred evidence` : ""}
                </p>
              </li>
            ))}
          </ul>
        ) : null}
        {r.findings.length ? (
          <div>
            <h5 className="mb-1 text-[11px] font-semibold tracking-widest text-muted-foreground uppercase">Findings</h5>
            <StatementList items={r.findings} index={index} prefix={prefix} />
          </div>
        ) : null}
        {r.risks.length ? (
          <div>
            <h5 className="mb-1 text-[11px] font-semibold tracking-widest text-muted-foreground uppercase">Risks</h5>
            <StatementList items={r.risks} index={index} prefix={prefix} icon={<AlertTriangle className="size-3.5" />} />
          </div>
        ) : null}
        {r.missing.length ? (
          <div>
            <h5 className="mb-1 text-[11px] font-semibold tracking-widest text-muted-foreground uppercase">Missing evidence</h5>
            <StatementList items={r.missing} index={index} prefix={prefix} icon={<CircleSlash2 className="size-3.5" />} />
          </div>
        ) : null}
        {r.contradictions.length ? (
          <div>
            <h5 className="mb-1 text-[11px] font-semibold tracking-widest text-muted-foreground uppercase">Contradictions</h5>
            <ul className="space-y-1 text-xs">
              {r.contradictions.map((c) => (
                <li key={c.key} className="rounded border border-warn/40 p-2">
                  {c.a.text} <span className="font-semibold">vs</span> {c.b.text} — <span className="text-muted-foreground">{c.resolution}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {r.claims.length ? (
          <div>
            <h5 className="mb-1 text-[11px] font-semibold tracking-widest text-muted-foreground uppercase">Claims checked by the auditor</h5>
            <ul className="space-y-0.5 text-xs text-muted-foreground">
              {r.claims.map((c) => (
                <li key={c.id}>
                  <Badge variant="outline" className="mr-1 text-[10px]">{c.kind.replace(/_/g, " ")}</Badge>
                  {c.text}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {r.assumptions.length ? (
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
            {r.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        ) : null}
        {r.nextAction ? (
          <p className="text-xs">
            <span className="font-semibold">Suggested next action:</span> {r.nextAction.text}
          </p>
        ) : null}
        <p className="text-[11px] text-muted-foreground" data-testid="agent-access">
          Read-only tools used: {r.toolsUsed.join(", ") || "none"} · capabilities: {r.capabilitiesUsed.join(", ") || "none"}
        </p>
      </div>
    </details>
  );
}

function AuditPanel({ audit, index, prefix }: { audit: AuditReport | null; index: Map<string, number>; prefix: string }) {
  if (!audit) return null;
  const tone = audit.status === "BLOCK" ? "bad" : audit.status === "CAUTION" ? "warn" : "good";
  return (
    <Section title="EVIDENCE AUDITOR" tone={tone}>
      <div className="flex flex-wrap items-center gap-2" data-testid="audit-panel" data-status={audit.status}>
        <ShieldCheck className="size-4" aria-hidden />
        <Badge variant={tone}>{audit.status}</Badge>
        <span className="text-xs text-muted-foreground">
          {audit.checkedClaims} claim{audit.checkedClaims === 1 ? "" : "s"} from {audit.checkedAgents} agent{audit.checkedAgents === 1 ? "" : "s"} checked{audit.confidencePenalty ? ` · confidence −${audit.confidencePenalty}` : ""}
        </span>
      </div>
      {audit.issues.length ? (
        <ul className="space-y-1.5 text-sm" data-testid="audit-issues">
          {audit.issues.map((i, n) => (
            <li key={`${i.code}-${n}`} className="flex gap-2" data-code={i.code} data-severity={i.severity}>
              {i.severity === "block" ? <Ban className="mt-0.5 size-3.5 shrink-0 text-bad" aria-hidden /> : <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />}
              <span>
                <Badge variant={i.severity === "block" ? "bad" : "warn"} className="mr-1 text-[10px] uppercase">{i.severity}</Badge>
                <span className="font-mono text-[11px]">{i.code}</span> — {i.text}
                {i.evidenceIds.map((id) => (index.get(id) ? <a key={id} href={`#ev-${prefix}-${index.get(id)}`} className="ml-1 rounded bg-muted px-1 font-mono text-[10px] text-muted-foreground">{index.get(id)}</a> : null))}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">Every claim is backed by existing evidence of the right kind.</p>
      )}
    </Section>
  );
}

export function RunView({ run, prefix = "r" }: { run: MultiAgentRunResult; prefix?: string }) {
  const index = new Map(run.evidence.map((e, i) => [e.id, i + 1]));
  const c = run.core;
  const waves = [1, 2, 3].map((w) => ({ w, agents: run.selected.filter((s) => s.wave === w).map((s) => ({ s, r: run.results.find((x) => x.role === s.role) })).filter((x): x is { s: typeof x.s; r: AgentResult } => Boolean(x.r)) })).filter((x) => x.agents.length);
  const tone = c.verdict ? VERDICT_TONE[c.verdict as AnalystVerdict] : "muted";
  return (
    <article className="space-y-4" data-testid="agent-run" data-status={run.status}>
      {/* ---- final verdict ---- */}
      <section className={cn("space-y-3 rounded-xl border p-4", tone === "good" && "border-good/40 bg-good/5", tone === "bad" && "border-bad/40 bg-bad/5", tone === "info" && "border-info/40 bg-info/5")} data-testid="core-verdict" data-verdict={c.verdict ?? "none"}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold tracking-widest text-muted-foreground">ARBITRA CORE</span>
          {c.label ? <Badge variant={tone === "muted" ? "muted" : tone === "info" ? "info" : tone} className="text-sm">{c.label}</Badge> : null}
          {c.baseline && c.verdict && c.baseline !== c.verdict ? <span className="text-xs text-muted-foreground">baseline {c.baseline.replace(/_/g, " ")} → capped</span> : null}
          <Badge variant={LEVEL_TONE[c.confidence.level]} className="ml-auto">confidence {c.confidence.score}/100</Badge>
          {run.status !== "completed" ? <Badge variant={run.status === "failed" ? "bad" : "warn"}>{run.status}</Badge> : null}
        </div>
        <p className="text-base font-semibold leading-snug" data-testid="core-headline">
          {c.headline}
        </p>
        {run.provider.narrative ? <p className="text-sm text-muted-foreground italic">{run.provider.narrative}</p> : null}
        <StatementList items={c.reasons} index={index} prefix={prefix} testId="core-reasons" />
        {c.policy.length > 1 ? (
          <details className="text-xs" data-testid="core-policy">
            <summary className="cursor-pointer font-medium">How ARBITRA CORE decided ({c.policy.length} rules)</summary>
            <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-muted-foreground">
              {c.policy.map((p, i) => (
                <li key={`${p.rule}-${i}`} className={cn(p.effect === "cap" || p.effect === "block" ? "text-foreground" : undefined)}>
                  <span className="font-medium">{p.rule}</span> ({p.effect}{p.cap ? ` → ${p.cap.replace(/_/g, " ")}` : ""}): {p.detail}
                </li>
              ))}
            </ol>
            <p className="mt-1 text-muted-foreground">Disagreements are resolved by evidence weight (confidence × share of observed evidence) — scores are never averaged, and the verdict never exceeds the evidence-based baseline.</p>
          </details>
        ) : null}
        {c.nextActions.length ? (
          <div>
            <h4 className="mb-1 text-[11px] font-semibold tracking-widest text-muted-foreground uppercase">Next best action (you decide — agents never act)</h4>
            <StatementList items={c.nextActions} index={index} prefix={prefix} testId="core-next" icon={<Wrench className="size-3.5" />} />
          </div>
        ) : null}
        {c.unavailable.length ? (
          <Section title="UNAVAILABLE" tone="muted">
            <StatementList items={c.unavailable} index={index} prefix={prefix} testId="core-unavailable" icon={<CircleSlash2 className="size-3.5" />} />
          </Section>
        ) : null}
        <p className="text-[11px] text-muted-foreground">{c.confidence.summary}</p>
      </section>

      {c.ranking.length > 1 ? (
        <Section title="RANKING AFTER REVIEW">
          <ol className="space-y-1 text-sm" data-testid="core-ranking">
            {c.ranking.map((r, i) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2">
                <span className="w-5 font-mono text-xs text-muted-foreground">{i + 1}.</span>
                <Link href={`/products/${r.id}`} className="font-medium underline-offset-2 hover:underline">
                  {r.title}
                </Link>
                <Badge variant={VERDICT_TONE[r.verdict] === "muted" ? "muted" : VERDICT_TONE[r.verdict]}>{r.verdict.replace(/_/g, " ")}</Badge>
                {r.baseline !== r.verdict ? <span className="text-xs text-muted-foreground">(baseline {r.baseline.replace(/_/g, " ")})</span> : null}
                <span className="text-xs text-muted-foreground">confidence {r.confidence}/100</span>
              </li>
            ))}
          </ol>
        </Section>
      ) : null}

      {/* ---- execution ---- */}
      <section className="space-y-3" data-testid="agent-pipeline">
        <h3 className="text-sm font-semibold">Agents that ran ({run.results.length})</h3>
        {!run.results.length ? <p className="text-sm text-muted-foreground">No agent ran for this objective.</p> : null}
        {waves.map(({ w, agents }, i) => (
          <div key={w} className="space-y-2">
            {i > 0 ? <ArrowDown className="mx-auto size-4 text-muted-foreground" aria-hidden /> : null}
            <h4 className="text-[11px] font-semibold tracking-widest text-muted-foreground uppercase">{WAVE_TITLE[w]}</h4>
            <div className="space-y-2">
              {agents.map(({ s, r }) => (
                <div key={s.role}>
                  <p className="mb-1 text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">Why selected:</span> {s.reason}
                  </p>
                  <AgentCard r={r} wave={w} index={index} prefix={prefix} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </section>

      {run.skipped.length ? (
        <Section title={`NOT INVOKED (${run.skipped.length})`} tone="muted">
          <ul className="grid gap-1 text-xs sm:grid-cols-2" data-testid="skipped-agents">
            {run.skipped.map((s) => (
              <li key={s.role} data-role={s.role} title={AGENT_DESCRIPTIONS[s.role]}>
                <span className="font-semibold tracking-wide">{AGENT_LABELS[s.role]}</span> — <span className="text-muted-foreground">{s.reason}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {c.disagreements.length ? (
        <Section title="DISAGREEMENTS" tone="warn">
          <ul className="space-y-2 text-sm" data-testid="disagreements">
            {c.disagreements.map((d) => (
              <li key={d.subjectId} className="space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Scale className="size-3.5" aria-hidden />
                  <span className="font-medium">{d.subjectTitle}</span>
                  <Badge variant="outline">{d.outcome.replace(/_/g, " ")}</Badge>
                </div>
                <div className="flex flex-wrap gap-1">
                  {d.positions.map((p) => (
                    <Badge key={p.role} variant={STANCE_TONE[p.stance]} className="text-[10px]">
                      {AGENT_LABELS[p.role]}: {p.verdict} · weight {p.weight.toFixed(2)}
                    </Badge>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">{d.resolution}</p>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <AuditPanel audit={run.audit} index={index} prefix={prefix} />

      {run.evidence.length ? (
        <details className="rounded-lg border p-3" data-testid="run-evidence">
          <summary className="cursor-pointer text-sm font-semibold">Evidence ({run.evidence.length}) — with provenance</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {run.evidence.map((e, i) => (
              <EvidenceCard key={e.id} e={e} n={i + 1} prefix={prefix} />
            ))}
          </div>
        </details>
      ) : null}

      {run.notes.length ? (
        <ul className="space-y-0.5 text-xs text-muted-foreground">
          {run.notes.map((n) => (
            <li key={n}>• {n}</li>
          ))}
        </ul>
      ) : null}
      <p className="text-[11px] text-muted-foreground">
        {run.results.length} agent{run.results.length === 1 ? "" : "s"} ran in {run.durationMs} ms · {run.provider.id === "deterministic" ? "deterministic (no language model)" : run.provider.id} · structured summaries only — no hidden reasoning is stored.
      </p>
    </article>
  );
}
