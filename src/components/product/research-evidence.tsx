import Link from "next/link";
import { CheckCircle2, Circle, CircleDashed, CircleDot } from "lucide-react";
import type { ResearchPlan } from "@/lib/market/orchestrator";
import { Panel } from "@/components/system/panel";
import { cn } from "@/lib/utils";

const STATUS_ICON = { have: CheckCircle2, partial: CircleDashed, missing: Circle, optional: CircleDot } as const;
const STATUS_TONE = { have: "text-good", partial: "text-warn", missing: "text-subtle", optional: "text-muted-foreground" } as const;
const COVERAGE_TONE = { GOOD: "text-good", FAIR: "text-info", LIMITED: "text-warn", NONE: "text-muted-foreground" } as const;

function age(at: string, now: Date): string {
  const d = Math.floor((now.getTime() - Date.parse(at)) / 86_400_000);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
}

/**
 * Advanced details → Market research: what Arbitra has for each source (with its age), market
 * coverage (counts, not certainty), the observed sell-through ratio and the optional import tools.
 */
export function ResearchEvidenceList({ plan, productId, productResearchAvailable, now }: { plan: ResearchPlan; productId: string; productResearchAvailable: boolean; now: Date }) {
  const r = plan.research;
  const st = r.observedSellThrough;
  return (
    <Panel label="Market research" title="Evidence Arbitra has for this product" id="research-evidence" className="scroll-mt-28" data-testid="research-evidence">
      <div className="grid gap-5 md:grid-cols-2">
        <section aria-label="Evidence by source">
          <ul className="space-y-2.5 text-sm">
            {plan.evidence.map((e) => {
              const Icon = STATUS_ICON[e.status];
              return (
                <li key={e.key} className="flex gap-2.5" data-testid={`evidence-${e.key}`} data-status={e.status}>
                  <Icon className={cn("mt-0.5 size-4 shrink-0", STATUS_TONE[e.status])} aria-label={e.status} />
                  <span className="min-w-0">
                    <span className="block font-medium">
                      {e.label}
                      {e.freshness?.at ? <span className="ml-2 font-mono text-[10.5px] font-normal text-muted-foreground">{e.freshness.label} · {age(e.freshness.at, now)}</span> : null}
                    </span>
                    <span className="block text-xs leading-snug text-muted-foreground">{e.detail}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
        <section aria-label="Coverage" className="space-y-3 text-sm">
          <div data-testid="market-coverage">
            <h3 className="label-caps mb-1">Market coverage</h3>
            <p className={cn("font-mono text-base font-semibold", COVERAGE_TONE[plan.coverage.level])}>{plan.coverage.level === "NONE" ? "NO CAPTURES YET" : plan.coverage.level}</p>
            <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
              {plan.coverage.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
            <p className="mt-1 text-[11px] text-muted-foreground">A sample of public eBay pages you captured — not complete eBay sales data.</p>
          </div>
          <div data-testid="observed-sell-through">
            <h3 className="label-caps mb-1">{st.label}</h3>
            <p className="font-mono text-base font-semibold">{st.percent === null ? "Not enough evidence yet" : `${st.percent}%`}</p>
            <p className="text-[11px] leading-snug text-muted-foreground">{st.explanation}</p>
          </div>
          {r.limitations.length ? (
            <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-muted-foreground">
              {r.limitations.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          ) : null}
          <div className="border-t border-border/60 pt-2" data-testid="advanced-data">
            <h3 className="label-caps mb-1">Advanced data</h3>
            <ul className="space-y-0.5 text-xs">
              <li>
                <Link className="inline-flex min-h-9 items-center text-core underline-offset-2 hover:underline" href={`/companion?product=${productId}&market=1`}>
                  Capture eBay pages with the Companion (step by step)
                </Link>
              </li>
              <li>
                <Link className="inline-flex min-h-9 items-center text-core underline-offset-2 hover:underline" href="/data?tab=research">
                  Import official research data (eBay Product Research){productResearchAvailable ? "" : " — if you get access"}
                </Link>
              </li>
              <li>
                <Link className="inline-flex min-h-9 items-center text-core underline-offset-2 hover:underline" href="/data">
                  Import Seller Hub orders, CSV or XLSX files
                </Link>
              </li>
            </ul>
          </div>
        </section>
      </div>
    </Panel>
  );
}
