import { analystConfidence } from "@/lib/analyst/confidence";
import type { ProvenanceClass, Statement } from "@/lib/analyst/types";
import type { AgentContext, AgentDefinition, AgentOutput } from "./context";
import { checkRecommendation, PermissionDeniedError } from "./permissions";
import { inferredShareOf } from "./specialists";
import { AGENT_LABELS, type AgentClaim, type AgentEventSink, type AgentResult, type AgentStance, type AgentSubject, type AgentTask, type AuditReport } from "./types";

/**
 * Agent runner. Runs independent agents concurrently with a small limit (agents are CPU-light
 * and read only frozen in-memory data, so a few at a time is plenty), gives each a timeout and
 * isolates failures: an agent that throws, times out, returns malformed output, or claims it
 * performed an action is recorded as FAILED with the reason — never retried silently, never
 * shown as having run successfully. Nothing here stores or exposes hidden reasoning: only the
 * agent's structured output.
 */

export const RUNNER_DEFAULTS = { concurrency: 4, timeoutMs: 10_000 } as const;

export interface RunnerOptions {
  concurrency?: number;
  timeoutMs?: number;
  clock?: () => number;
  /** Receives agent_start / agent_end as they actually happen (for the live execution view). */
  onEvent?: AgentEventSink;
}

export interface AgentJob {
  def: AgentDefinition;
  task: AgentTask;
  ctx: AgentContext;
}

export interface AgentRun {
  result: AgentResult;
  audit: AuditReport | null;
  ctx: AgentContext;
}

export class AgentTimeoutError extends Error {
  constructor(readonly ms: number) {
    super(`timed out after ${ms} ms`);
    this.name = "AgentTimeoutError";
  }
}

/** Run jobs with bounded concurrency; results keep the jobs' order. */
export async function runJobs(jobs: AgentJob[], opts: RunnerOptions = {}): Promise<AgentRun[]> {
  const limit = Math.max(1, Math.min(opts.concurrency ?? RUNNER_DEFAULTS.concurrency, 8));
  const out: AgentRun[] = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      out[i] = await runAgent(jobs[i], opts);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
  return out;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AgentTimeoutError(ms)), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

export async function runAgent(job: AgentJob, opts: RunnerOptions = {}): Promise<AgentRun> {
  const clock = opts.clock ?? Date.now;
  const timeoutMs = opts.timeoutMs ?? RUNNER_DEFAULTS.timeoutMs;
  const { def, task, ctx } = job;
  const started = clock();
  const emit: AgentEventSink = (e) => {
    try {
      opts.onEvent?.(e);
    } catch {
      /* a broken listener never breaks a run */
    }
  };
  emit({ type: "agent_start", at: started, role: def.role, wave: task.wave });
  const meta = () => {
    const finished = clock();
    const usage = ctx.usage();
    return { startedAt: new Date(started).toISOString(), finishedAt: new Date(finished).toISOString(), durationMs: Math.max(0, finished - started), toolsUsed: usage.tools, capabilitiesUsed: usage.capabilities };
  };
  try {
    const raw = await withTimeout(Promise.resolve().then(() => def.run(ctx, task)), timeoutMs);
    const out = normaliseOutput(raw);
    // permission boundary: an agent may recommend, never claim it acted
    for (const text of [out.headline, out.nextAction?.text ?? "", ...out.findings.map((s) => s.text), ...out.risks.map((s) => s.text)]) {
      const chk = checkRecommendation(text);
      if (!chk.ok) throw new PermissionDeniedError(def.role, "claim an autonomous action", `“${chk.violation}” — agents only recommend; you decide and act`);
    }
    const claims: AgentClaim[] = out.claims.map((c, i) => ({ ...c, id: `${def.role}:${c.id ?? `c${i + 1}`}` }));
    const cited = [...new Set([...out.findings, ...out.risks, ...out.missing, ...(out.nextAction ? [out.nextAction] : [])].flatMap((s) => s.evidenceIds).concat(claims.flatMap((c) => c.evidenceIds), out.subjects.flatMap((s) => s.evidenceIds)))];
    const evidence = ctx.pool.cited(cited);
    const provenance: Partial<Record<ProvenanceClass, number>> = {};
    for (const e of evidence) provenance[e.provenance] = (provenance[e.provenance] ?? 0) + 1;
    const demo = out.subjects.length > 0 && evidence.length > 0 && evidence.every((e) => e.provenance === "DEMO" || e.provenance === "INFERRED" || e.provenance === "UNAVAILABLE") && evidence.some((e) => e.provenance === "DEMO");
    const computed = analystConfidence({ evidence, contradictions: out.contradictions.length, missingCritical: out.missing.slice(0, 5).map((m) => m.text), now: ctx.now, isDemo: demo });
    // an agent can't claim more confidence than its own evidence supports (the auditor scores issues, not evidence)
    const confidence = def.role === "EVIDENCE_AUDITOR" ? (out.confidence ?? computed) : out.confidence && out.confidence.score <= computed.score ? out.confidence : computed;
    if (def.role !== "EVIDENCE_AUDITOR") {
      out.subjects = out.subjects.map((sub) => {
        const ev = ctx.pool.cited(sub.evidenceIds);
        const ceiling = analystConfidence({ evidence: ev, contradictions: 0, missingCritical: [], now: ctx.now, isDemo: ev.some((e) => e.provenance === "DEMO") }).score;
        return { ...sub, confidence: Math.min(sub.confidence, ceiling), inferredShare: inferredShareOf(ev) };
      });
    }
    const result: AgentResult = {
      role: def.role,
      label: AGENT_LABELS[def.role],
      task: task.summary,
      status: "completed",
      verdict: out.verdict,
      stance: out.stance,
      headline: out.headline,
      subjects: out.subjects,
      findings: out.findings,
      claims,
      risks: out.risks,
      missing: out.missing,
      assumptions: out.assumptions,
      contradictions: out.contradictions,
      nextAction: out.nextAction,
      evidenceIds: cited,
      provenance,
      confidence,
      shortlist: out.shortlist ?? [],
      ...meta(),
      error: null,
    };
    emit({ type: "agent_end", at: clock(), role: def.role, wave: task.wave, status: "completed", verdict: result.verdict, stance: result.stance, durationMs: result.durationMs, error: null });
    return { result, audit: out.audit ?? null, ctx };
  } catch (err) {
    const failed = failedResult(def, task, errorText(err), meta());
    emit({ type: "agent_end", at: clock(), role: def.role, wave: task.wave, status: "failed", verdict: null, stance: "insufficient", durationMs: failed.durationMs, error: failed.error });
    return { result: failed, audit: null, ctx };
  }
}

export function errorText(err: unknown): string {
  if (err instanceof PermissionDeniedError) return `Permission denied — ${err.message}`;
  if (err instanceof AgentTimeoutError) return `Timed out after ${err.ms} ms`;
  if (err instanceof Error) return `${err.name}: ${err.message}`.slice(0, 240);
  return "Unknown failure";
}

export function failedResult(def: Pick<AgentDefinition, "role">, task: AgentTask, error: string, meta: Pick<AgentResult, "startedAt" | "finishedAt" | "durationMs" | "toolsUsed" | "capabilitiesUsed">): AgentResult {
  return {
    role: def.role,
    label: AGENT_LABELS[def.role],
    task: task.summary,
    status: "failed",
    verdict: null,
    stance: "insufficient",
    headline: `${AGENT_LABELS[def.role]} failed — ${error}`,
    subjects: [],
    findings: [],
    claims: [],
    risks: [],
    missing: [],
    assumptions: [],
    contradictions: [],
    nextAction: null,
    evidenceIds: [],
    provenance: {},
    confidence: { score: 0, level: "INSUFFICIENT_DATA", factors: [], summary: "Agent failed — no conclusion." },
    shortlist: [],
    ...meta,
    error,
  };
}

// ---------------------------------------------------------------------------
// Output validation (agents are code we wrote, but injected / future agents are checked too)
// ---------------------------------------------------------------------------

const STANCES = new Set<AgentStance>(["positive", "caution", "hold", "negative", "insufficient", "info"]);
const str = (v: unknown, max = 600): string => (typeof v === "string" ? v.slice(0, max) : "");
const strArr = (v: unknown, max = 60): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, max) : []);

function statement(v: unknown): Statement | null {
  if (!v || typeof v !== "object") return null;
  const s = v as Record<string, unknown>;
  const text = str(s.text);
  if (!text) return null;
  const tone = s.tone === "positive" || s.tone === "negative" || s.tone === "neutral" || s.tone === "warning" ? s.tone : undefined;
  return { text, evidenceIds: strArr(s.evidenceIds, 40), ...(tone ? { tone } : {}) };
}
const statements = (v: unknown, max = 40): Statement[] => (Array.isArray(v) ? v.map(statement).filter((x): x is Statement => Boolean(x)).slice(0, max) : []);

function subject(v: unknown): AgentSubject | null {
  if (!v || typeof v !== "object") return null;
  const s = v as Record<string, unknown>;
  const kind = s.kind === "product" || s.kind === "seller" || s.kind === "store" || s.kind === "portfolio" ? s.kind : null;
  if (!kind || !str(s.id)) return null;
  const confidence = typeof s.confidence === "number" && Number.isFinite(s.confidence) ? Math.max(0, Math.min(100, Math.round(s.confidence))) : 0;
  return {
    kind,
    id: str(s.id, 80),
    title: str(s.title, 200),
    verdict: typeof s.verdict === "string" ? s.verdict.slice(0, 60) : null,
    stance: STANCES.has(s.stance as AgentStance) ? (s.stance as AgentStance) : "info",
    confidence,
    note: str(s.note, 400),
    evidenceIds: strArr(s.evidenceIds, 40),
    ...(s.blocking === true ? { blocking: true } : {}),
    ...(typeof s.inferredShare === "number" && Number.isFinite(s.inferredShare) ? { inferredShare: Math.max(0, Math.min(1, s.inferredShare)) } : {}),
  };
}

export function normaliseOutput(raw: unknown): AgentOutput {
  if (!raw || typeof raw !== "object") throw new Error("Agent returned no structured output");
  const o = raw as Record<string, unknown>;
  const claims = Array.isArray(o.claims)
    ? o.claims
        .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === "object")
        .map((c) => ({
          ...(typeof c.id === "string" ? { id: c.id.slice(0, 60) } : {}),
          kind: (typeof c.kind === "string" ? c.kind : "other") as AgentClaim["kind"],
          text: str(c.text, 400),
          value: typeof c.value === "number" || typeof c.value === "string" ? c.value : null,
          evidenceIds: strArr(c.evidenceIds, 20),
          subjectId: typeof c.subjectId === "string" ? c.subjectId : null,
        }))
        .slice(0, 80)
    : [];
  return {
    verdict: typeof o.verdict === "string" ? o.verdict.slice(0, 80) : null,
    stance: STANCES.has(o.stance as AgentStance) ? (o.stance as AgentStance) : "info",
    headline: str(o.headline, 400) || "No headline",
    subjects: Array.isArray(o.subjects) ? o.subjects.map(subject).filter((x): x is AgentSubject => Boolean(x)).slice(0, 12) : [],
    findings: statements(o.findings),
    claims,
    risks: statements(o.risks),
    missing: statements(o.missing),
    assumptions: strArr(o.assumptions, 12).map((a) => a.slice(0, 400)),
    contradictions: Array.isArray(o.contradictions) ? (o.contradictions as AgentOutput["contradictions"]).slice(0, 10) : [],
    nextAction: statement(o.nextAction),
    ...(o.confidence && typeof o.confidence === "object" ? { confidence: o.confidence as AgentOutput["confidence"] } : {}),
    ...(Array.isArray(o.shortlist) ? { shortlist: strArr(o.shortlist, 10) } : {}),
    ...(o.audit && typeof o.audit === "object" ? { audit: o.audit as AuditReport } : {}),
  };
}
