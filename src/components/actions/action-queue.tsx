"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ClipboardCopy, Loader2, PlugZap, RotateCcw, X } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/client-api";
import { formatMoney } from "@/lib/domain/format";
import type { ActionKind, ActionState, QueueAction } from "@/lib/actions/queue";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

const FILTERS: Array<[string, string]> = [["open", "Active"], ["order", "Orders"], ["price", "Price"], ["stock", "Stock"], ["listing", "Listings"], ["research", "Research"], ["closed", "Done / dismissed"]];
const TONE: Record<ActionKind, "bad" | "warn" | "good" | "secondary"> = { price: "warn", stock: "bad", listing: "good", research: "secondary", order: "bad" };
const STATE_LABEL: Record<ActionState, string> = { open: "To do", approved: "Approved — apply in Seller Hub", dismissed: "Dismissed", done: "Done (applied by you)" };

function changeText(a: QueueAction, currency: string) {
  const c = a.change;
  if (!c) return null;
  const v = (x: number | string | null) => (x === null ? "your choice" : typeof x === "number" ? (c.field === "price" ? formatMoney(x, currency) : String(x)) : x);
  if (c.field === "listing") return "Export, then list in Seller Hub";
  return `${c.field === "price" ? "Price" : "Quantity"}: ${c.from === null ? "not known" : v(c.from)} → ${v(c.to)}`;
}

/** The action queue: approve, dismiss, mark done — every change is applied by you until eBay write access is authorised. */
export function ActionQueue({ initial, currency, writeReason }: { initial: QueueAction[]; currency: string; writeReason: string }) {
  const router = useRouter();
  const [actions, setActions] = useState(initial);
  const [filter, setFilter] = useState("open");
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Record<string, boolean>>({});
  const shown = useMemo(
    () =>
      actions.filter((a) =>
        filter === "closed" ? a.state === "done" || a.state === "dismissed" : filter === "open" ? a.state === "open" || a.state === "approved" : a.kind === filter && (a.state === "open" || a.state === "approved"),
      ),
    [actions, filter],
  );
  async function decideOn(a: QueueAction, to: ActionState) {
    setBusy(a.key + to);
    try {
      await api("/api/actions/decide", { body: { key: a.key, to, confirmDestructive: Boolean(confirm[a.key]) } });
      setActions((all) => all.map((x) => (x.key === a.key ? { ...x, state: to, decidedAt: to === "open" ? null : new Date().toISOString() } : x)));
      toast.success(to === "approved" ? "Approved — apply it in Seller Hub, then mark it done" : to === "done" ? "Marked done" : to === "dismissed" ? "Dismissed" : "Reopened");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the decision");
    } finally {
      setBusy(null);
    }
  }
  const copy = (text: string) => navigator.clipboard?.writeText(text).then(() => toast.success("Instruction copied"), () => toast.error("Clipboard unavailable — select the text instead"));

  return (
    <div className="space-y-3" data-testid="action-queue">
      <nav aria-label="Filter actions" className="flex flex-wrap gap-2">
        {FILTERS.map(([k, l]) => {
          const n = k === "closed" ? actions.filter((a) => a.state === "done" || a.state === "dismissed").length : k === "open" ? actions.filter((a) => a.state === "open" || a.state === "approved").length : actions.filter((a) => a.kind === k && (a.state === "open" || a.state === "approved")).length;
          return (
            <button key={k} type="button" onClick={() => setFilter(k)} aria-pressed={filter === k} className={`inline-flex min-h-11 items-center gap-1.5 rounded-md border px-3 text-xs font-semibold ${filter === k ? "border-core/60 bg-core/15" : "border-border text-muted-foreground hover:bg-surface-2"}`}>
              {l} <span className="font-mono tabular">{n}</span>
            </button>
          );
        })}
      </nav>
      {!shown.length ? (
        <p className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">{filter === "closed" ? "Nothing done or dismissed yet." : "Nothing to do here. Actions appear when monitoring, your listing reports or approved drafts call for a change."}</p>
      ) : (
        <ul className="space-y-2">
          {shown.map((a) => {
            const ct = changeText(a, currency);
            return (
              <li key={a.key} className={`rounded-lg border p-3 ${a.priority === 1 && a.state === "open" ? "border-bad/50" : "border-border"}`} data-testid="action-item" data-kind={a.kind}>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={TONE[a.kind]} className="font-mono text-[10px] tracking-wide">{a.label}</Badge>
                  {a.priority === 1 && a.state === "open" ? <Badge variant="bad" className="text-[10px]">URGENT</Badge> : null}
                  <span className="text-[11px] text-muted-foreground">{STATE_LABEL[a.state]}</span>
                </div>
                <Link href={a.href} className="mt-1 block font-medium break-words hover:underline">{a.title}</Link>
                <p className="mt-1 text-sm">{a.headline}</p>
                {ct ? <p className="mt-1 font-mono text-sm font-semibold tabular" data-testid="action-change">{ct}</p> : null}
                {a.change?.basis ? <p className="text-[11px] text-muted-foreground">Basis: {a.change.basis}</p> : null}
                <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                  {a.evidence.map((e) => <li key={e}>• {e}</li>)}
                </ul>
                <p className="mt-2 rounded-md bg-surface-2/60 px-2 py-1.5 text-xs" data-testid="action-instruction">{a.instruction}</p>
                {a.destructive && a.state === "open" ? (
                  <label className="mt-2 flex min-h-11 items-center gap-2 text-xs text-bad">
                    <input type="checkbox" className="size-5" checked={Boolean(confirm[a.key])} onChange={(e) => setConfirm((c) => ({ ...c, [a.key]: e.target.checked }))} data-testid="action-confirm" />
                    I understand this takes the item off sale until I change it back.
                  </label>
                ) : null}
                <div className="mt-2 flex flex-wrap gap-2">
                  {a.kind === "order" ? (
                    <Button size="sm" asChild data-testid="action-open-order"><Link href={a.href}>Open order</Link></Button>
                  ) : null}
                  {a.state === "open" && a.kind !== "research" && a.kind !== "order" ? (
                    <Button size="sm" disabled={Boolean(busy) || (a.destructive && !confirm[a.key])} onClick={() => decideOn(a, "approved")} data-testid="action-approve">
                      {busy === a.key + "approved" ? <Loader2 className="animate-spin" /> : <Check />} Approve
                    </Button>
                  ) : null}
                  {a.state === "approved" || a.kind === "research" && a.state === "open" ? (
                    <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => decideOn(a, "done")} data-testid="action-done">
                      <Check /> {a.kind === "research" ? "Refreshed" : "I've applied it"}
                    </Button>
                  ) : null}
                  {a.kind === "order" ? null : a.state === "open" ? (
                    <Button size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => decideOn(a, "dismissed")} data-testid="action-dismiss">
                      <X /> Dismiss
                    </Button>
                  ) : (
                    <Button size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => decideOn(a, "open")}>
                      <RotateCcw /> Reopen
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => copy(a.instruction)}><ClipboardCopy /> Copy instruction</Button>
                  {a.kind === "price" || a.kind === "stock" || a.kind === "listing" ? (
                    <Button size="sm" variant="outline" disabled title={writeReason}>
                      <PlugZap /> Apply on eBay · needs authorised connection
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
