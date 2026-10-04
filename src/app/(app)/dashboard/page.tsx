import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Bookmark, Gauge, PackageSearch, Percent, Radar, ScanSearch, Store, Trophy, Users } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { getDashboard } from "@/lib/services/reports-service";
import { getUserContext } from "@/lib/services/settings-service";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { StatCard } from "@/components/metrics/stat-card";
import { EmptyState } from "@/components/common/empty-state";
import { ProductCard } from "@/components/product/product-card";
import { VerdictBadge } from "@/components/metrics/verdict-badge";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dashboard" };

const STATUS_VARIANT: Record<string, "good" | "info" | "bad" | "muted" | "warn"> = { completed: "good", running: "info", queued: "info", failed: "bad", cancelled: "muted" };

export default async function DashboardPage() {
  const user = await requireUser();
  const [data, ctx] = await Promise.all([getDashboard(user.id), getUserContext(user.id)]);
  const cur = ctx.settings.currency;
  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">Welcome back{user.displayName ? `, ${user.displayName}` : ""}</h1>
          <p className="text-sm text-muted-foreground">Find products with real demand, beatable competition and a margin worth your time.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild className="font-semibold">
            <Link href="/analyse">
              <ScanSearch /> Analyse Product
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/scanner">
              <Radar /> Run Product Scanner
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/competitors">
              <Users /> Competitor Research
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/watchlist">
              <Bookmark /> My Watchlist
            </Link>
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard label="Products analysed" value={data.stats.productsAnalysed} icon={PackageSearch} />
        <StatCard label="Strong opportunities" value={data.stats.strongOpportunities} sub="Excellent or Strong verdict" icon={Trophy} />
        <StatCard label="Products watched" value={data.stats.watched} icon={Bookmark} />
        <StatCard label="Average est. margin" value={data.stats.averageMargin === null ? "—" : `${data.stats.averageMargin}%`} sub="Latest analysis per product" icon={Percent} />
        <StatCard label="Searches & scans this month" value={data.stats.usageThisMonth} icon={Gauge} />
      </div>

      {data.recent.length === 0 ? (
        <EmptyState
          icon={ScanSearch}
          title="No products analysed yet"
          description="Paste an Amazon product link to see matching eBay listings, demand, competition and estimated profit in one view."
          action={
            <Button asChild>
              <Link href="/analyse">Analyse your first product</Link>
            </Button>
          }
        />
      ) : (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Recently discovered products</h2>
            <Link href="/history" className="text-xs text-muted-foreground hover:text-foreground">
              View history →
            </Link>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {data.recent.map((a) => (
              <ProductCard key={a.analysisId} item={a} currency={cur} />
            ))}
          </div>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Opportunity changes</CardTitle>
            <CardDescription>Products whose score moved since their previous analysis.</CardDescription>
          </CardHeader>
          <CardContent>
            {data.changes.length ? (
              <div className="divide-y">
                {data.changes.map((c) => (
                  <Link key={c.analysisId} href={`/products/${c.productId}`} className="flex items-center gap-3 py-2.5 hover:bg-muted/30">
                    <span className="min-w-0 flex-1 truncate text-sm">{c.title}</span>
                    <span className="text-xs text-muted-foreground tabular">
                      {c.previous} → <span className="font-semibold text-foreground">{c.opportunity}</span>
                    </span>
                    <Badge variant={c.delta > 0 ? "good" : "bad"} className="tabular">
                      {c.delta > 0 ? <ArrowUpRight /> : <ArrowDownRight />}
                      {c.delta > 0 ? "+" : ""}
                      {c.delta}
                    </Badge>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Refresh a product (or re-run a scan) to see how its opportunity changes over time.</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Recent scans</CardTitle>
            <CardDescription>Background scans keep running if you leave the page.</CardDescription>
          </CardHeader>
          <CardContent>
            {data.recentScans.length ? (
              <div className="divide-y">
                {data.recentScans.map((s) => (
                  <Link key={s.id} href={`/scanner/${s.id}`} className="flex items-center gap-3 py-2.5 hover:bg-muted/30">
                    <span className="min-w-0 flex-1 truncate text-sm">{s.name}</span>
                    <span className="text-xs text-muted-foreground tabular">
                      {s.processed}/{s.total} · {s.strongFound} strong
                    </span>
                    <Badge variant={STATUS_VARIANT[s.status] ?? "muted"}>{s.status}</Badge>
                  </Link>
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-start gap-3">
                <p className="text-sm text-muted-foreground">No scans yet. Scan a seller, a list of Amazon products, or a category.</p>
                <div className="flex gap-2">
                  <Button asChild size="sm" variant="outline">
                    <Link href="/scanner">
                      <Radar /> Scanner
                    </Link>
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <Link href="/sellers">
                      <Store /> Seller research
                    </Link>
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      {data.recent.some((r) => r.verdict === "INSUFFICIENT_DATA") ? (
        <p className="text-xs text-muted-foreground">
          <VerdictBadge code="INSUFFICIENT_DATA" /> means we refused to guess — usually no sold data or no close matches. Competition and profit are still shown on the product page.
        </p>
      ) : null}
    </div>
  );
}
