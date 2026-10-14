import Link from "next/link";
import { CalendarRange, PackageSearch } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { listResearchedProducts } from "@/lib/services/intelligence/product-context";
import { SEASONAL_VIEW_HORIZON_DAYS, SEASONAL_VIEW_LABELS, parseSeasonalView, productSeasonality, seasonalWindows, type SeasonalWindow } from "@/lib/intelligence/seasonal";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/empty-state";
import { DemoNotice, Note } from "@/components/intelligence/shared";
import { SeasonalProductsCard, SeasonalViewTabs, SeasonalWindowCard, type SeasonalProductHit } from "@/components/intelligence/seasonal/seasonal-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Seasonal Intelligence" };

const windowKey = (w: Pick<SeasonalWindow, "eventId" | "peak">) => `${w.eventId}-${w.peak}`;
const anchorFor = (w: Pick<SeasonalWindow, "eventId" | "peak">) => `season-${windowKey(w)}`;

export default async function SeasonalPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const user = await requireUser();
  const { view: rawView } = await searchParams;
  const view = parseSeasonalView(rawView);
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const windows = seasonalWindows(now, view);
  const products = await listResearchedProducts(user.id);

  // Which of the user's researched products fit each window in this view (keyword relevance, not demand).
  const horizon = SEASONAL_VIEW_HORIZON_DAYS[view];
  const visible = new Set(windows.map(windowKey));
  const hitsByWindow = new Map<string, SeasonalProductHit[]>();
  for (const p of products) {
    for (const m of productSeasonality({ title: p.title, category: p.category }, now, horizon)) {
      const key = windowKey(m);
      if (!visible.has(key)) continue;
      const list = hitsByWindow.get(key) ?? [];
      list.push({ productId: p.productId, title: p.title, isDemo: p.isDemo, relevance: m.relevance, matchedTerms: m.matchedTerms });
      hitsByWindow.set(key, list);
    }
  }
  for (const list of hitsByWindow.values()) list.sort((a, b) => b.relevance - a.relevance || a.title.localeCompare(b.title));
  const windowsWithProducts = windows.filter((w) => (hitsByWindow.get(windowKey(w))?.length ?? 0) > 0);
  const matchedProductIds = new Set([...hitsByWindow.values()].flat().map((h) => h.productId));
  const anyDemo = [...hitsByWindow.values()].flat().some((h) => h.isDemo);
  // EVERGREEN vs SEASONAL: a product no UK event in the next year matches isn't timing-driven
  const evergreen = products.filter((p) => productSeasonality({ title: p.title, category: p.category }, now, 366).length === 0);

  const count = (pred: (w: SeasonalWindow) => boolean) => windows.filter(pred).length;
  const summary = [
    { label: "in research", n: count((w) => w.phase === "research"), variant: "info" as const },
    { label: "selling", n: count((w) => w.phase === "selling" || (w.phase === "closing" && w.lateEntryRisk !== "TOO_LATE")), variant: "good" as const },
    { label: "upcoming", n: count((w) => w.phase === "upcoming"), variant: "outline" as const },
    { label: "too late", n: count((w) => w.lateEntryRisk === "TOO_LATE"), variant: "bad" as const },
  ].filter((s) => s.n > 0);
  const asOf = now.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Intelligence · Seasonal"
        title="Seasonal Intelligence"
        description="When to research, list and stop selling around UK seasonal events — so stock is listed before buyers start looking."
      />

      <Note>Calendar-based timing guidance for UK ecommerce — research windows start before the event. These are not demand figures.</Note>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <SeasonalViewTabs view={view} />
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <span>
            {windows.length} window{windows.length === 1 ? "" : "s"} · as of {asOf}
          </span>
          {summary.map((s) => (
            <Badge key={s.label} variant={s.variant}>
              {s.n} {s.label}
            </Badge>
          ))}
        </div>
      </div>

      {windows.length === 0 ? (
        <EmptyState
          icon={CalendarRange}
          title="No seasonal windows in this view"
          description="Nothing is in its research or selling window right now. Look further ahead to see what's coming."
          action={
            view !== "NEXT_90" ? (
              <Button asChild variant="outline">
                <Link href="/seasonal?view=NEXT_90">View the next 90 days</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {windows.map((w) => (
            <SeasonalWindowCard key={windowKey(w)} w={w} currentYear={currentYear} productCount={hitsByWindow.get(windowKey(w))?.length ?? 0} productsAnchor={anchorFor(w)} />
          ))}
        </div>
      )}

      <section className="space-y-3" aria-labelledby="seasonal-products">
        <div className="space-y-1">
          <h2 id="seasonal-products" className="text-base font-semibold tracking-tight">
            Your researched products in season
          </h2>
          <p className="text-sm text-muted-foreground">
            Products you&apos;ve analysed whose title or category matches a window in the {SEASONAL_VIEW_LABELS[view].toLowerCase()} view. Fit is keyword relevance to the event, not
            demand.
          </p>
        </div>

        {products.length === 0 ? (
          <EmptyState
            icon={PackageSearch}
            title="No researched products yet"
            description="Analyse a product and it will appear here when it fits a seasonal window."
            action={
              <Button asChild>
                <Link href="/analyse">Analyse a product</Link>
              </Button>
            }
          />
        ) : windowsWithProducts.length === 0 ? (
          <EmptyState
            icon={PackageSearch}
            title="None of your researched products fit these windows"
            description={`Checked ${products.length} analysed product${products.length === 1 ? "" : "s"} against the seasonal keywords for this view. Evergreen products aren't affected by seasonal timing.`}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                {view !== "NEXT_90" ? (
                  <Button asChild variant="outline">
                    <Link href="/seasonal?view=NEXT_90">Look 90 days ahead</Link>
                  </Button>
                ) : null}
                <Button asChild>
                  <Link href="/analyse">Analyse a seasonal product</Link>
                </Button>
              </div>
            }
          />
        ) : (
          <>
            <DemoNotice show={anyDemo} />
            <p className="text-xs text-muted-foreground">
              {matchedProductIds.size} of {products.length} researched product{products.length === 1 ? "" : "s"} fit at least one window.
            </p>
            <div className="grid gap-4 lg:grid-cols-2">
              {windowsWithProducts.map((w) => (
                <SeasonalProductsCard key={windowKey(w)} id={anchorFor(w)} w={w} hits={hitsByWindow.get(windowKey(w)) ?? []} />
              ))}
            </div>
          </>
        )}
        {evergreen.length ? (
          <p className="text-xs text-muted-foreground" data-testid="seasonal-evergreen">
            <Badge variant="outline" className="mr-1.5 align-middle">EVERGREEN</Badge>
            {evergreen.length} of your researched product{evergreen.length === 1 ? "" : "s"} match{evergreen.length === 1 ? "es" : ""} no UK seasonal event in the next year, so timing isn&apos;t a factor:{" "}
            {evergreen.slice(0, 6).map((p, i) => (
              <span key={p.productId}>
                {i ? ", " : ""}
                <Link href={`/products/${p.productId}`} className="underline-offset-2 hover:underline">{p.title}</Link>
              </span>
            ))}
            {evergreen.length > 6 ? ` + ${evergreen.length - 6} more` : ""}.
          </p>
        ) : null}
      </section>
    </div>
  );
}
