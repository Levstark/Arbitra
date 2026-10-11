import { analystKnowledge } from "@/lib/obsidian/service";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { EXAMPLE_QUESTIONS } from "@/lib/analyst/compose";
import { getConversation, listConversations } from "@/lib/services/analyst/conversation-service";
import { loadCatalog } from "@/lib/services/analyst/tools";
import { PageHeader } from "@/components/common/page-header";
import { AnalystWorkspace, type WorkspaceTurn } from "@/components/analyst/analyst-workspace";
import { isUuid } from "@/lib/validation/ids";

export const dynamic = "force-dynamic";
export const metadata = { title: "AI Analyst" };

export default async function AnalystPage({ searchParams }: { searchParams: Promise<{ c?: string; product?: string; q?: string }> }) {
  const user = await requireUser();
  const { c, product, q } = await searchParams;
  const db = await getDb();
  const [conversations, conversation, catalog] = await Promise.all([
    listConversations(user.id, db),
    c && isUuid(c) ? getConversation(user.id, c, db) : Promise.resolve(null),
    product && isUuid(product) ? loadCatalog(db, user.id, new Date()) : Promise.resolve(null),
  ]);
  const ctx = product && catalog ? (catalog.products.find((p) => p.productId === product) ?? null) : null;
  const turns: WorkspaceTurn[] = [];
  for (const m of conversation?.messages ?? []) {
    if (m.role === "user") turns.push({ id: m.id, question: m.content, answer: null });
    else if (turns.length && !turns[turns.length - 1].answer) turns[turns.length - 1] = { ...turns[turns.length - 1], id: m.id, answer: m.answer };
  }
  // Re-read only the latest turn's personal context from the local vault, never the database.
  const latest = turns.at(-1);
  if (latest?.answer) {
    const knowledge = await analystKnowledge(user.id, latest.question, latest.answer.products.map(p => p.productId));
    if (knowledge) latest.answer = { ...latest.answer, knowledge };
  }
  return (
    <div className="space-y-2">
      <PageHeader
        eyebrow="Intelligence · AI Analyst"
        title="AI Analyst"
        description="An evidence-grounded commerce analyst over your own Arbitra data. It combines your scores, captures, imports, seller research, seasons and store data — shows every source — and says UNAVAILABLE instead of guessing. No paid AI service is needed."
      />
      <AnalystWorkspace
        key={conversation?.conversation.id ?? "new"}
        conversations={conversations.map((x) => ({ id: x.id, title: x.title, updatedAt: x.updatedAt, messageCount: x.messageCount }))}
        conversationId={conversation?.conversation.id ?? null}
        turns={turns}
        contextProduct={ctx ? { productId: ctx.productId, title: ctx.title } : null}
        examples={EXAMPLE_QUESTIONS.slice(0, 8)}
        initialQuestion={typeof q === "string" ? q.slice(0, 1000) : ""}
      />
    </div>
  );
}
