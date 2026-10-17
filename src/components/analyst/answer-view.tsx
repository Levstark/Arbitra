import { AlertTriangle, ArrowRight, Ban, CheckCircle2, CircleHelp, ExternalLink, Scale, Wrench } from "lucide-react";
import Link from "next/link";
import { formatDay } from "@/lib/domain/format";
import { CONFIDENCE_LABELS } from "@/lib/intelligence/core";
import { FRESHNESS_LABELS, INTENT_LABELS, PROVENANCE_HELP, PROVENANCE_LABELS, SECTION_LABELS, ANALYST_MODE_LABELS, type AnalystAnswer, type EvidenceRef, type ProvenanceClass, type Statement } from "@/lib/analyst/types";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ConfidenceMeter } from "@/components/system/meter";
import { DecisionChip } from "@/components/system/verdict";
import { cn } from "@/lib/utils";

/**
 * Renders one analyst answer: VERDICT / WHY / EVIDENCE / CONFIDENCE / RISKS / OPPORTUNITY /
 * MISSING DATA / NEXT BEST ACTION (when a decision is involved), lists and tables otherwise.
 * Every statement links to its evidence cards; inferred statements and evidence are visibly
 * marked; unavailable facts are shown as unavailable — never filled in.
 */

const PROV_TONE: Record<ProvenanceClass, "good" | "info" | "ok" | "default" | "warn" | "muted" | "bad"> = {
  OWN_STORE_VERIFIED: "good",
  MARKETPLACE_API: "info",
  IMPORTED: "ok",
  DIRECTLY_OBSERVED: "info",
  USER_SUPPLIED: "default",
  INFERRED: "warn",
  EXTERNAL_API: "ok",
  THIRD_PARTY: "warn",
  DEMO: "muted",
  UNAVAILABLE: "muted",
};

export function ProvenanceBadge({ provenance, className }: { provenance: ProvenanceClass; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant={PROV_TONE[provenance]} data-provenance={provenance} className={cn("cursor-help text-[10px] tracking-wide uppercase", provenance === "INFERRED" && "border-dashed", className)}>
          {PROVENANCE_LABELS[provenance]}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{PROVENANCE_HELP[provenance]}</TooltipContent>
    </Tooltip>
  );
}

const LEVEL_TONE = { VERY_HIGH: "good", HIGH: "good", MEDIUM: "ok", LOW: "warn", INSUFFICIENT_DATA: "muted" } as const;

export function Cites({ ids, index, prefix }: { ids: string[]; index: Map<string, number>; prefix: string }) {
  if (!ids.length) return null;
  return (
    <span className="ml-1 inline-flex flex-wrap gap-0.5 align-baseline">
      {ids.map((id) => {
        const n = index.get(id);
        if (!n) return null;
        return (
          <a key={id} href={`#ev-${prefix}-${n}`} className="inline-flex items-center justify-center rounded bg-muted px-1 font-mono text-[10px] text-muted-foreground hover:text-foreground pointer-coarse:min-h-6 pointer-coarse:min-w-6" aria-label={`Evidence ${n}`}>
            {n}
          </a>
        );
      })}
    </span>
  );
}

export function StatementList({ items, index, prefix, testId, icon }: { items: Statement[]; index: Map<string, number>; prefix: string; testId?: string; icon?: React.ReactNode }) {
  if (!items.length) return null;
  return (
    <ul className="space-y-1.5 text-sm" data-testid={testId}>
      {items.map((s, i) => (
        <li key={`${i}-${s.text.slice(0, 30)}`} className={cn("flex gap-2 leading-snug", s.inferred && "border-l-2 border-dashed border-warn/60 pl-2")} data-inferred={s.inferred ? "true" : undefined}>
          {icon ? <span className="mt-0.5 shrink-0 text-muted-foreground">{icon}</span> : null}
          <span>
            {s.text}
            {s.inferred ? <Badge variant="warn" className="ml-1 border-dashed px-1 py-0 text-[9px] uppercase">inferred</Badge> : null}
            <Cites ids={s.evidenceIds} index={index} prefix={prefix} />
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Section({ title, children, tone }: { title: string; children: React.ReactNode; tone?: "warn" | "bad" | "good" | "muted" }) {
  return (
    <section className={cn("space-y-2 rounded-md border border-border/70 bg-surface-1/50 p-3", tone === "warn" && "border-warn/40 bg-warn/5", tone === "bad" && "border-bad/40 bg-bad/5", tone === "good" && "border-good/30 bg-good/5", tone === "muted" && "bg-muted/30")}>
      <h4 className="text-[11px] font-semibold tracking-widest text-muted-foreground uppercase">{title}</h4>
      {children}
    </section>
  );
}

export function EvidenceCard({ e, n, prefix }: { e: EvidenceRef; n: number; prefix: string }) {
  return (
    <div id={`ev-${prefix}-${n}`} data-testid="evidence-card" data-provenance={e.provenance} className={cn("scroll-mt-24 space-y-1 rounded-md border p-2 text-xs", e.provenance === "INFERRED" && "border-dashed border-warn/50", (e.provenance === "UNAVAILABLE" || e.provenance === "DEMO") && "bg-muted/40")}>
      <div className="flex items-start justify-between gap-2">
        <span className="font-mono text-[10px] text-muted-foreground">#{n}</span>
        <ProvenanceBadge provenance={e.provenance} />
      </div>
      <p className="font-medium">{e.field}</p>
      <p className="text-sm tabular-nums">{e.display}</p>
      {e.subject ? <p className="truncate text-muted-foreground">{e.subject}</p> : null}
      <p className="text-muted-foreground">{e.source}</p>
      <p className="text-muted-foreground">
        {e.freshness === "TIMELESS" ? FRESHNESS_LABELS.TIMELESS : `${e.observedAt ? formatDay(e.observedAt) : "date not shown"} · ${FRESHNESS_LABELS[e.freshness]}`}
        {e.confidence !== null ? ` · record confidence ${Math.round(e.confidence * 100)}%` : ""}
      </p>
      {e.note ? <p className="text-[11px] text-muted-foreground italic">{e.note}</p> : null}
      {e.href ? (
        <Link href={e.href} className="inline-flex items-center gap-1 text-primary underline pointer-coarse:min-h-6">
          Inspect <ExternalLink className="size-3" />
        </Link>
      ) : null}
    </div>
  );
}

export function AnswerView({ answer: a, prefix = "a", onFollowUp }: { answer: AnalystAnswer; prefix?: string; onFollowUp?: (q: string) => void }) {
  const index = new Map(a.evidence.map((e, i) => [e.id, i + 1]));
  const counts = a.evidence.reduce<Record<string, number>>((m, e) => ((m[e.provenance] = (m[e.provenance] ?? 0) + 1), m), {});
  const demo = a.demo ?? (a.notes.some((n) => /DEMO/.test(n)) ? "some" : "none");
  return (
    <article className="space-y-3" data-testid="analyst-answer" data-intent={a.intent} data-format={a.format}>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="text-[10px] uppercase">{ANALYST_MODE_LABELS[a.mode]}</Badge>
          <Badge variant="outline" className="text-[10px]">{INTENT_LABELS[a.intent]}</Badge>
          {a.verdict ? <DecisionChip verdict={a.verdict.code} size="md" data-testid="analyst-verdict" /> : null}
          <Badge variant={LEVEL_TONE[a.confidence.level]} className="text-[10px] uppercase" data-testid="analyst-confidence">
            Confidence {a.confidence.score}/100 · {CONFIDENCE_LABELS[a.confidence.level]}
          </Badge>
          {demo !== "none" ? <Badge variant="muted" className="text-[10px] uppercase" data-testid="analyst-demo">{demo === "all" ? "Demo data" : "Includes demo data"}</Badge> : null}
        </div>
        <h3 className="text-base leading-snug font-semibold text-balance" data-testid="analyst-headline">{a.headline}</h3>
        {a.format === "structured" ? <ConfidenceMeter score={a.confidence.score} level={a.confidence.level} label="Analyst confidence" size="sm" className="max-w-sm" /> : null}
        {a.provider.narrative ? (
          <p className="rounded-md border bg-muted/30 p-2 text-sm">
            {a.provider.narrative}
            <span className="mt-1 block text-[11px] text-muted-foreground">Summary written by a local model and checked against the evidence below.</span>
          </p>
        ) : null}
      </header>

      {a.knowledge ? <Section title="USER KNOWLEDGE"><div data-testid="analyst-user-knowledge"><p className="text-xs text-muted-foreground">{a.knowledge.message}</p>{a.knowledge.notes.length === 0 && <p className="mt-2 text-sm">{a.knowledge.status === "OFFLINE" ? "OFFLINE" : "No relevant personal notes found."}</p>}{a.knowledge.notes.map(n => <details key={n.path} open className="mt-2 min-w-0"><summary className="break-all text-xs">{n.path}</summary><p className="mt-2 whitespace-pre-wrap break-words text-sm">{n.content}</p><a className="inline-flex min-h-11 items-center text-xs text-core underline" href={n.uri}>Open in Obsidian</a></details>)}</div></Section> : null}
      {a.verdict ? (
        <Section title={SECTION_LABELS.verdict} tone={a.verdict.code === "STRONG_SELL" || a.verdict.code === "SELL" ? "good" : a.verdict.code === "AVOID" || a.verdict.code === "STRONG_AVOID" ? "bad" : undefined}>
          <p className="text-sm">
            <span className="font-semibold">{a.verdict.label}</span>
            {a.verdict.subject ? <> for {a.verdict.productId ? <Link className="underline" href={`/products/${a.verdict.productId}`}>{a.verdict.subject}</Link> : a.verdict.subject}</> : null}
            {a.verdict.basedOn.classification ? <span className="text-muted-foreground"> · from the scores, evidence strength and what is missing — never a single metric</span> : null}
          </p>
          <StatementList items={a.verdict.reasons} index={index} prefix={prefix} icon={<CheckCircle2 className="size-3.5" />} />
          {a.verdict.blockers.length ? (
            <>
              <p className="text-xs font-medium text-muted-foreground">Holding it back</p>
              <StatementList items={a.verdict.blockers} index={index} prefix={prefix} icon={<Ban className="size-3.5" />} />
            </>
          ) : null}
        </Section>
      ) : null}

      {a.why.length ? (
        <Section title={SECTION_LABELS.why}>
          <StatementList items={a.why} index={index} prefix={prefix} testId="analyst-why" />
        </Section>
      ) : null}

      {a.items.length ? (
        <div className="space-y-2" data-testid="analyst-items">
          {a.items.map((it, i) => (
            <div key={`${it.productId ?? it.sellerKey ?? i}`} className="rounded-md border border-border/70 bg-surface-1/50 p-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {it.href ? (
                  <Link href={it.href} className="text-sm font-medium underline-offset-4 hover:underline">
                    {it.title}
                  </Link>
                ) : (
                  <span className="text-sm font-medium">{it.title}</span>
                )}
                {it.verdict ? <DecisionChip verdict={it.verdict} /> : null}
                {it.badges.map((b) => (
                  <Badge key={b} variant="muted" className="text-[9px] uppercase">{b}</Badge>
                ))}
              </div>
              {it.metrics.length ? (
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                  {it.metrics.map((m) => (
                    <span key={m.label} className={cn(m.inferred && "italic")}>
                      {m.label}: <span className="text-foreground tabular-nums">{m.display}</span>
                      {m.evidenceId ? <Cites ids={[m.evidenceId]} index={index} prefix={prefix} /> : null}
                    </span>
                  ))}
                </div>
              ) : null}
              <StatementList items={[it.reason]} index={index} prefix={prefix} />
            </div>
          ))}
        </div>
      ) : null}

      {a.tables.map((t) => (
        <div key={t.title} className="space-y-1">
          <p className="text-xs font-semibold">{t.title}</p>
          <div tabIndex={0} className="overflow-x-auto rounded-md border border-border/70 focus-visible:ring-2 focus-visible:ring-core/40 focus-visible:outline-none">
            <table className="w-full text-xs" data-testid="analyst-table">
              <thead className="bg-surface-2/70">
                <tr>
                  <th className="px-2 py-1.5 text-left font-medium" />
                  {t.columns.map((c) => (
                    <th key={c} className="px-2 py-1.5 text-left font-medium">{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {t.rows.map((r) => (
                  <tr key={r.label} className="border-t">
                    <td className="px-2 py-1.5 text-muted-foreground">{r.label}</td>
                    {r.cells.map((c, i) => (
                      <td key={i} className={cn("px-2 py-1.5 tabular-nums", c.leader && "font-semibold text-good", c.inferred && "italic")}>
                        {c.display}
                        {c.evidenceId ? <Cites ids={[c.evidenceId]} index={index} prefix={prefix} /> : null}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {t.note ? <p className="text-[11px] text-muted-foreground">{t.note}</p> : null}
        </div>
      ))}

      {a.contradictions.length ? (
        <Section title="Contradictory evidence" tone="warn">
          <ul className="space-y-2 text-sm" data-testid="analyst-contradictions">
            {a.contradictions.map((c) => (
              <li key={c.key} className="space-y-1">
                <p className="flex items-start gap-1.5"><Scale className="mt-0.5 size-3.5 shrink-0" /> <span>{c.a.text}<Cites ids={c.a.evidenceIds} index={index} prefix={prefix} /> <span className="font-semibold">vs</span> {c.b.text}<Cites ids={c.b.evidenceIds} index={index} prefix={prefix} /></span></p>
                <p className="text-xs text-muted-foreground">{c.resolution}</p>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {a.risks.length ? (
        <Section title={SECTION_LABELS.risks}>
          <StatementList items={a.risks} index={index} prefix={prefix} icon={<AlertTriangle className="size-3.5" />} />
        </Section>
      ) : null}
      {a.opportunity.length ? (
        <Section title={SECTION_LABELS.opportunity}>
          <StatementList items={a.opportunity} index={index} prefix={prefix} />
        </Section>
      ) : null}
      {a.missing.length ? (
        <Section title={SECTION_LABELS.missing} tone="muted">
          <StatementList items={a.missing} index={index} prefix={prefix} icon={<CircleHelp className="size-3.5" />} testId="analyst-missing" />
        </Section>
      ) : null}
      {a.unavailable.length ? (
        <Section title="Not available — Arbitra won't guess" tone="muted">
          <StatementList items={a.unavailable} index={index} prefix={prefix} icon={<Ban className="size-3.5" />} testId="analyst-unavailable" />
        </Section>
      ) : null}
      {a.next.length ? (
        <Section title={SECTION_LABELS.next} tone="good">
          <StatementList items={a.next} index={index} prefix={prefix} icon={<ArrowRight className="size-3.5" />} />
        </Section>
      ) : null}

      <details className="rounded-md border border-border/70 bg-surface-1/50 p-3" data-testid="analyst-confidence-details">
        <summary className="cursor-pointer text-[11px] font-semibold tracking-widest text-muted-foreground uppercase">
          {SECTION_LABELS.confidence}: {a.confidence.summary}
        </summary>
        <div className="mt-2 space-y-1">
          <div className="h-1.5 w-full overflow-hidden rounded bg-muted">
            <div className="h-full bg-primary" style={{ width: `${a.confidence.score}%` }} />
          </div>
          <ul className="space-y-0.5 text-xs">
            {a.confidence.factors.map((f) => (
              <li key={f.key} className="flex justify-between gap-3">
                <span>
                  {f.label} <span className="text-muted-foreground">— {f.detail}</span>
                </span>
                <span className={cn("shrink-0 tabular-nums", f.effect < 0 ? "text-bad" : "text-good")}>{f.effect >= 0 ? "+" : ""}{f.effect}</span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-muted-foreground">How far the analyst trusts this conclusion — separate from the opportunity score.</p>
        </div>
      </details>

      {a.evidence.length ? (
        <details className="rounded-md border border-border/70 bg-surface-1/50 p-3" data-testid="analyst-evidence" open={a.evidence.length <= 6}>
          <summary className="cursor-pointer text-[11px] font-semibold tracking-widest text-muted-foreground uppercase">
            {SECTION_LABELS.evidence} ({a.evidence.length}) · {Object.entries(counts).map(([k, v]) => `${PROVENANCE_LABELS[k as ProvenanceClass]} ${v}`).join(" · ")}
          </summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {a.evidence.map((e, i) => (
              <EvidenceCard key={e.id} e={e} n={i + 1} prefix={prefix} />
            ))}
          </div>
        </details>
      ) : null}

      {a.cross.length ? (
        <details className="rounded-md border border-border/70 bg-surface-1/50 p-3">
          <summary className="cursor-pointer text-[11px] font-semibold tracking-widest text-muted-foreground uppercase">Cross-analysis ({a.cross.length})</summary>
          <ul className="mt-2 space-y-1.5 text-sm" data-testid="analyst-cross">
            {a.cross.map((f) => (
              <li key={`${f.productId}-${f.key}`}>
                <Badge variant={f.stance === "supports" ? "good" : f.stance === "warns" ? "warn" : f.stance === "contradiction" ? "bad" : "muted"} className="mr-1 text-[9px] uppercase">
                  {f.dimensions[0]} × {f.dimensions[1]}
                </Badge>
                {f.text}
                {f.missing.length ? <span className="text-muted-foreground"> Needs: {f.missing.join("; ")}.</span> : null}
                <Cites ids={f.evidenceIds} index={index} prefix={prefix} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {a.reasoning.length ? (
        <details className="rounded-md border border-border/70 bg-surface-1/50 p-3">
          <summary className="cursor-pointer text-[11px] font-semibold tracking-widest text-muted-foreground uppercase">How Arbitra reached this</summary>
          <ul className="mt-2 space-y-1 text-xs" data-testid="analyst-reasoning">
            {a.reasoning.map((r, i) => (
              <li key={i}>
                <span className="font-medium">{r.factor}</span> <span className="text-muted-foreground">({r.effect})</span> — {r.detail}
                <Cites ids={r.evidenceIds} index={index} prefix={prefix} />
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[11px] text-muted-foreground">A structured summary of the factors used — Arbitra doesn&apos;t generate or store hidden reasoning.</p>
        </details>
      ) : null}

      {a.assumptions.length || a.notes.length ? (
        <div className="space-y-0.5 text-[11px] text-muted-foreground">
          {a.assumptions.map((x) => (
            <p key={x}>Assumption: {x}</p>
          ))}
          {a.notes.map((x) => (
            <p key={x}>{x}</p>
          ))}
        </div>
      ) : null}
      {a.toolsUsed.length ? (
        <p className="flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
          <Wrench className="size-3" /> Tools: {a.toolsUsed.map((t) => `${t.tool}${t.ok ? "" : " (failed)"}`).join(", ")}
        </p>
      ) : null}
      {onFollowUp && a.followUps.length ? (
        <div className="flex flex-wrap gap-1.5" data-testid="analyst-followups">
          {a.followUps.map((q) => (
            <button key={q} type="button" onClick={() => onFollowUp(q)} className="rounded-full border px-2.5 py-1 text-xs hover:bg-muted">
              {q}
            </button>
          ))}
        </div>
      ) : null}
    </article>
  );
}
