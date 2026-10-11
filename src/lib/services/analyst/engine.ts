import { analystKnowledge } from "@/lib/obsidian/service";
import "server-only";
import { z } from "zod";
import { getDb, type Db } from "@/lib/db/client";
import { isUuid } from "@/lib/validation/ids";
import { AppError } from "@/lib/api/errors";
import { composeAnswer } from "@/lib/analyst/compose";
import { planQuery, type AnalystPlan } from "@/lib/analyst/planner";
import { withNarrative, type AnalystLanguageProvider } from "@/lib/analyst/provider";
import { ANALYST_MODES, type AnalystAnswer } from "@/lib/analyst/types";
import { conversationTurns, getOwnedConversation, recentTurns, saveExchange } from "./conversation-service";
import { getAnalystProvider } from "./providers";
import { gatherAnalystData, loadCatalog, toolContext } from "./tools";

/**
 * Arbitra AI Analyst engine: question → plan (planner) → only the selected tools → grounded
 * answer (deterministic composer) → optional validated narrative → stored conversation turn.
 * Works fully without any language model.
 */

const uuid = z.string().refine(isUuid, "Expected an id");

export const askSchema = z.object({
  question: z.string().trim().min(1, "Ask a question").max(1000, "Keep questions under 1000 characters"),
  mode: z.enum(ANALYST_MODES).default("AUTO"),
  conversationId: uuid.nullish(),
  productIds: z.array(uuid).max(10).optional(),
  sellerKeys: z.array(uuid).max(6).optional(),
});
export type AskInput = z.input<typeof askSchema>;

export interface AskResult {
  conversationId: string;
  messageId: string;
  answer: AnalystAnswer;
  plan: Pick<AnalystPlan, "intent" | "mode" | "tools" | "references" | "factRequests" | "ambiguities" | "needs" | "seasonal" | "productIds" | "sellerKeys">;
}

export async function askAnalyst(userId: string, raw: unknown, opts: { db?: Db; now?: Date; provider?: AnalystLanguageProvider; persist?: boolean } = {}): Promise<AskResult> {
  const input = askSchema.parse(raw);
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  if (input.conversationId && !(await getOwnedConversation(db, userId, input.conversationId))) throw new AppError("NOT_FOUND", "Conversation not found.");
  const ctx = await toolContext(db, userId, now);
  const [catalog, history, recent] = await Promise.all([
    loadCatalog(db, userId, now),
    input.conversationId ? conversationTurns(db, userId, input.conversationId) : Promise.resolve([]),
    recentTurns(db, userId, now),
  ]);
  const plan = planQuery({
    question: input.question,
    mode: input.mode,
    now,
    catalog: { products: catalog.products, sellers: catalog.sellers },
    history,
    recentHistory: recent,
    contextProductIds: input.productIds,
    contextSellerKeys: input.sellerKeys,
  });
  const data = await gatherAnalystData(ctx, plan, catalog);
  let answer = composeAnswer(plan, data);
  answer = await withNarrative(answer, opts.provider ?? await getAnalystProvider(userId));
  const knowledge = await analystKnowledge(userId, input.question, plan.productIds);
  if (knowledge) answer = { ...answer, knowledge };
  const planView = { intent: plan.intent, mode: plan.mode, tools: plan.tools, references: plan.references, factRequests: plan.factRequests, ambiguities: plan.ambiguities, needs: plan.needs, seasonal: plan.seasonal, productIds: plan.productIds, sellerKeys: plan.sellerKeys };
  if (opts.persist === false) return { conversationId: input.conversationId ?? "", messageId: "", answer, plan: planView };
  // Personal vault text stays local; do not copy excerpts into a Supabase conversation.
  const storedAnswer = { ...answer };
  delete storedAnswer.knowledge;
  const saved = await saveExchange(db, userId, { conversationId: input.conversationId ?? null, question: input.question, mode: input.mode, answer: storedAnswer, now });
  return { conversationId: saved.conversationId, messageId: saved.analystMessageId, answer, plan: planView };
}
