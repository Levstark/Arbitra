import Link from "next/link";
import { History } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { getHistory } from "@/lib/services/reports-service";
import { getUserContext } from "@/lib/services/settings-service";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/empty-state";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AnalysisList } from "@/components/product/analysis-list";

export const dynamic = "force-dynamic";
export const metadata = { title: "History" };

export default async function HistoryPage() {
  const user = await requireUser();
  const [groups, ctx] = await Promise.all([getHistory(user.id), getUserContext(user.id)]);
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Analysis history" description="Every analysis you've run. Click any entry to see exactly what the data looked like at that time." />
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
        <div className="space-y-6">
          {groups.map((g) => (
            <section key={g.day} className="space-y-2">
              <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">{g.day}</h2>
              <Card className="py-2">
                <CardContent className="px-3">
                  <AnalysisList items={g.items} currency={ctx.settings.currency} />
                </CardContent>
              </Card>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
