import Link from "next/link";
import { Suspense } from "react";
import { LoadingRows } from "@/components/system/loading-rows";
import { Activity } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { activeFilterCount, parsePulseFilters, seasonOptions } from "@/lib/intelligence/market-pulse";
import { getMarketPulse } from "@/lib/services/intelligence/intelligence-service";
import { getUserContext } from "@/lib/services/settings-service";
import { getProductDecisions } from "@/lib/services/analyst/product-case-service";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/empty-state";
import { Button } from "@/components/ui/button";
import { DemoNotice, Note } from "@/components/intelligence/shared";
import { MarketPulseView, PulseFiltersForm } from "@/components/intelligence/pulse/market-pulse-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Market Pulse" };

export default async function MarketPulsePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const filters = parsePulseFilters(await searchParams);
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Intelligence · Market pulse"
        title="Market Pulse"
        description="What's changing across the products you research: opportunities, momentum, cooling competition, margin moves and threats — built only from Arbitra's own stored analyses and observations."
      />
      {/* the pulse reads every stored observation: it streams in under the header */}
      <Suspense fallback={<LoadingRows rows={5} label="Reading your stored observations…" />}>
        <PulseBody userId={user.id} filters={filters} />
      </Suspense>
    </div>
  );
}

async function PulseBody({ userId, filters }: { userId: string; filters: ReturnType<typeof parsePulseFilters> }) {
  const [{ pulse, anyDemo }, ctx] = await Promise.all([getMarketPulse(userId, filters), getUserContext(userId)]);
  // every entry shows the product's current decision — the same one its product page shows
  const ids = Object.values(pulse.sections).flatMap((entries) => entries.map((e) => e.item.productId));
  const decisions = Object.fromEntries([...(await getProductDecisions(userId, ids).catch(() => new Map()))].map(([id, d]) => [id, { decision: d.decision, strength: d.strength }]));
  return (
    <>
      {pulse.total === 0 ? (
        <EmptyState
          icon={Activity}
          title="No researched products yet"
          description="Market Pulse summarises the products you analyse. Analyse a few products — and re-analyse them over time — to see signals and momentum here."
          action={
            <Button asChild>
              <Link href="/analyse">Analyse a product</Link>
            </Button>
          }
        />
      ) : (
        <>
          <DemoNotice show={anyDemo} />
          <Note>
            Sections are rule-based (each entry says why it&apos;s there). Signals only come from comparing stored observations of the same product, so a product needs at least two analyses before it can show momentum or a change. Items without data for a filter you set are hidden — missing data is never treated as zero.
          </Note>
          <PulseFiltersForm filters={filters} categories={pulse.categories} marketplaces={pulse.marketplaces} seasons={seasonOptions(pulse.seasons)} />
          <p className="text-xs text-muted-foreground">
            Showing {pulse.shown} of {pulse.total} researched product{pulse.total === 1 ? "" : "s"}
            {activeFilterCount(filters) ? ` (${activeFilterCount(filters)} filter${activeFilterCount(filters) === 1 ? "" : "s"} applied)` : ""}.
          </p>
          <MarketPulseView pulse={pulse} currency={ctx.settings.currency} decisions={decisions} />
        </>
      )}
    </>
  );
}
