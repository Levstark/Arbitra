"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClipboardCopy, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/client-api";
import { formatMoney } from "@/lib/domain/format";
import { METHOD_LABEL, nextStates, STATE_LABEL, type FulfilmentMethod, type FulfilmentState } from "@/lib/orders/fulfilment";
import type { OrderView } from "@/lib/services/orders/order-service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const FILTERS: Array<[string, string]> = [["action", "Needs action"], ["progress", "In progress"], ["done", "Delivered / cancelled"], ["history", "History"], ["all", "All"]];
const TONE: Record<FulfilmentState, "bad" | "warn" | "good" | "secondary"> = { new: "bad", ordered: "warn", dispatched: "secondary", delivered: "good", issue: "bad", cancelled: "secondary" };
const VERB: Record<FulfilmentState, string> = { new: "Reopen", ordered: "Mark ordered from supplier", dispatched: "Mark dispatched", delivered: "Mark delivered", issue: "Report an issue", cancelled: "Cancel" };
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function inFilter(v: OrderView, f: string) {
  const s = v.plan.state;
  if (f === "all") return true;
  if (f === "history") return v.plan.historical;
  if (v.plan.historical) return false;
  if (f === "action") return v.plan.needsAction;
  if (f === "progress") return s === "ordered" || s === "dispatched";
  return s === "delivered" || s === "cancelled";
}

/** Orders: source → availability → economics → your fulfilment progress. You place every supplier order yourself. */
export function OrderList({ initial }: { initial: OrderView[] }) {
  const router = useRouter();
  const [filter, setFilter] = useState(initial.some((o) => o.plan.needsAction) ? "action" : "all");
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, { method: FulfilmentMethod | ""; supplier: string; supplierRef: string; supplierCost: string; confirmCancel: boolean }>>({});
  const shown = useMemo(() => initial.filter((v) => inFilter(v, filter)), [initial, filter]);
  const f = (v: OrderView) => form[v.order.id] ?? { method: (v.record?.method ?? v.plan.best?.methods[0] ?? "") as FulfilmentMethod | "", supplier: v.record?.supplier ?? v.plan.best?.source.supplier ?? "", supplierRef: v.record?.supplierRef ?? "", supplierCost: v.record?.supplierCost?.toFixed(2) ?? "", confirmCancel: false };
  const setF = (v: OrderView, patch: Partial<ReturnType<typeof f>>) => setForm((all) => ({ ...all, [v.order.id]: { ...f(v), ...patch } }));

  async function move(v: OrderView, to: FulfilmentState) {
    const x = f(v);
    setBusy(v.order.id + to);
    try {
      const cost = x.supplierCost.trim() === "" ? null : Number(x.supplierCost);
      await api("/api/orders", { method: "PUT", body: { saleId: v.order.id, to, method: x.method || null, supplier: x.supplier || null, supplierRef: x.supplierRef || null, supplierCost: cost !== null && Number.isFinite(cost) ? cost : null } });
      toast.success(`${STATE_LABEL[to]}`);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(null);
    }
  }
  const copy = (lines: string[]) => navigator.clipboard?.writeText(lines.join("\n")).then(() => toast.success("Checklist copied"), () => toast.error("Clipboard unavailable"));

  return (
    <div className="space-y-3" data-testid="order-list">
      <nav aria-label="Filter orders" className="flex flex-wrap gap-2">
        {FILTERS.map(([k, l]) => (
          <button key={k} type="button" onClick={() => setFilter(k)} aria-pressed={filter === k} className={`inline-flex min-h-11 items-center gap-1.5 rounded-md border px-3 text-xs font-semibold ${filter === k ? "border-core/60 bg-core/15" : "border-border text-muted-foreground hover:bg-surface-2"}`}>
            {l} <span className="font-mono tabular">{initial.filter((v) => inFilter(v, k)).length}</span>
          </button>
        ))}
      </nav>
      {!shown.length ? <p className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">No orders here.</p> : null}
      <ul className="space-y-3">
        {shown.map((v) => {
          const { order: o, plan: p } = v;
          const e = p.economics;
          const x = f(v);
          const m = (n: number | null) => (n === null ? "UNAVAILABLE" : formatMoney(n, o.currency));
          return (
            <li key={o.id} id={`order-${o.id}`} className={`scroll-mt-20 rounded-lg border p-3 ${p.needsAction ? "border-bad/50" : "border-border"}`} data-testid="order-card">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={TONE[p.state]} className="font-mono text-[10px]">{p.historical ? "HISTORY — NOT TRACKED" : STATE_LABEL[p.state]}</Badge>
                {p.stateFrom === "report" ? <span className="text-[11px] text-muted-foreground">from the Seller Hub report</span> : null}
                <span className="text-[11px] text-muted-foreground">Sold {day(o.saleDate)}{o.orderRef ? ` · ${o.orderRef}` : ""}{o.itemId ? ` · item ${o.itemId}` : ""}</span>
              </div>
              <p className="mt-1 font-medium break-words">{o.quantity} × {o.title}</p>
              {o.productId ? <Link href={`/products/${o.productId}`} className="text-xs text-core underline">{v.productTitle ?? "Product"}</Link> : null}
              {p.warnings.length ? <ul className="mt-2 space-y-0.5 text-xs text-warn" data-testid="order-warnings">{p.warnings.map((w) => <li key={w}>• {w}</li>)}</ul> : null}

              <div className="mt-3 grid gap-3 lg:grid-cols-2">
                <section aria-label="Sources">
                  <h3 className="label-caps mb-1">Sources Arbitra holds</h3>
                  {p.sources.length ? (
                    <ul className="space-y-1.5 text-xs" data-testid="order-sources">
                      {p.sources.map((s) => (
                        <li key={`${s.source.supplier}-${s.source.url}`} className={`rounded-md border px-2 py-1.5 ${s.allowed ? "border-border" : "border-border/50 opacity-80"}`}>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <b className="text-sm">{s.source.supplier}</b>
                            <Badge variant={s.kind === "wholesale" ? "good" : s.kind === "retail" ? "bad" : "secondary"} className="text-[10px]">{s.kind === "wholesale" ? "WHOLESALE" : s.kind === "retail" ? "RETAIL — NOT ALLOWED FOR ORDERS" : "TYPE NOT STATED"}</Badge>
                            <span className="text-muted-foreground">{s.source.match}</span>
                          </div>
                          <p className="mt-0.5">{s.source.unitPrice !== null ? formatMoney(s.source.unitPrice, o.currency) : "price not shown"} + {s.source.delivery !== null ? formatMoney(s.source.delivery, o.currency) : "delivery not shown"} · {s.source.stock.replaceAll("_", " ")} · seen {day(s.source.observedAt)}{s.source.deliveryDaysMax !== null ? ` · ≤${s.source.deliveryDaysMax} days` : ""}</p>
                          {s.notes.map((n) => <p key={n} className="text-muted-foreground">{n}</p>)}
                          {s.source.url ? <a href={s.source.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 text-core underline">Open supplier page <ExternalLink className="size-3" aria-hidden /></a> : null}
                        </li>
                      ))}
                    </ul>
                  ) : <p className="text-xs text-muted-foreground">None for this product.</p>}
                </section>
                <section aria-label="Economics">
                  <h3 className="label-caps mb-1">This order {e.actual ? "(actual)" : "(estimate)"}</h3>
                  <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-xs" data-testid="order-economics">
                    <dt>Revenue <span className="text-muted-foreground">· {e.revenueBasis}</span></dt><dd className="text-right font-mono tabular">{m(e.revenue)}</dd>
                    <dt>Fees <span className="text-muted-foreground">· {e.feesBasis}</span></dt><dd className="text-right font-mono tabular">{e.fees === null ? "UNAVAILABLE" : `−${formatMoney(e.fees, o.currency)}`}</dd>
                    <dt>Supplier cost incl. delivery <span className="text-muted-foreground">· {e.supplierBasis}</span></dt><dd className="text-right font-mono tabular">{e.supplierCost === null ? "UNAVAILABLE" : `−${formatMoney(e.supplierCost, o.currency)}`}</dd>
                    <dt>Your postage</dt><dd className="text-right font-mono tabular">{e.postage === null ? "NOT SET" : `−${formatMoney(e.postage, o.currency)}`}</dd>
                    <dt className="font-semibold">Profit before income tax</dt><dd className={`text-right font-mono font-semibold tabular ${e.profit !== null && e.profit < 0 ? "text-bad" : ""}`}>{m(e.profit)}</dd>
                  </dl>
                  {e.missing.length ? <p className="mt-1 text-[11px] text-muted-foreground">Profit needs: {e.missing.join(", ")}.</p> : null}
                </section>
              </div>

              <details className="mt-3">
                <summary className="min-h-11 cursor-pointer py-2 text-sm text-core">Fulfilment checklist</summary>
                <ol className="list-decimal space-y-0.5 pl-5 text-xs">{p.checklist.map((c) => <li key={c}>{c}</li>)}</ol>
                <Button size="sm" variant="ghost" className="mt-1" onClick={() => copy(p.checklist)}><ClipboardCopy /> Copy checklist</Button>
              </details>

              {!p.historical || p.state !== "new" ? (
                <div className="mt-2 space-y-2 rounded-md border border-border/70 p-2" data-testid="order-progress">
                  <div className="grid gap-2 sm:grid-cols-4">
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor={`m-${o.id}`} className="text-[11px] text-muted-foreground">How you fulfil it</Label>
                      <select id={`m-${o.id}`} value={x.method} onChange={(ev) => setF(v, { method: ev.target.value as FulfilmentMethod | "" })} className="h-11 w-full rounded-md border border-border bg-surface-1 px-2 text-sm">
                        <option value="">Choose…</option>
                        {(Object.keys(METHOD_LABEL) as FulfilmentMethod[]).map((k) => <option key={k} value={k}>{METHOD_LABEL[k]}</option>)}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`s-${o.id}`} className="text-[11px] text-muted-foreground">Wholesale supplier</Label>
                      <Input id={`s-${o.id}`} value={x.supplier} onChange={(ev) => setF(v, { supplier: ev.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`c-${o.id}`} className="text-[11px] text-muted-foreground">You paid (total)</Label>
                      <Input id={`c-${o.id}`} type="number" min={0} step="0.01" inputMode="decimal" value={x.supplierCost} onChange={(ev) => setF(v, { supplierCost: ev.target.value })} />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor={`r-${o.id}`} className="text-[11px] text-muted-foreground">Supplier order reference</Label>
                      <Input id={`r-${o.id}`} value={x.supplierRef} onChange={(ev) => setF(v, { supplierRef: ev.target.value })} />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {nextStates(p.state).filter((s) => s !== "cancelled").map((s) => (
                      <Button key={s} size="sm" variant={s === "issue" || s === "new" ? "ghost" : "outline"} disabled={Boolean(busy)} onClick={() => move(v, s)} data-testid={`order-to-${s}`}>
                        {busy === o.id + s ? <Loader2 className="animate-spin" /> : null}{VERB[s]}
                      </Button>
                    ))}
                    {nextStates(p.state).includes("cancelled") ? (
                      <span className="inline-flex flex-wrap items-center gap-2">
                        <label className="flex min-h-11 items-center gap-1.5 text-xs"><input type="checkbox" className="size-5" checked={x.confirmCancel} onChange={(ev) => setF(v, { confirmCancel: ev.target.checked })} />Cancelled in Seller Hub</label>
                        <Button size="sm" variant="ghost" disabled={Boolean(busy) || !x.confirmCancel} onClick={() => move(v, "cancelled")} data-testid="order-to-cancelled">Cancel</Button>
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
