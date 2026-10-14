import Link from "next/link";
import { ArrowRight, BrainCircuit, CheckCircle2, CircleDashed, CircleHelp, Database, ListChecks, Scale, ShieldAlert } from "lucide-react";
import { CERTAINTY_LABELS, type Certainty, type ProductBrief } from "@/lib/analyst/brief";
import { DECISION_TONE, STRENGTH_TONE } from "@/lib/analyst/decision";
import { formatMoney } from "@/lib/domain/format";
import { Chip, VerdictChip } from "@/components/system/verdict";
import { cn } from "@/lib/utils";

const CERTAINTY_TONE: Record<Certainty, "good" | "info" | "warn" | "muted"> = { KNOWN: "good", USER_ASSUMPTION: "info", ESTIMATE: "warn", UNKNOWN: "muted" };

function Block({ title, icon: Icon, children, testId }: { title: string; icon: typeof Database; children: React.ReactNode; testId: string }) {
  return (
    <section className="surface-panel min-w-0 rounded-lg px-4 py-3" aria-label={title} data-testid={testId}>
      <h2 className="label-caps mb-2 flex items-center gap-1.5 text-core">
        <Icon className="size-3.5" aria-hidden /> {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * The product page's first screen: one decision (SELL / WATCH / AVOID / RESEARCH REQUIRED) with
 * its evidence strength, then WHAT ARBITRA KNOWS / THINKS / WHAT IS MISSING / WHAT TO DO NEXT,
 * a ten-question checklist (collapsed) and the profit line by line with KNOWN / USER ASSUMPTION / ESTIMATE /
 * UNKNOWN on every input. Detail sections live further down the page.
 */
export function DecisionBrief({ brief, currency }: { brief: ProductBrief; currency: string }) {
  const m = (n: number | null) => (n === null ? "—" : n < 0 ? `−${formatMoney(-n, currency)}` : formatMoney(n, currency));
  const answered = brief.questions.filter((q) => q.status === "answered").length;
  const partial = brief.questions.filter((q) => q.status === "partial").length;
  const unknown = brief.questions.length - answered - partial;
  return (
    <div className="space-y-3" data-testid="decision-brief">
      <section aria-label="Decision" className={cn("surface-panel hud-corners relative overflow-hidden rounded-lg px-4 py-4 sm:px-5", "before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px", brief.decision === "SELL" ? "before:bg-good" : brief.decision === "AVOID" ? "before:bg-bad" : brief.decision === "WATCH" ? "before:bg-info" : "before:bg-warn")}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="label-caps mr-1">Decision</span>
          <VerdictChip verdict={brief.decisionLabel} tone={DECISION_TONE[brief.decision]} size="lg" data-testid="decision" />
          <Chip tone={STRENGTH_TONE[brief.strength]} className="font-mono text-[11px] tracking-[0.04em] uppercase" data-testid="evidence-strength">
            <Scale className="size-3" aria-hidden /> {brief.strengthLabel}
          </Chip>
        </div>
        <p className="mt-2.5 max-w-3xl text-[15px] leading-snug font-medium text-balance" data-testid="decision-headline">
          {brief.headline}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">{brief.decisionMeaning}</p>
        {brief.strengthReasons.length ? (
          <details className="mt-2 text-xs text-muted-foreground">
            <summary className="inline-flex min-h-8 cursor-pointer items-center text-core">Why this evidence strength?</summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {brief.strengthReasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </details>
        ) : null}
      </section>

      <div className="grid gap-3 md:grid-cols-2">
        <Block title="What Arbitra knows" icon={Database} testId="brief-knows">
          {brief.knows.length ? (
            <dl className="space-y-2 text-sm">
              {brief.knows.map((f) => (
                <div key={f.label} className="min-w-0">
                  <dt className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                    {f.label}
                    {f.contextOnly ? <Chip tone="muted" className="px-1 py-0 text-[9.5px] tracking-[0.06em] uppercase">context, not sales</Chip> : null}
                  </dt>
                  <dd className="break-words">
                    <span className="font-medium">{f.value}</span>
                    <span className="block text-[11px] leading-snug text-subtle">{f.source}</span>
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-sm text-muted-foreground">Only the product link. Nothing about its price, demand or competition is known yet.</p>
          )}
        </Block>

        <Block title="What Arbitra thinks" icon={BrainCircuit} testId="brief-thinks">
          {brief.thinks.length ? (
            <ul className="space-y-1.5 text-sm leading-snug">
              {brief.thinks.map((t) => (
                <li key={t} className="flex gap-2">
                  <span className="mt-[7px] size-1 shrink-0 rounded-full bg-core" aria-hidden />
                  <span className="min-w-0 break-words">{t}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No conclusion yet — there isn&apos;t enough evidence to reason about.</p>
          )}
        </Block>

        <Block title="What is missing" icon={CircleDashed} testId="brief-missing">
          {brief.missing.length ? (
            <ul className="space-y-2.5 text-sm">
              {brief.missing.map((g) => (
                <li key={g.key} className="min-w-0">
                  <p className="flex flex-wrap items-center gap-1.5 font-medium">
                    {g.label}
                    {g.blocking ? <Chip tone="warn" className="px-1 py-0 text-[9.5px] tracking-[0.06em] uppercase">needed to judge</Chip> : null}
                  </p>
                  <p className="text-xs leading-snug text-muted-foreground">{g.why}</p>
                  <div className="mt-1 flex flex-wrap gap-x-3">
                    {g.actions.map((a) => (
                      <Link key={a.href + a.label} href={a.href} className="inline-flex min-h-8 items-center gap-1 text-xs font-medium text-core underline-offset-2 hover:underline">
                        {a.label} <ArrowRight className="size-3" aria-hidden />
                      </Link>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <CheckCircle2 className="size-4 text-good" aria-hidden /> Nothing critical is missing.
            </p>
          )}
        </Block>

        <Block title="What to do next" icon={ArrowRight} testId="brief-next">
          <ol className="space-y-2 text-sm">
            {brief.next.map((a, i) => (
              <li key={a.label} className="flex gap-2.5">
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-core/40 font-mono text-[10.5px] text-core">{i + 1}</span>
                <span className="min-w-0">
                  {a.href ? (
                    <Link href={a.href} className="font-medium text-core underline-offset-2 hover:underline">
                      {a.label}
                    </Link>
                  ) : (
                    <span className="font-medium">{a.label}</span>
                  )}
                  {a.why ? <span className="block text-xs leading-snug text-muted-foreground">{a.why}</span> : null}
                </span>
              </li>
            ))}
          </ol>
          {brief.compliance.length ? (
            <div className="mt-3 space-y-1.5 rounded-md border border-warn/30 bg-warn/5 px-3 py-2 text-xs leading-snug" data-testid="brief-compliance">
              {brief.compliance.map((c) => (
                <p key={c} className="flex gap-2">
                  <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden /> <span>{c}</span>
                </p>
              ))}
            </div>
          ) : null}
        </Block>
      </div>

      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Block title="Profit, line by line" icon={Scale} testId="brief-profit">
          <table className="w-full text-sm">
            <caption className="sr-only">Profit per sale with how certain each input is</caption>
            <tbody>
              {brief.profit.lines.map((l) => (
                <tr key={l.label} className="border-b border-border/50 align-top last:border-0">
                  <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                    {l.label}
                    <span className="block text-[11px] leading-snug text-subtle">{l.note}</span>
                  </th>
                  <td className="py-1.5 pr-2 text-right font-mono whitespace-nowrap tabular-nums">{l.amount === null ? "—" : m(l.amount)}</td>
                  <td className="py-1.5 text-right">
                    <Chip tone={CERTAINTY_TONE[l.certainty]} className="px-1 py-0 font-mono text-[9.5px] tracking-[0.04em]">
                      {CERTAINTY_LABELS[l.certainty]}
                    </Chip>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2 border-t border-border/80 pt-2">
            <span className="text-sm font-medium">Estimated profit per sale</span>
            <span className="font-mono text-lg font-semibold tabular-nums" data-testid="brief-net-profit">
              {brief.profit.net === null ? "UNKNOWN" : m(brief.profit.net)}
              {brief.profit.marginPct !== null && brief.profit.net !== null ? <span className="ml-1.5 text-xs font-normal text-muted-foreground">{Math.round(brief.profit.marginPct)}% margin</span> : null}
            </span>
          </div>
          <p className={cn("mt-1 text-xs leading-snug", brief.profit.excludesPostage || brief.profit.net === null ? "text-warn" : "text-muted-foreground")}>{brief.profit.note}</p>
        </Block>
        <Block title="Ten questions before you buy stock" icon={ListChecks} testId="brief-questions">
          {/* collapsed by default — the four boxes above already carry the decision; this is the full checklist */}
          <details className="group">
            <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 text-sm [&::-webkit-details-marker]:hidden">
              <span className="font-medium">
                {answered} answered{partial ? ` · ${partial} partly` : ""}{unknown ? ` · ${unknown} unknown` : ""}
              </span>
              <span className="ml-auto text-xs text-core group-open:hidden">Show all 10</span>
              <span className="ml-auto hidden text-xs text-core group-open:inline">Hide</span>
            </summary>
          <ol className="mt-2 divide-y divide-border/60 text-sm">
            {brief.questions.map((q, i) => (
              <li key={q.id} className="flex gap-2.5 py-2 first:pt-0 last:pb-0">
                {q.status === "answered" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-good" aria-label="Answered" /> : q.status === "partial" ? <CircleDashed className="mt-0.5 size-4 shrink-0 text-warn" aria-label="Partly answered" /> : <CircleHelp className="mt-0.5 size-4 shrink-0 text-subtle" aria-label="Unknown" />}
                <div className="min-w-0">
                  <p className="text-[12px] font-medium text-muted-foreground">
                    {i + 1}. {q.question}
                  </p>
                  <p className="break-words leading-snug">{q.answer}</p>
                  {q.detail ? <p className="mt-0.5 text-xs leading-snug text-warn">{q.detail}</p> : null}
                </div>
              </li>
            ))}
          </ol>
          </details>
        </Block>

      </div>
    </div>
  );
}
