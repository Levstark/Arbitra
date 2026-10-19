import Link from "next/link";
import { ListTodo, PlugZap } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { getActionQueue } from "@/lib/services/actions/action-service";
import { getUserContext } from "@/lib/services/settings-service";
import { PageHeader } from "@/components/common/page-header";
import { Panel } from "@/components/system/panel";
import { ActionQueue } from "@/components/actions/action-queue";

export const dynamic = "force-dynamic";
export const metadata = { title: "Action Queue" };

export default async function ActionsPage() {
  const user = await requireUser();
  const [view, ctx] = await Promise.all([getActionQueue(user.id), getUserContext(user.id)]);
  const c = view.counts;
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Tracking · Actions"
        title="Action Queue"
        description="Every price, stock and listing change Arbitra's monitoring, profit targets and approved drafts call for — with the exact proposal, its evidence and a copy-ready instruction. Approve, then apply it in Seller Hub and mark it done."
      />
      <div className="rounded-md border border-warn/40 bg-warn/10 p-3 text-xs leading-relaxed" data-testid="write-status" role="note">
        <p className="flex items-center gap-1.5 font-semibold"><PlugZap className="size-4" aria-hidden /> EBAY WRITE: {view.write.state}</p>
        <p className="mt-1 text-muted-foreground">{view.write.reason}</p>
      </div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" data-testid="action-counts">
        {([["To do", c.open], ["Approved, to apply", c.approved], ["Orders", c.order], ["Price", c.price], ["Stock", c.stock], ["Listings ready", c.listing]] as const).map(([k, v]) => (
          <div key={k} className="surface-panel rounded-md px-3 py-2">
            <dt className="label-caps">{k}</dt>
            <dd className="font-mono text-xl font-semibold tabular">{v}</dd>
          </div>
        ))}
      </dl>
      <Panel label="Queue" icon={ListTodo} title={`${c.open + c.approved} active action${c.open + c.approved === 1 ? "" : "s"} · ${view.productsConsidered} product${view.productsConsidered === 1 ? "" : "s"} checked`} meta={<Link href="/watchlist" className="hover:text-foreground">Price Monitor →</Link>}>
        <ActionQueue initial={view.actions} currency={ctx.settings.currency} writeReason={view.write.reason} />
      </Panel>
      <p className="text-xs text-muted-foreground">
        Proposals come from your own evidence: price actions use your minimum viable price (Settings minimums, fees and VAT) against your listing price from the Seller Hub listings report; stock actions use the supplier availability you captured or imported in the last 7 days. Link listings to products by putting the product&apos;s ASIN or id in the listing&apos;s custom label (SKU). Nothing is changed on eBay by Arbitra.
      </p>
    </div>
  );
}
