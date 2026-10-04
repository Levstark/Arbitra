import { MARKETPLACE_LABELS as LABELS } from "@/lib/domain/settings";
import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { getUserContext, providersFor } from "@/lib/services/settings-service";
import { listScans } from "@/lib/services/scan-service";
import { PageHeader } from "@/components/common/page-header";
import { DiscoverForm } from "@/components/discover/discover-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";
export const metadata = { title: "Discover" };


export default async function DiscoverPage() {
  const user = await requireUser();
  const ctx = await getUserContext(user.id);
  let categories: Array<{ id: string; name: string }> = [];
  let categoryError: string | null = null;
  try {
    const p = providersFor(ctx);
    categories = (await p.marketplace.listCategories?.()) ?? [];
  } catch (err) {
    categoryError = err instanceof Error ? err.message : "Couldn't load categories";
  }
  const scans = (await listScans(user.id)).filter((s) => s.type === "discover").slice(0, 10);
  return (
    <div className="space-y-6">
      <PageHeader title="Discover" description="Scan a category or keyword for products with sustainable demand and beatable competition." />
      {categoryError ? <p className="text-sm text-warn">{categoryError} — you can still search by keyword.</p> : null}
      <DiscoverForm
        categories={categories}
        marketplaceLabel={LABELS[ctx.settings.ebayMarketplace] ?? ctx.settings.ebayMarketplace}
        defaults={{ minSales: ctx.settings.minSales, minPrice: ctx.settings.minSellingPrice, period: ctx.settings.salesPeriodDays }}
      />
      {scans.length ? (
        <Card>
          <CardHeader>
            <CardTitle>Previous discoveries</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="divide-y">
              {scans.map((s) => (
                <Link key={s.id} href={`/scanner/${s.id}`} className="flex items-center gap-3 py-2.5 hover:bg-muted/30">
                  <span className="min-w-0 flex-1 truncate text-sm">{s.name}</span>
                  <span className="text-xs text-muted-foreground">{s.strongFound} strong</span>
                  <Badge variant={s.status === "completed" ? "good" : s.status === "failed" ? "bad" : "info"}>{s.status}</Badge>
                </Link>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
