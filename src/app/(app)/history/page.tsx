import Link from "next/link";
import { History } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { getHistory } from "@/lib/services/reports-service";
import { getProductDecisions } from "@/lib/services/analyst/product-case-service";
import { getUserContext } from "@/lib/services/settings-service";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/empty-state";
import { Panel } from "@/components/system/panel";
import { Button } from "@/components/ui/button";
import { AnalysisList } from "@/components/product/analysis-list";

export const dynamic = "force-dynamic";
export const metadata = { title: "History" };

export default async function HistoryPage() {
  const user = await requireUser();
  const [groups, ctx] = await Promise.all([getHistory(user.id), getUserContext(user.id)]);
  const decisions = Object.fromEntries(await getProductDecisions(user.id, groups.flatMap((g) => g.items.map((a) => a.productId))).catch(() => new Map()));
  // only the newest analysis of each product carries its current decision
  const firstSeen = new Set<string>();
  const shown = groups.map((g) => ({ ...g, items: g.items.map((a) => ({ a, first: firstSeen.has(a.productId) ? false : (firstSeen.add(a.productId), true) })) }));
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader eyebrow="Tracking · History" title="Analysis history" description="Every analysis you've run. Click any entry to see exactly what the data looked like at that time." />
      {groups.length === 0 ? (
        <EmptyState
          icon={History}
          title="No history yet"
          action={
            <Button asChild>
              <Link href="/analyse">Analyse a product</Link>
            </Button>
          }
        />
      ) : (
        <ol className="relative space-y-4 border-l border-border/70 pl-4 sm:pl-5">
          {shown.map((g) => (
            <li key={g.day} className="relative">
              <span className="absolute top-3 -left-[21px] size-2 rounded-full border border-core/60 bg-background sm:-left-[25px]" aria-hidden />
              <Panel label={g.day} meta={<span className="font-mono tabular">{g.items.length} analys{g.items.length === 1 ? "is" : "es"}</span>} bodyClassName="px-0 py-0">
                <AnalysisList items={g.items.map((x) => x.a)} currency={ctx.settings.currency} decisions={Object.fromEntries(g.items.filter((x) => x.first && decisions[x.a.productId]).map((x) => [x.a.productId, decisions[x.a.productId]]))} />
              </Panel>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
