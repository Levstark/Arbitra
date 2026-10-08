import "server-only";
import { z } from "zod";
import { getDb, type Db } from "@/lib/db/client";
import { isUuid } from "@/lib/validation/ids";
import { AppError } from "@/lib/api/errors";
import { planQuery } from "@/lib/analyst/planner";
import type { AnalystLanguageProvider } from "@/lib/analyst/provider";
import { orchestrate } from "@/lib/agents/orchestrator";
import { AGENT_REGISTRY, type AgentRegistry } from "@/lib/agents/registry";
import { planRoute } from "@/lib/agents/routing";
import type { RunnerOptions } from "@/lib/agents/runner";
import type { AgentEventSink, MultiAgentRunResult } from "@/lib/agents/types";
import { conversationTurns, getOwnedConversation, recentTurns } from "../analyst/conversation-service";
import { getAnalystProvider } from "../analyst/providers";
import { gatherAnalystData, loadCatalog, toolContext } from "../analyst/tools";
import { recentRunTurns, saveRun } from "./run-service";

/**
 * Multi-agent engine: objective → Phase 6 planner → ARBITRA CORE routing → ONE load of the
 * user's data through the Phase 6 read-only tools (only the tools the selected agents
 * declared) → agents run on that frozen data → Evidence Auditor → final verdict → stored run.
 * Deterministic and complete without any language model; an optional local provider (Ollama)
 * may phrase the conclusion and is dropped if it adds anything ungrounded.
 */

const uuid = z.string().refine(isUuid, "Expected an id");

export const runSchema = z.object({
  objective: z.string().trim().min(1, "Describe what you want ARBITRA CORE to work out").max(1000, "Keep objectives under 1000 characters"),
  productIds: z.array(uuid).max(6).optional(),
  sellerKeys: z.array(uuid).max(6).optional(),
  /** Optional link to the AI Analyst conversation the run was started from. */
  conversationId: uuid.nullish(),
});
export type RunInput = z.input<typeof runSchema>;

export interface RunOutput {
  runId: string | null;
  result: MultiAgentRunResult;
}

export async function runMultiAgent(
  userId: string,
  raw: unknown,
  opts: { db?: Db; now?: Date; provider?: AnalystLanguageProvider; persist?: boolean; registry?: AgentRegistry; runner?: RunnerOptions; onEvent?: AgentEventSink } = {},
): Promise<RunOutput> {
  const input = runSchema.parse(raw);
  const emit: AgentEventSink = (e) => {
    try {
      opts.onEvent?.(e);
    } catch {
      /* a disconnected listener never breaks the run */
    }
  };
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  if (input.conversationId && !(await getOwnedConversation(db, userId, input.conversationId))) throw new AppError("NOT_FOUND", "Conversation not found.");
  const ctx = await toolContext(db, userId, now);
  const [catalog, history, recentAnalyst, recentRuns] = await Promise.all([
    loadCatalog(db, userId, now),
    input.conversationId ? conversationTurns(db, userId, input.conversationId) : Promise.resolve([]),
    recentTurns(db, userId, now),
    recentRunTurns(db, userId, now),
  ]);
  const plan = planQuery({
    question: input.objective,
    mode: "AUTO",
    now,
    catalog: { products: catalog.products, sellers: catalog.sellers },
    history,
    recentHistory: [...recentAnalyst, ...recentRuns].sort((a, b) => a.at.localeCompare(b.at)),
    contextProductIds: input.productIds,
    contextSellerKeys: input.sellerKeys,
  });
  const registry = opts.registry ?? AGENT_REGISTRY;
  // load ONLY what the candidate agents declared (least privilege), once, for every agent
  const route = planRoute(plan, input.objective, registry);
  emit({ type: "plan", at: Date.now(), intent: plan.intent, kind: route.kind, tools: route.tools, candidates: route.candidates.map((c) => ({ role: c.role, wave: c.wave, required: c.required })), skipped: route.skipped });
  const data = await gatherAnalystData(ctx, { ...plan, tools: route.tools }, catalog);
  emit({ type: "evidence", at: Date.now(), tools: data.toolRuns });
  const result = await orchestrate({ objective: input.objective, plan, data, registry, options: { clock: () => Date.now(), ...opts.runner, onEvent: opts.onEvent }, provider: opts.provider ?? await getAnalystProvider(userId) });
  if (opts.persist === false) {
    emit({ type: "done", at: Date.now(), runId: null, result });
    return { runId: null, result };
  }
  const { runId } = await saveRun(db, userId, { result, analystConversationId: input.conversationId ?? null, now });
  emit({ type: "done", at: Date.now(), runId, result });
  return { runId, result };
}
