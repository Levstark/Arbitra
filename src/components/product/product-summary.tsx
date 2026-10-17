import Link from "next/link";
import { ArrowRight, CheckCircle2, Circle, CircleDashed, Scale } from "lucide-react";
import type { ProductBrief } from "@/lib/analyst/brief";
import { DECISION_TONE, STRENGTH_TONE } from "@/lib/analyst/decision";
import type { ProductSummary, ProgressStep, SummaryTile, TileTone } from "@/lib/market/summary";
import { PERIOD_LABELS, PERIOD_LONG, PERIODS } from "@/lib/market/types";
import { PolicyInfo } from "@/components/system/policy-info";
import { Chip, VerdictChip } from "@/components/system/verdict";
import { cn } from "@/lib/utils";

const TILE_TEXT: Record<TileTone, string> = { good: "text-good", info: "text-info", warn: "text-warn", bad: "text-bad", muted: "text-muted-foreground" };

function Tile({ t }: { t: SummaryTile }) {
  return (
    <div className="surface-panel min-w-0 rounded-lg px-3 py-2.5" data-testid={`tile-${t.key}`} data-state={t.state}>
      <p className="label-caps truncate text-[10px]">{t.label}</p>
      <p className={cn("mt-1 font-mono leading-tight font-semibold break-words", t.state === "gap" ? "text-[12.5px] tracking-[0.02em]" : "text-[17px] tabular-nums", TILE_TEXT[t.tone])} data-testid={`tile-${t.key}-value`}>
        {t.value}
      </p>
      <p className="mt-1 line-clamp-3 text-[11px] leading-snug text-muted-foreground">{t.detail}</p>
    </div>
  );
}

function Progress({ steps }: { steps: ProgressStep[] }) {
  const done = steps.filter((s) => s.status === "done").length;
  return (
    <section aria-label="Evidence progress" className="surface-panel rounded-lg px-4 py-3" data-testid="evidence-progress">
      <h2 className="label-caps mb-2 flex items-center justify-between gap-2 text-core">
        Evidence progress <span className="font-mono text-[11px] text-muted-foreground normal-case">{done} of {steps.length} complete</span>
      </h2>
      <ol className="grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-5">
        {steps.map((s) => (
          <li key={s.key} className="flex min-w-0 gap-2" data-testid={`progress-${s.key}`} data-status={s.status}>
            {s.status === "done" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-good" aria-label="Complete" /> : s.status === "partial" ? <CircleDashed className="mt-0.5 size-4 shrink-0 text-warn" aria-label="Partly there" /> : <Circle className="mt-0.5 size-4 shrink-0 text-subtle" aria-label="Not yet" />}
            <span className="min-w-0">
              <span className="block font-mono text-[11px] font-semibold tracking-[0.06em] uppercase">{s.label}</span>
              <span className="block text-[11px] leading-snug text-muted-foreground">{s.detail}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * ADHD-first top of the product page: the ONE decision, eight tiles for the chosen period,
 * WHY (≤ 4 lines), WHAT TO DO NEXT (≤ 3 actions), evidence progress and — when it applies — a
 * small "Marketplace policy ⓘ" control. Everything else lives under Advanced details.
 */
export function ProductSummaryView({ productId, brief, summary, policyNote }: { productId: string; brief: Pick<ProductBrief, "decision" | "decisionLabel" | "headline" | "decisionMeaning" | "strength" | "strengthLabel">; summary: ProductSummary; policyNote: string | null }) {
  return (
    <div className="space-y-3" data-testid="product-summary">
      <section aria-label="Verdict" className={cn("surface-panel hud-corners relative overflow-hidden rounded-lg px-4 py-4 sm:px-5", "before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px", brief.decision === "SELL" ? "before:bg-good" : brief.decision === "AVOID" ? "before:bg-bad" : brief.decision === "WATCH" ? "before:bg-info" : "before:bg-warn")}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="label-caps mr-1">Verdict</span>
          <VerdictChip verdict={brief.decisionLabel} tone={DECISION_TONE[brief.decision]} size="lg" data-testid="summary-decision" />
          <Chip tone={STRENGTH_TONE[brief.strength]} className="font-mono text-[11px] tracking-[0.04em] uppercase" data-testid="summary-strength">
            <Scale className="size-3" aria-hidden /> {brief.strengthLabel}
          </Chip>
        </div>
        <p className="mt-2.5 max-w-3xl text-[15px] leading-snug font-medium text-balance" data-testid="summary-headline">
          {brief.headline}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">{brief.decisionMeaning}</p>
      </section>

      <section aria-label="Market snapshot" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <nav aria-label="Time period" className="inline-flex rounded-md border border-border bg-surface-1 p-0.5" data-testid="period-selector">
            {PERIODS.map((p) => {
              const on = p === summary.period;
              return (
                <Link
                  key={p}
                  href={p === "30d" ? `/products/${productId}` : `/products/${productId}?period=${p}`}
                  scroll={false}
                  replace
                  aria-current={on ? "true" : undefined}
                  aria-label={`${PERIOD_LABELS[p]} — ${PERIOD_LONG[p]}`}
                  data-testid={`period-${p}`}
                  className={cn("inline-flex min-h-9 min-w-11 items-center justify-center rounded-[5px] px-2.5 font-mono text-xs font-semibold tracking-[0.06em] pointer-coarse:min-h-11", on ? "bg-core/15 text-foreground ring-1 ring-core/60 ring-inset" : "text-muted-foreground hover:bg-surface-2 hover:text-foreground")}
                >
                  {PERIOD_LABELS[p]}
                </Link>
              );
            })}
          </nav>
          <p className="max-w-md text-[11px] leading-snug text-muted-foreground" data-testid="period-note">
            {summary.periodNote}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" data-testid="summary-tiles">
          {summary.tiles.map((t) => (
            <Tile key={t.key} t={t} />
          ))}
        </div>
      </section>

      <div className="grid gap-3 md:grid-cols-2">
        <section aria-label="Why" className="surface-panel min-w-0 rounded-lg px-4 py-3" data-testid="summary-why">
          <h2 className="label-caps mb-2 text-core">Why</h2>
          <ul className="space-y-1.5 text-sm leading-snug">
            {summary.why.map((t) => (
              <li key={t} className="flex gap-2">
                <span className="mt-[7px] size-1 shrink-0 rounded-full bg-core" aria-hidden />
                <span className="min-w-0 break-words">{t}</span>
              </li>
            ))}
          </ul>
        </section>
        <section aria-label="What to do next" className="surface-panel min-w-0 rounded-lg px-4 py-3" data-testid="summary-next">
          <h2 className="label-caps mb-2 text-core">What to do next</h2>
          {summary.next.length ? (
            <ol className="space-y-2 text-sm">
              {summary.next.map((a, i) => (
                <li key={a.label} className="flex gap-2.5">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-core/40 font-mono text-[10.5px] text-core">{i + 1}</span>
                  <span className="min-w-0">
                    {a.href ? (
                      <Link href={a.href} className="inline-flex min-h-6 items-center gap-1 font-medium text-core underline-offset-2 hover:underline">
                        {a.label} <ArrowRight className="size-3" aria-hidden />
                      </Link>
                    ) : (
                      <span className="font-medium">{a.label}</span>
                    )}
                    {a.why ? <span className="block text-xs leading-snug text-muted-foreground">{a.why}</span> : null}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <CheckCircle2 className="size-4 text-good" aria-hidden /> Nothing critical is missing.
            </p>
          )}
          {policyNote ? <PolicyInfo note={policyNote} className="mt-2 border-t border-border/60 pt-1.5" /> : null}
        </section>
      </div>

      <Progress steps={summary.progress} />
    </div>
  );
}
