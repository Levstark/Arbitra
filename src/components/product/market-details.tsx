import Link from "next/link";
import type { MarketIntelligence } from "@/lib/market/intelligence";
import type { MarketRank } from "@/lib/market/ranking";
import { COMPETITION_LABELS, EVIDENCE_LABELS, GAP_LABELS, PERIOD_LABELS, PERIODS, SCOPE_LABELS, TREND_ARROWS, type Period } from "@/lib/market/types";
import { PATTERN_LABELS, demandText, trendText } from "@/lib/market/velocity";
import { Panel } from "@/components/system/panel";
import { cn } from "@/lib/utils";

const money = (n: number | null, cur: string) => (n === null ? null : `${cur === "GBP" ? "£" : `${cur} `}${n.toFixed(2)}`);

/**
 * Every period side by side, with how much of each window your captures actually cover, the
 * data-quality fixes applied, identity-match counts, seasonality, confidence reasons and rank.
 * Nothing here is estimated: a window without evidence says which evidence it needs.
 */
export function MarketDetails({ productId, intel, rank, period, currency }: { productId: string; intel: MarketIntelligence; rank: Record<Period, MarketRank>; period: Period; currency: string }) {
  const c = intel.counts;
  return (
    <Panel label="eBay market" title="Every period" id="market-details" className="scroll-mt-28" data-testid="market-details">
      <p className="mb-3 text-xs text-muted-foreground">From the public eBay results pages you captured. Only EXACT and STRONG matches count as this product; similar items, parts and multipacks never do.</p>
      {/* a focusable scroll region on narrow screens (the page itself never scrolls sideways) */}
      <div className="-mx-1 overflow-x-auto px-1 focus-visible:outline-2 focus-visible:outline-core" tabIndex={0} role="region" aria-label="Market figures per period (scrolls sideways on small screens)">
        <table className="w-full min-w-[640px] text-left text-xs">
          <caption className="sr-only">Market figures per period</caption>
          <thead className="label-caps text-[10px]">
            <tr className="border-b border-border/70">
              <th scope="col" className="py-1.5 pr-2 font-normal">Period</th>
              <th scope="col" className="py-1.5 pr-2 font-normal">Demand</th>
              <th scope="col" className="py-1.5 pr-2 font-normal">Matched sales</th>
              <th scope="col" className="py-1.5 pr-2 font-normal">Days covered</th>
              <th scope="col" className="py-1.5 pr-2 font-normal">Trend</th>
              <th scope="col" className="py-1.5 pr-2 font-normal">Typical price</th>
              <th scope="col" className="py-1.5 pr-2 font-normal">Competition</th>
              <th scope="col" className="py-1.5 font-normal">Rank</th>
            </tr>
          </thead>
          <tbody>
            {PERIODS.map((p) => {
              const pv = intel.periods[p];
              const v = pv.velocity;
              const r = rank[p];
              return (
                <tr key={p} className={cn("border-b border-border/40 align-top last:border-0", p === period && "bg-core/[0.06]")} data-testid={`market-row-${p}`}>
                  <th scope="row" className="py-1.5 pr-2 font-mono font-semibold">{PERIOD_LABELS[p]}</th>
                  <td className="py-1.5 pr-2">
                    <span className="font-mono font-medium">{demandText(v)}</span>
                    {v.ratePer30 !== null ? <span className="block text-[11px] text-muted-foreground">{v.atLeast ? "≥" : "≈"} {v.ratePer30} / 30 days{v.scope && v.scope !== "product" ? ` · ${SCOPE_LABELS[v.scope]}` : ""}</span> : null}
                  </td>
                  <td className="py-1.5 pr-2 font-mono tabular-nums">{v.scope === "product" || v.soldCount ? v.soldCount : "—"}</td>
                  <td className="py-1.5 pr-2 font-mono tabular-nums">
                    {Math.round(v.coveredDays)} / {v.days}
                  </td>
                  <td className="py-1.5 pr-2 font-mono">{v.trend ? `${TREND_ARROWS[v.trend]} ${trendText(v)}` : trendText(v)}</td>
                  <td className="py-1.5 pr-2 font-mono tabular-nums">
                    {pv.price.medianTotal !== null ? (
                      <>
                        {money(pv.price.medianTotal, currency)}
                        <span className="block text-[11px] font-sans text-muted-foreground">{pv.price.basis === "sold" ? `sold · ${pv.price.n}` : `asking · ${pv.price.n}`}</span>
                      </>
                    ) : (
                      GAP_LABELS.NEEDS_MARKET_DATA
                    )}
                  </td>
                  <td className="py-1.5 pr-2 font-mono">{pv.competition.level ? `${COMPETITION_LABELS[pv.competition.level]}${pv.competition.sellers !== null ? ` · ${pv.competition.sellers}` : ""}` : GAP_LABELS[pv.competition.gap ?? "NEEDS_MARKET_DATA"]}</td>
                  <td className="py-1.5 font-mono">{r.status === "RANKED" ? `Top ${r.topPct}%` : r.status === "NOT_ENOUGH_COMPARABLES" ? "Not enough comparables" : GAP_LABELS.NEEDS_MARKET_DATA}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-4 grid gap-4 text-xs md:grid-cols-2">
        <section aria-label="What was captured">
          <h3 className="label-caps mb-1.5">What was captured</h3>
          {c.captures ? (
            <ul className="space-y-1 text-muted-foreground">
              <li>
                {c.captures} capture{c.captures === 1 ? "" : "s"} on {c.captureDays} day{c.captureDays === 1 ? "" : "s"} · {c.rows} result rows
              </li>
              <li>
                <span className="text-foreground">{c.sameProductRows}</span> matched as this product (EXACT / STRONG) · {c.possibleMatches} possible (not counted)
              </li>
              <li>
                {c.sales} matched sales · {c.listings} matched active listings
              </li>
              {intel.sampleCaptures ? <li>{intel.sampleCaptures} capture{intel.sampleCaptures === 1 ? " was" : "s were"} a partial page — sales from {intel.sampleCaptures === 1 ? "it" : "them"} count as a minimum only.</li> : null}
              {intel.latestObservedAt ? <li>Latest capture {new Date(intel.latestObservedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</li> : null}
            </ul>
          ) : (
            <p className="text-muted-foreground">
              {GAP_LABELS.WAITING_FOR_MARKET_DATA} —{" "}
              <Link className="text-core underline-offset-2 hover:underline" href={`/companion?product=${productId}&market=1`}>
                capture this product&apos;s eBay sold results
              </Link>
              .
            </p>
          )}
        </section>

        <section aria-label="Confidence">
          <h3 className="label-caps mb-1.5">
            Market evidence: {EVIDENCE_LABELS[intel.confidence.level]} ({intel.confidence.score}/100)
          </h3>
          <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
            {intel.confidence.reasons.slice(0, 5).map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </section>

        <section aria-label="Seasonality and patterns">
          <h3 className="label-caps mb-1.5">Seasonality</h3>
          <p className="font-mono font-medium">{intel.seasonality.label}</p>
          <p className="text-muted-foreground">{intel.seasonality.detail}</p>
          {intel.velocity.patterns.length ? <p className="mt-1 text-muted-foreground">Patterns: {intel.velocity.patterns.map((p) => PATTERN_LABELS[p]).join(" · ")}</p> : null}
          {intel.contradiction ? <p className="mt-1 text-warn">Evidence disagrees: {intel.contradiction}.</p> : null}
        </section>

        <section aria-label="Data quality">
          <h3 className="label-caps mb-1.5">Data quality</h3>
          {intel.issues.length ? (
            <ul className="space-y-0.5 text-muted-foreground" data-testid="market-quality">
              {intel.issues.map((i) => (
                <li key={i.code}>
                  <span className="font-mono text-foreground">{i.count}×</span> {i.detail}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">{c.captures ? "No duplicates, foreign currency, odd dates or hidden offer prices found." : "Nothing captured yet."}</p>
          )}
          <p className="mt-1 text-muted-foreground">{rank[period].text}.</p>
        </section>
      </div>
    </Panel>
  );
}
