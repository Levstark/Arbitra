"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, MessageSquarePlus, Send, Sparkles, Trash2, X } from "lucide-react";
import { ANALYST_MODES, ANALYST_MODE_HELP, ANALYST_MODE_LABELS, type AnalystAnswer, type AnalystMode } from "@/lib/analyst/types";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { AnswerView } from "./answer-view";
import { ScanLoader } from "@/components/system/scan";

export interface WorkspaceTurn {
  id: string;
  question: string;
  answer: AnalystAnswer | null;
}

export interface WorkspaceProps {
  conversations: Array<{ id: string; title: string; updatedAt: string; messageCount: number }>;
  conversationId: string | null;
  turns: WorkspaceTurn[];
  contextProduct: { productId: string; title: string } | null;
  examples: string[];
  /** Prefilled from the command palette (?q=) — never sent until the user asks. */
  initialQuestion?: string;
}

/** The /analyst conversation: mode picker, question box, grounded answers with evidence. */
export function AnalystWorkspace({ conversations, conversationId: initialId, turns: initialTurns, contextProduct, examples, initialQuestion = "" }: WorkspaceProps) {
  const router = useRouter();
  const [conversationId, setConversationId] = useState<string | null>(initialId);
  const [turns, setTurns] = useState<WorkspaceTurn[]>(initialTurns);
  const [mode, setMode] = useState<AnalystMode>("AUTO");
  const [text, setText] = useState(initialQuestion);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  async function ask(question: string) {
    const q = question.trim();
    if (!q || pending) return;
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/analyst/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: q, mode, conversationId, ...(contextProduct ? { productIds: [contextProduct.productId] } : {}) }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: { message?: string }; conversationId?: string; messageId?: string; answer?: AnalystAnswer };
      if (!res.ok || !json.answer) throw new Error(json.error?.message ?? `Request failed (${res.status})`);
      setTurns((t) => [...t, { id: json.messageId ?? String(Date.now()), question: q, answer: json.answer! }]);
      setText("");
      if (json.conversationId && json.conversationId !== conversationId) {
        setConversationId(json.conversationId);
        router.replace(`/analyst?c=${json.conversationId}${contextProduct ? `&product=${contextProduct.productId}` : ""}`, { scroll: false });
        router.refresh();
      }
      setTimeout(() => bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" }), 50);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The analyst couldn't answer.");
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    if (!conversationId) return;
    const res = await fetch(`/api/analyst/conversations/${conversationId}`, { method: "DELETE" });
    if (res.ok) {
      router.push("/analyst");
      router.refresh();
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <aside className="min-w-0 space-y-2 lg:sticky lg:top-20 lg:self-start" data-testid="analyst-conversations">
        <Button asChild variant="outline" size="sm" className="w-full justify-start">
          <Link href="/analyst">
            <MessageSquarePlus className="size-4" /> New conversation
          </Link>
        </Button>
        <p className="label-caps hidden px-1 pt-1 lg:block">Conversations</p>
        <div className="flex gap-1 overflow-x-auto pb-1 lg:block lg:space-y-0.5 lg:overflow-visible lg:pb-0">
          {conversations.length ? (
            conversations.map((c) => (
              <Link key={c.id} href={`/analyst?c=${c.id}`} aria-current={c.id === conversationId ? "page" : undefined} className={`block max-w-[14rem] shrink-0 truncate rounded-md border px-2 py-1.5 text-xs lg:max-w-none lg:border-transparent ${c.id === conversationId ? "border-core/40 bg-sidebar-accent font-medium text-foreground" : "border-border text-muted-foreground hover:bg-surface-2"}`} title={c.title}>
                {c.title}
              </Link>
            ))
          ) : (
            <p className="px-2 text-xs text-muted-foreground">No conversations yet.</p>
          )}
        </div>
      </aside>

      <div className="min-w-0 space-y-4">
        {turns.length === 0 ? (
          <div className="surface-panel space-y-3 rounded-lg p-4">
            <p className="label-caps">AI Analyst · ready</p>
            <p className="flex items-center gap-2 text-sm font-medium">
              <Sparkles className="size-4 text-core" aria-hidden /> Ask about your products, sellers, seasons, profit, risk, listings or your own store.
            </p>
            <p className="text-xs text-muted-foreground">Answers come only from your Arbitra data, with every source labelled — DIRECTLY OBSERVED, USER SUPPLIED, IMPORTED, OWN STORE VERIFIED DATA, INFERRED or UNAVAILABLE. Nothing is invented.</p>
            <div className="flex flex-wrap gap-1.5" data-testid="analyst-examples">
              {examples.map((q) => (
                <button key={q} type="button" onClick={() => void ask(q)} disabled={pending} className="rounded-full border border-border bg-surface-2/50 px-2.5 py-1 text-xs text-muted-foreground hover:border-core/40 hover:text-foreground disabled:opacity-50">
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {turns.map((t, i) => (
          <div key={t.id} className="space-y-2" data-testid="analyst-turn">
            <p className="ml-auto w-fit max-w-[85%] rounded-lg border border-core/25 bg-core/[0.08] px-3 py-2 text-sm" data-testid="analyst-question">{t.question}</p>
            <div className="surface-panel relative rounded-lg p-3 pl-4 before:absolute before:inset-y-3 before:left-0 before:w-[2px] before:rounded-full before:bg-core/60">
              {t.answer ? <AnswerView answer={t.answer} prefix={`t${i}`} onFollowUp={i === turns.length - 1 ? (q) => void ask(q) : undefined} /> : <p className="text-sm text-muted-foreground">No stored answer.</p>}
            </div>
          </div>
        ))}
        {pending ? <ScanLoader label="Analysing your evidence…" detail="Planning the question, running only the tools it needs and checking every statement against its sources." /> : null}
        <div ref={bottom} />

        <form
          className="sticky bottom-[calc(5rem+env(safe-area-inset-bottom))] z-10 space-y-2 rounded-lg border border-border-strong/60 bg-popover/95 p-3 shadow-xl shadow-black/40 backdrop-blur lg:bottom-3"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(text);
          }}
          data-testid="analyst-form"
        >
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs">
              <span className="text-muted-foreground">Mode</span>
              <select value={mode} onChange={(e) => setMode(e.target.value as AnalystMode)} className="h-9 rounded-md border border-input bg-surface-2/70 px-2 text-xs sm:h-8" data-testid="analyst-mode" aria-label="Analyst mode">
                {ANALYST_MODES.map((m) => (
                  <option key={m} value={m}>
                    {ANALYST_MODE_LABELS[m]}
                  </option>
                ))}
              </select>
            </label>
            <span className="hidden text-[11px] text-muted-foreground sm:inline">{ANALYST_MODE_HELP[mode]}</span>
            {contextProduct ? (
              <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]" data-testid="analyst-context-product">
                About: {contextProduct.title}
                <Link href={conversationId ? `/analyst?c=${conversationId}` : "/analyst"} aria-label="Stop asking about this product">
                  <X className="size-3" />
                </Link>
              </span>
            ) : null}
            {conversationId ? (
              <Button type="button" variant="ghost" size="sm" className="ml-auto h-7 text-xs" onClick={() => void remove()} data-testid="analyst-delete">
                <Trash2 className="size-3.5" /> Delete
              </Button>
            ) : null}
          </div>
          <div className="flex gap-2">
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void ask(text);
                }
              }}
              placeholder="e.g. Which products have strong demand but weak competition?"
              rows={2}
              maxLength={1000}
              className="min-h-[2.5rem] resize-none"
              data-testid="analyst-input"
              aria-label="Your question"
            />
            <Button type="submit" disabled={pending || !text.trim()} data-testid="analyst-submit" className="self-end">
              {pending ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" /> : <Send className="size-4" />}
              Ask
            </Button>
          </div>
          {error ? (
            <p role="alert" className="text-xs text-bad">
              {error}
            </p>
          ) : null}
        </form>
      </div>
    </div>
  );
}
