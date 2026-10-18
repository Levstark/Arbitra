import Link from "next/link";
import { Suspense } from "react";
import { ArrowRight, ListPlus, Radar, TriangleAlert, Zap } from "lucide-react";
import { DECISION_LABELS, DECISION_TONE, decisionFromVerdict, type Decision } from "@/lib/analyst/decision";
import { OPPORTUNITY_LABELS, OPPORTUNITY_TONE } from "@/lib/opportunity/labels";
import { radarSummary } from "@/lib/services/opportunity/radar-service";
import { getCommandMarket, type CommandCenter } from "@/lib/services/command/command-center-service";
import { VerdictChip } from "@/components/system/verdict";
import { Button } from "@/components/ui/button";
import { MarketState } from "./modules";
import { LoadingRows } from "@/components/system/loading-rows";

export { LoadingRows };

/**
 * TODAY'S PRIORITIES — the first thing on the Command Center: what Arbitra thinks across the
 * portfolio (decision counts), what to open next (new opportunities, products needing
 * attention, recent market changes) and which products are ready to list. Slow parts stream in
 * their own boundary so this section never waits for them.
 */

const ORDER: Decision[] = ["SELL", "WATCH", "AVOID", "RESEARCH_REQUIRED"];

export function TodaysPriorities({ cc, userId, now }: { cc: CommandCenter; userId: string; now: Date }) {
  const decisionOf = (productId: string, verdict: Parameters<typeof decisionFromVerdict>[0]) => cc.decisions[productId]?.decision ?? decisionFromVerdict(verdict);
  const counts = Object.fromEntries(ORDER.map((d) => [d, 0])) as Record<Decision, number>;
  for (const p of cc.radar) counts[decisionOf(p.productId, p.verdict)]++;
  const reasonFor = new Map(cc.risk.flagged.map((f) => [f.productId, f.reason]));
  const attention = cc.radar
    .map((p) => ({ ...p, decision: decisionOf(p.productId, p.verdict) }))
    .filter((p) => p.decision === "AVOID" || p.decision === "RESEARCH_REQUIRED")
    // AVOID first (a decision), then the ones missing evidence
    .sort((a, b) => Number(b.decision === "AVOID") - Number(a.decision === "AVOID"));
  const ready = cc.radar.filter((p) => decisionOf(p.productId, p.verdict) === "SELL");
  const changes = cc.signals.recent.slice(0, 3);
  const researched = cc.radar.length;

  return (
    <section className="surface-panel space-y-4 rounded-lg p-4" aria-labelledby="today-heading" data-testid="todays-priorities">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="today-heading" className="label-caps text-core">
          Today’s priorities
        </h2>
        <p className="text-xs text-muted-foreground">
          {researched ? (
            <>
              Decisions across <b className="text-foreground tabular">{researched}</b> researched product{researched === 1 ? "" : "s"}
              {cc.portfolio.products > researched ? ` (the ${researched} most recent of ${cc.portfolio.products})` : ""}
            </>
          ) : (
            "No researched products yet"
          )}
        </p>
      </div>

      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="portfolio-decisions" aria-label="Decisions across your products">
        {ORDER.map((d) => (
          <li key={d} className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-md border border-border bg-surface-1 px-3 py-2">
            <VerdictChip verdict={DECISION_LABELS[d]} tone={DECISION_TONE[d]} />
            <b className="font-mono text-xl tabular" data-testid={`decision-count-${d}`}>
              {counts[d]}
            </b>
          </li>
        ))}
      </ul>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-2" aria-labelledby="today-opportunities">
          <h3 id="today-opportunities" className="flex items-center gap-2 text-sm font-semibold">
            <Radar className="size-4 text-core" aria-hidden /> Today’s opportunities
          </h3>
          <TodaysOpportunities userId={userId} now={now} />
        </div>

        <div className="min-w-0 space-y-2" aria-labelledby="today-attention">
          <h3 id="today-attention" className="flex items-center gap-2 text-sm font-semibold">
            <TriangleAlert className="size-4 text-warn" aria-hidden /> Products needing attention <span className="font-mono text-xs text-muted-foreground tabular">{attention.length}</span>
          </h3>
          {attention.length ? (
            <ul className="divide-y divide-border/60" data-testid="attention-list">
              {attention.slice(0, 4).map((p) => (
                <li key={p.productId}>
                  <Link href={`/products/${p.productId}`} className="flex min-h-11 items-center gap-2 py-1.5 hover:bg-surface-2/50">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{p.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">{p.decision === "AVOID" ? reasonFor.get(p.productId) || "Open to see why" : p.soldData ? `Needs more research · demand from ${p.demandBasis}` : "Needs research · no sold data yet"}</span>
                    </span>
                    <VerdictChip verdict={DECISION_LABELS[p.decision]} tone={DECISION_TONE[p.decision]} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">No researched product has an AVOID decision or needs more research.</p>
          )}
          {attention.length > 4 ? (
            <Link href="/history" className="inline-flex min-h-11 items-center gap-1 text-xs text-core hover:underline">
              {attention.length - 4} more in History <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          ) : null}
        </div>

        <div className="min-w-0 space-y-2" aria-labelledby="today-changes">
          <h3 id="today-changes" className="flex items-center gap-2 text-sm font-semibold">
            <Zap className="size-4 text-info" aria-hidden /> Recent market changes
          </h3>
          {changes.length ? (
            <ul className="divide-y divide-border/60" data-testid="recent-changes">
              {changes.map((s) => (
                <li key={s.key}>
                  <Link href={`/products/${s.productId}`} className="flex min-h-11 flex-col justify-center py-1.5 hover:bg-surface-2/50">
                    <span className="truncate text-sm">{s.title}</span>
                    <span className="truncate text-xs text-muted-foreground">{s.productTitle}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">No changes between observations in the last 30 days. Changes appear when you refresh a product or capture it again.</p>
          )}
          <Link href="/signals" className="inline-flex min-h-11 items-center gap-1 text-xs text-core hover:underline">
            All market changes <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </div>
      </div>

      <div className="space-y-2 border-t border-border/70 pt-3" aria-labelledby="today-listing">
        <h3 id="today-listing" className="flex items-center gap-2 text-sm font-semibold">
          <ListPlus className="size-4 text-good" aria-hidden /> Listing actions
        </h3>
        {ready.length ? (
          <ul className="flex flex-wrap gap-2" data-testid="listing-actions">
            {ready.slice(0, 3).map((p) => (
              <li key={p.productId} className="min-w-0">
                <Button asChild size="sm" variant="outline" className="max-w-full">
                  <Link href={`/studio/listing?product=${p.productId}`}>
                    <span className="truncate">Create listing · {p.title}</span>
                  </Link>
                </Button>
              </li>
            ))}
            {ready.length > 1 ? (
              <li>
                <Button asChild size="sm">
                  <Link href={`/studio/bulk?${ready.slice(0, 25).map((p) => `product=${encodeURIComponent(p.productId)}`).join("&")}`}>List all {ready.length} SELL products</Link>
                </Button>
              </li>
            ) : null}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">No product has a SELL decision yet — listings start from a SELL decision, so nothing is ready to list.</p>
        )}
      </div>
    </section>
  );
}

/** Top new finds from the Opportunity Radar, strongest first (streams in after the page). */
async function TodaysOpportunitiesList({ userId, now }: { userId: string; now: Date }) {
  const summary = await radarSummary(userId, { now, limit: 3 }).catch((err) => {
    console.warn(JSON.stringify({ event: "command-radar-failed", error: err instanceof Error ? err.message : String(err) }));
    return null;
  });
  if (!summary) return <p className="text-xs text-muted-foreground">The Opportunity Radar could not be loaded just now. <Link href="/discover" className="text-core underline">Open it</Link> to try again.</p>;
  const top = summary.top.filter((c) => c.label !== "REJECTED");
  return (
    <>
      {top.length ? (
        <ul className="divide-y divide-border/60" data-testid="today-opportunities">
          {top.map((c) => (
            <li key={c.id}>
              <Link href={c.href ?? `/discover#${encodeURIComponent(c.id)}`} className="flex min-h-11 items-center gap-2 py-1.5 hover:bg-surface-2/50">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{c.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{c.why[0] ?? "Open to see why"}</span>
                </span>
                <VerdictChip verdict={OPPORTUNITY_LABELS[c.label]} tone={OPPORTUNITY_TONE[c.label]} />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">No new opportunities yet. Save an eBay sold search, a seller’s sold items or an Amazon Best Sellers list with the Companion and the Radar ranks what it finds.</p>
      )}
      <Link href="/discover" className="inline-flex min-h-11 items-center gap-1 text-xs text-core hover:underline">
        Open Opportunity Radar
        <span className="text-muted-foreground"> · {summary.counts.STRONG_OPPORTUNITY + summary.counts.PROMISING + summary.counts.WATCH + summary.counts.NEEDS_RESEARCH} to review</span>
        <ArrowRight className="size-3.5" aria-hidden />
      </Link>
    </>
  );
}


export function TodaysOpportunities({ userId, now }: { userId: string; now: Date }) {
  return (
    <Suspense fallback={<LoadingRows rows={3} label="Ranking opportunities…" />}>
      <TodaysOpportunitiesList userId={userId} now={now} />
    </Suspense>
  );
}

/** Market Pulse over the user's products — streamed in its own boundary. */
export async function MarketStateStream({ userId, now }: { userId: string; now: Date }) {
  const market = await getCommandMarket(userId, { now }).catch((err) => {
    console.warn(JSON.stringify({ event: "command-market-failed", error: err instanceof Error ? err.message : String(err) }));
    return null;
  });
  if (!market) return <p className="text-sm text-muted-foreground">Market Pulse could not be loaded just now. <Link href="/pulse" className="text-core underline">Open Market Pulse</Link>.</p>;
  return <MarketState market={market} />;
}
