import Link from "next/link";
import { ListTodo } from "lucide-react";
import { actionQueueCounts } from "@/lib/services/actions/action-service";
import { Panel } from "@/components/system/panel";

/** Command Center: the action queue at a glance (streamed; renders nothing when the queue can't load). */
export async function ActionQueueSummary({ userId }: { userId: string }) {
  const c = await actionQueueCounts(userId);
  if (!c) return null;
  const total = c.open + c.approved;
  return (
    <Panel label="Action Queue" icon={ListTodo} title={total ? `${total} change${total === 1 ? "" : "s"} to make` : "Nothing to change right now"} meta={<Link href="/actions" className="hover:text-foreground">Open queue →</Link>} tone={c.urgent ? "bad" : total ? "warn" : undefined}>
      <div className="flex flex-wrap gap-2 text-sm" data-testid="action-summary">
        {([["ORDER ACTION REQUIRED", c.order], ["PRICE ACTION REQUIRED", c.price], ["STOCK ACTION REQUIRED", c.stock], ["EXPORT READY", c.listing], ["RESEARCH REFRESH", c.research]] as const).map(([k, v]) => (
          <Link key={k} href="/actions" className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border px-3 hover:bg-surface-2">
            <span className="font-mono text-base font-semibold tabular">{v}</span>
            <span className="text-[11px] text-muted-foreground">{k}</span>
          </Link>
        ))}
      </div>
      {c.urgent ? <p className="mt-2 text-xs text-bad">{c.urgent} urgent — an unfulfilled order, a listing below break-even, or one still on sale while the supplier is out of stock.</p> : null}
    </Panel>
  );
}
