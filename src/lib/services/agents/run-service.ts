import "server-only";
import { realNarrative } from "@/lib/data-policy";
import { and, desc, eq, gte } from "drizzle-orm";
import { getDb, schema, type Db } from "@/lib/db/client";
import { isUuid } from "@/lib/validation/ids";
import type { ConversationTurn } from "@/lib/analyst/planner";
import type { AgentResult, MultiAgentRunResult } from "@/lib/agents/types";

/**
 * Multi-agent run persistence, per user. A run stores ARBITRA CORE's structured result
 * (selected / skipped agents, audit, disagreements, final verdict, evidence references with
 * provenance) and one row per agent that was ACTUALLY invoked — skipped agents are never
 * stored as results. No hidden reasoning exists to store. Every read and write is scoped to
 * the user; another user's run id behaves exactly like a missing one.
 */

export interface RunSummary {
  id: string;
  objective: string;
  intent: string | null;
  status: string;
  verdict: string | null;
  verdictLabel: string | null;
  headline: string;
  confidenceScore: number | null;
  auditStatus: string | null;
  agentsInvoked: number;
  agentsFailed: number;
  disagreements: number;
  productIds: string[];
  analystConversationId: string | null;
  durationMs: number;
  createdAt: string;
}

export interface StoredAgentResult {
  id: string;
  role: string;
  wave: number;
  status: string;
  verdict: string | null;
  stance: string | null;
  headline: string;
  confidenceScore: number | null;
  evidenceIds: string[];
  error: string | null;
  durationMs: number;
  result: AgentResult;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

function summaryOf(r: typeof schema.agentRuns.$inferSelect): RunSummary {
  return {
    id: r.id,
    objective: r.objective,
    intent: r.intent,
    status: r.status,
    verdict: r.verdict,
    verdictLabel: r.verdictLabel,
    headline: r.headline,
    confidenceScore: r.confidenceScore,
    auditStatus: r.auditStatus,
    agentsInvoked: r.agentsInvoked,
    agentsFailed: r.agentsFailed,
    disagreements: r.disagreements,
    productIds: strings(r.productIds),
    analystConversationId: r.analystConversationId,
    durationMs: r.durationMs,
    createdAt: r.createdAt.toISOString(),
  };
}

export async function getOwnedRun(db: Db, userId: string, id: string) {
  if (!isUuid(id)) return null;
  const [row] = await db.select().from(schema.agentRuns).where(and(eq(schema.agentRuns.id, id), and(eq(schema.agentRuns.userId, userId), realNarrative(schema.agentRuns.result)))).limit(1);
  return row ?? null;
}

/** Store a run and one row per invoked agent, atomically. */
export async function saveRun(db: Db, userId: string, opts: { result: MultiAgentRunResult; analystConversationId: string | null; now: Date }): Promise<{ runId: string }> {
  const r = opts.result;
  const waveOf = new Map(r.selected.map((s) => [s.role, s.wave]));
  const productIds = [...new Set([...r.plan.productIds, ...r.core.ranking.map((x) => x.id), ...(r.core.subject?.kind === "product" ? [r.core.subject.id] : [])])];
  return db.transaction(async (tx) => {
    const [run] = await tx
      .insert(schema.agentRuns)
      .values({
        userId,
        objective: r.objective.slice(0, 1000),
        intent: r.intent,
        status: r.status,
        verdict: r.core.verdict,
        verdictLabel: r.core.label,
        headline: r.core.headline.slice(0, 500),
        confidenceScore: r.core.confidence.score,
        confidenceLevel: r.core.confidence.level,
        auditStatus: r.audit?.status ?? null,
        agentsInvoked: r.results.length,
        agentsFailed: r.results.filter((x) => x.status === "failed").length,
        disagreements: r.core.disagreements.length,
        productIds,
        sellerKeys: r.plan.sellerKeys,
        analystConversationId: opts.analystConversationId,
        provider: r.provider.id,
        result: r,
        startedAt: new Date(r.startedAt),
        finishedAt: new Date(r.finishedAt),
        durationMs: Math.round(r.durationMs),
        createdAt: opts.now,
      })
      .returning({ id: schema.agentRuns.id });
    if (r.results.length) {
      await tx.insert(schema.agentResults).values(
        r.results.map((a) => ({
          runId: run.id,
          userId,
          role: a.role,
          wave: waveOf.get(a.role) ?? 1,
          status: a.status,
          verdict: a.verdict?.slice(0, 80) ?? null,
          stance: a.stance,
          headline: a.headline.slice(0, 500),
          confidenceScore: Math.max(0, Math.min(100, Math.round(a.confidence.score))),
          evidenceIds: a.evidenceIds,
          provenance: a.provenance,
          result: a,
          error: a.error,
          startedAt: new Date(a.startedAt),
          finishedAt: new Date(a.finishedAt),
          durationMs: Math.round(a.durationMs),
          createdAt: opts.now,
        })),
      );
    }
    return { runId: run.id };
  });
}

export async function listRuns(userId: string, dbIn?: Db, limit = 50): Promise<RunSummary[]> {
  const db = dbIn ?? (await getDb());
  const rows = await db.select().from(schema.agentRuns).where(and(eq(schema.agentRuns.userId, userId), realNarrative(schema.agentRuns.result))).orderBy(desc(schema.agentRuns.createdAt)).limit(Math.min(200, limit));
  return rows.map(summaryOf);
}

export async function getRun(userId: string, id: string, dbIn?: Db): Promise<{ run: RunSummary; result: MultiAgentRunResult; agents: StoredAgentResult[] } | null> {
  const db = dbIn ?? (await getDb());
  const row = await getOwnedRun(db, userId, id);
  if (!row) return null;
  const agents = await db.select().from(schema.agentResults).where(and(eq(schema.agentResults.runId, id), eq(schema.agentResults.userId, userId))).limit(50);
  return {
    run: summaryOf(row),
    result: row.result as MultiAgentRunResult,
    agents: agents
      .map((a) => ({ id: a.id, role: a.role, wave: a.wave, status: a.status, verdict: a.verdict, stance: a.stance, headline: a.headline, confidenceScore: a.confidenceScore, evidenceIds: strings(a.evidenceIds), error: a.error, durationMs: a.durationMs, result: a.result as AgentResult }))
      .sort((x, y) => x.wave - y.wave),
  };
}

export async function deleteRun(userId: string, id: string, dbIn?: Db): Promise<boolean> {
  const db = dbIn ?? (await getDb());
  if (!isUuid(id)) return false;
  const out = await db.delete(schema.agentRuns).where(and(eq(schema.agentRuns.id, id), and(eq(schema.agentRuns.userId, userId), realNarrative(schema.agentRuns.result)))).returning({ id: schema.agentRuns.id });
  return out.length > 0;
}

/** The user's recent runs as planner turns (so "it" / "that product" / "yesterday" resolve across runs). */
export async function recentRunTurns(db: Db, userId: string, now: Date, days = 14): Promise<ConversationTurn[]> {
  const rows = await db
    .select({ createdAt: schema.agentRuns.createdAt, intent: schema.agentRuns.intent, productIds: schema.agentRuns.productIds, sellerKeys: schema.agentRuns.sellerKeys, verdict: schema.agentRuns.verdict })
    .from(schema.agentRuns)
    .where(and(and(eq(schema.agentRuns.userId, userId), realNarrative(schema.agentRuns.result)), gte(schema.agentRuns.createdAt, new Date(now.getTime() - days * 86_400_000))))
    .orderBy(desc(schema.agentRuns.createdAt))
    .limit(100);
  return rows.map((r) => ({ at: r.createdAt.toISOString(), intent: r.intent, productIds: strings(r.productIds), sellerKeys: strings(r.sellerKeys), verdict: r.verdict })).reverse();
}
