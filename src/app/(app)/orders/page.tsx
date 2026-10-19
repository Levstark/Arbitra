import Link from "next/link";
import { PackageCheck, Truck } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { listOrders } from "@/lib/services/orders/order-service";
import { RETAIL_POLICY, SUPPLIER_INTEGRATION } from "@/lib/orders/fulfilment";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/empty-state";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/system/panel";
import { OrderList } from "@/components/orders/order-list";

export const dynamic = "force-dynamic";
export const metadata = { title: "Orders" };

export default async function OrdersPage() {
  const user = await requireUser();
  const { orders, windowDays, postageSet } = await listOrders(user.id);
  const needs = orders.filter((o) => o.plan.needsAction).length;
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Tracking · Orders"
        title="Orders & Fulfilment"
        description="Your eBay orders from the Seller Hub orders report, each with the sources Arbitra holds for the product, their stock and freshness, the order's actual revenue and fees, and your fulfilment progress. You place every supplier order yourself."
      />
      <div className="space-y-1 rounded-md border border-warn/40 bg-warn/10 p-3 text-xs leading-relaxed" role="note" data-testid="supplier-integration">
        <p className="font-semibold">{SUPPLIER_INTEGRATION}</p>
        <p className="text-muted-foreground">{RETAIL_POLICY} Buyer names and addresses are removed on your device when you import the report and stay in Seller Hub.</p>
        {!postageSet ? <p className="text-warn">Your postage cost isn&apos;t set, so order profit stays UNAVAILABLE where you post the item — <Link href="/settings" className="underline">set it in Settings</Link>.</p> : null}
      </div>
      {orders.length ? (
        <Panel label="Orders" icon={Truck} title={`${orders.length} order line${orders.length === 1 ? "" : "s"} from the last ${windowDays} days · ${needs} need${needs === 1 ? "s" : ""} action`} meta={<Link href="/actions" className="hover:text-foreground">Action Queue →</Link>}>
          <OrderList initial={orders} />
        </Panel>
      ) : (
        <EmptyState
          icon={PackageCheck}
          title="No orders yet"
          description="Import your Seller Hub orders report in the Data Inbox. Put the product's ASIN or Arbitra id in each listing's custom label (SKU) so orders link to their products and sources."
          action={<Button asChild><Link href="/data">Data Inbox</Link></Button>}
        />
      )}
    </div>
  );
}
