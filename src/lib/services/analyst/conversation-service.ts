import "server-only";
import { demoEnvironment } from "@/lib/data-policy";
import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import { getDb, schema, type Db } from "@/lib/db/client";
import { isUuid } from "@/lib/validation/ids";
import type { ConversationTurn } from "@/lib/analyst/planner";
import type { AnalystAnswer, AnalystMode } from "@/lib/analyst/types";

/**
 * Analyst conversation persistence, per user. Answers are stored as the structured,
 * user-visible answer (statements, verdict, confidence factors, evidence references with
 * provenance) — never hidden reasoning. Every read and write is scoped to the user; another
 * user's conversation id behaves exactly like a missing one.
 */

export interface ConversationSummary {
  id: string;
  title: string;
  mode: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoredMessage {
  id: string;
  role: "user" | "analyst";
  content: string;
  intent: string | null;
  mode: string | null;
  verdict: string | null;
  confidenceScore: number | null;
  confidenceLevel: string | null;
  productIds: string[];
  sellerKeys: string[];
  evidenceIds: string[];
  provider: string | null;
  answer: AnalystAnswer | null;
  createdAt: string;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

const summary = (r: typeof schema.analystConversations.$inferSelect): ConversationSummary => ({ id: r.id, title: r.title, mode: r.mode, messageCount: r.messageCount, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() });

function messageView(r: typeof schema.analystMessages.$inferSelect): StoredMessage {
  return {
    id: r.id,
    role: r.role as "user" | "analyst",
    content: r.content,
    intent: r.intent,
    mode: r.mode,
    verdict: r.verdict,
    confidenceScore: r.confidenceScore,
    confidenceLevel: r.confidenceLevel,
    productIds: strings(r.productIds),
    sellerKeys: strings(r.sellerKeys),
    evidenceIds: strings(r.evidenceIds),
    provider: r.provider,
    answer: (r.answer as AnalystAnswer | null) ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

function realConversation() {
  return demoEnvironment() ? undefined : sql`NOT EXISTS (SELECT 1 FROM ${schema.analystMessages} m WHERE m.conversation_id = ${schema.analystConversations.id} AND m.answer->>'demo' IN ('all', 'some'))`;
}

export async function getOwnedConversation(db: Db, userId: string, id: string) {
  if (!isUuid(id)) return null;
  const [row] = await db.select().from(schema.analystConversations).where(and(eq(schema.analystConversations.id, id), and(eq(schema.analystConversations.userId, userId), realConversation()))).limit(1);
  return row ?? null;
}

export async function listConversations(userId: string, dbIn?: Db, limit = 50): Promise<ConversationSummary[]> {
  const db = dbIn ?? (await getDb());
  const rows = await db.select().from(schema.analystConversations).where(and(eq(schema.analystConversations.userId, userId), realConversation())).orderBy(desc(schema.analystConversations.updatedAt)).limit(Math.min(200, limit));
  return rows.map(summary);
}

export async function getConversation(userId: string, id: string, dbIn?: Db): Promise<{ conversation: ConversationSummary; messages: StoredMessage[] } | null> {
  const db = dbIn ?? (await getDb());
  const conv = await getOwnedConversation(db, userId, id);
  if (!conv) return null;
  const rows = await db.select().from(schema.analystMessages).where(and(eq(schema.analystMessages.conversationId, id), eq(schema.analystMessages.userId, userId))).orderBy(asc(schema.analystMessages.createdAt)).limit(500);
  return { conversation: summary(conv), messages: rows.map(messageView) };
}

export async function deleteConversation(userId: string, id: string, dbIn?: Db): Promise<boolean> {
  const db = dbIn ?? (await getDb());
  if (!isUuid(id)) return false;
  const out = await db.delete(schema.analystConversations).where(and(eq(schema.analystConversations.id, id), and(eq(schema.analystConversations.userId, userId), realConversation()))).returning({ id: schema.analystConversations.id });
  return out.length > 0;
}

const turnOf = (r: { createdAt: Date; intent: string | null; productIds: unknown; sellerKeys: unknown; verdict: string | null }): ConversationTurn => ({
  at: r.createdAt.toISOString(),
  intent: r.intent,
  productIds: strings(r.productIds),
  sellerKeys: strings(r.sellerKeys),
  verdict: r.verdict,
});

/** Structured turns of one conversation (analyst answers only — they carry the resolved ids). */
export async function conversationTurns(db: Db, userId: string, conversationId: string): Promise<ConversationTurn[]> {
  const rows = await db
    .select({ createdAt: schema.analystMessages.createdAt, intent: schema.analystMessages.intent, productIds: schema.analystMessages.productIds, sellerKeys: schema.analystMessages.sellerKeys, verdict: schema.analystMessages.verdict })
    .from(schema.analystMessages)
    .where(and(eq(schema.analystMessages.conversationId, conversationId), eq(schema.analystMessages.userId, userId), and(eq(schema.analystMessages.role, "analyst"), demoEnvironment() ? undefined : sql`COALESCE(${schema.analystMessages.answer}->>'demo', 'none') = 'none'`)))
    .orderBy(asc(schema.analystMessages.createdAt))
    .limit(200);
  return rows.map(turnOf);
}

/** The user's recent analyst turns across all conversations (for "yesterday" / "earlier"). */
export async function recentTurns(db: Db, userId: string, now: Date, days = 14): Promise<ConversationTurn[]> {
  const rows = await db
    .select({ createdAt: schema.analystMessages.createdAt, intent: schema.analystMessages.intent, productIds: schema.analystMessages.productIds, sellerKeys: schema.analystMessages.sellerKeys, verdict: schema.analystMessages.verdict })
    .from(schema.analystMessages)
    .where(and(eq(schema.analystMessages.userId, userId), and(eq(schema.analystMessages.role, "analyst"), demoEnvironment() ? undefined : sql`COALESCE(${schema.analystMessages.answer}->>'demo', 'none') = 'none'`), gte(schema.analystMessages.createdAt, new Date(now.getTime() - days * 86_400_000))))
    .orderBy(desc(schema.analystMessages.createdAt))
    .limit(200);
  return rows.map(turnOf).reverse();
}

/** Store one question + its structured answer (creating the conversation when needed). */
export async function saveExchange(db: Db, userId: string, opts: { conversationId: string | null; question: string; mode: AnalystMode; answer: AnalystAnswer; now: Date }): Promise<{ conversationId: string; userMessageId: string; analystMessageId: string }> {
  return db.transaction(async (tx) => {
    let conversationId = opts.conversationId;
    if (!conversationId) {
      const [c] = await tx.insert(schema.analystConversations).values({ userId, title: opts.question.replace(/\s+/g, " ").trim().slice(0, 80) || "Analyst conversation", mode: opts.mode, createdAt: opts.now, updatedAt: opts.now }).returning({ id: schema.analystConversations.id });
      conversationId = c.id;
    }
    const a = opts.answer;
    // keep question → answer order even when two turns share a timestamp
    const [last] = await tx.select({ at: sql<string>`max(${schema.analystMessages.createdAt})` }).from(schema.analystMessages).where(eq(schema.analystMessages.conversationId, conversationId));
    const lastMs = last?.at ? new Date(last.at).getTime() : 0;
    const userAt = new Date(Math.max(opts.now.getTime(), lastMs + 1));
    const [u] = await tx.insert(schema.analystMessages).values({ conversationId, userId, role: "user", content: opts.question.slice(0, 1000), mode: opts.mode, createdAt: userAt }).returning({ id: schema.analystMessages.id });
    const [m] = await tx
      .insert(schema.analystMessages)
      .values({
        conversationId,
        userId,
        role: "analyst",
        content: a.headline.slice(0, 500),
        intent: a.intent,
        mode: a.mode,
        answer: a,
        verdict: a.verdict?.code ?? null,
        confidenceScore: a.confidence.score,
        confidenceLevel: a.confidence.level,
        productIds: a.products.map((p) => p.productId),
        sellerKeys: a.sellers.map((s) => s.sellerKey),
        evidenceIds: a.evidence.map((e) => e.id),
        provider: a.provider.id,
        createdAt: new Date(userAt.getTime() + 1),
      })
      .returning({ id: schema.analystMessages.id });
    await tx
      .update(schema.analystConversations)
      .set({ updatedAt: opts.now, messageCount: sql`${schema.analystConversations.messageCount} + 2` })
      .where(and(eq(schema.analystConversations.id, conversationId), and(eq(schema.analystConversations.userId, userId), realConversation())));
    return { conversationId, userMessageId: u.id, analystMessageId: m.id };
  });
}
