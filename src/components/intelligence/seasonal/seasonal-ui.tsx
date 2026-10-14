import Link from "next/link";
import { DAY_MS, clamp } from "@/lib/intelligence/core";
import {
  LATE_ENTRY_RISK_LABELS,
  LISTING_LEAD_DAYS,
  TIMING_CALL_LABELS,
  timingCall,
  type TimingCall,
  SEASONAL_PHASE_LABELS,
  SEASONAL_VIEWS,
  SEASONAL_VIEW_LABELS,
  type LateEntryRisk,
  type SeasonalPhase,
  type SeasonalView,
  type SeasonalWindow,
} from "@/lib/intelligence/seasonal";
import { ConfidenceBadge } from "@/components/intelligence/shared";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * Presentational pieces for the Seasonal Intelligence page. Server-safe (no client
 * state): view tabs are plain links and details use native <details>.
 */

const dayNum = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
const isoOf = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** "4 Oct", or "4 Oct 2027" when the year differs from `currentYear`. */
export function formatSeasonalDate(iso: string, currentYear: number, weekday = false): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (!Number.isFinite(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(d.getUTCFullYear() !== currentYear ? { year: "numeric" as const } : {}),
    ...(weekday ? { weekday: "short" as const } : {}),
    timeZone: "UTC",
  });
}

function dateRange(from: string, to: string, currentYear: number): string {
  // A range spanning two years shows both years (-1 never matches a real year).
  const y = from.slice(0, 4) !== to.slice(0, 4) ? -1 : currentYear;
  return `${formatSeasonalDate(from, y)} – ${formatSeasonalDate(to, y)}`;
}

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
export function relativeDays(n: number): string {
  if (n === 0) return "today";
  return n > 0 ? `in ${days(n)}` : `${days(-n)} ago`;
}

const PHASE_VARIANT: Record<SeasonalPhase, "muted" | "info" | "good" | "warn" | "outline"> = {
  upcoming: "outline",
  research: "info",
  selling: "good",
  closing: "warn",
  closed: "muted",
};

export function PhaseBadge({ phase }: { phase: SeasonalPhase }) {
  return <Badge variant={PHASE_VARIANT[phase]}>{SEASONAL_PHASE_LABELS[phase]}</Badge>;
}

const RISK_VARIANT: Record<LateEntryRisk, "good" | "ok" | "warn" | "bad"> = { LOW: "good", MEDIUM: "ok", HIGH: "warn", TOO_LATE: "bad" };
const RISK_HELP: Record<LateEntryRisk, string> = {
  LOW: "Plenty of the selling window is left after sourcing and listing.",
  MEDIUM: "Part of the selling window will have gone by the time you're listed.",
  HIGH: "Only a small part of the selling window will be left once you're listed.",
  TOO_LATE: "Less time remains than a realistic sourcing and listing lead time.",
};

export function RiskBadge({ risk }: { risk: LateEntryRisk }) {
  return (
    <Badge variant={RISK_VARIANT[risk]} title={RISK_HELP[risk]} className="text-[10px] tracking-wide uppercase">
      Late entry: {LATE_ENTRY_RISK_LABELS[risk]}
    </Badge>
  );
}

export function SeasonalViewTabs({ view }: { view: SeasonalView }) {
  return (
    <nav aria-label="Seasonal view" className="max-w-full overflow-x-auto">
      <div className="inline-flex gap-1 rounded-lg border bg-muted/40 p-1">
        {SEASONAL_VIEWS.map((v) => {
          const active = v === view;
          return (
            <Link
              key={v}
              href={v === "NOW" ? "/seasonal" : `/seasonal?view=${v}`}
              aria-current={active ? "page" : undefined}
              className={cn(
                "rounded-md px-3 py-1.5 text-xs font-medium tracking-wide whitespace-nowrap text-muted-foreground uppercase transition-colors hover:text-foreground",
                active && "bg-background text-foreground shadow-sm",
              )}
            >
              {SEASONAL_VIEW_LABELS[v]}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/** Research → selling bar with peak and today markers (decorative; the dates are listed as text too). */
function SeasonalTimeline({ w }: { w: SeasonalWindow }) {
  const r = dayNum(w.researchStart);
  const s = dayNum(w.sellingStart);
  const e = dayNum(w.sellingEnd);
  const p = dayNum(w.peak);
  const today = s - w.daysUntilSellingStart;
  const end = Math.max(e, p);
  const span = Math.max(1, end - r);
  const pct = (d: number) => clamp(((d - r) / span) * 100, 0, 100);
  const showToday = today >= r && today <= end;
  const late = w.phase === "closing" || w.phase === "closed" || w.lateEntryRisk === "TOO_LATE";
  return (
    <div aria-hidden className="space-y-1">
      <div className="relative h-2 w-full rounded-full bg-muted">
        <div className="absolute inset-y-0 rounded-l-full bg-info/40" style={{ left: `${pct(r)}%`, width: `${pct(s) - pct(r)}%` }} />
        <div className={cn("absolute inset-y-0", e >= end ? "rounded-r-full" : "", late ? "bg-warn/50" : "bg-good/50")} style={{ left: `${pct(s)}%`, width: `${pct(e) - pct(s)}%` }} />
        <div className="absolute -inset-y-0.5 w-0.5 rounded bg-foreground/70" style={{ left: `calc(${pct(p)}% - 1px)` }} />
        {showToday ? <div className="absolute -inset-y-1.5 w-0.5 rounded bg-primary" style={{ left: `calc(${pct(today)}% - 1px)` }} /> : null}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <span className="size-2 rounded-sm bg-info/40" /> Research
        </span>
        <span className="inline-flex items-center gap-1">
          <span className={cn("size-2 rounded-sm", late ? "bg-warn/50" : "bg-good/50")} /> Selling
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-0.5 bg-foreground/70" /> Peak
        </span>
        {showToday ? (
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-0.5 bg-primary" /> Today
          </span>
        ) : null}
      </div>
    </div>
  );
}

function KeyStat({ w }: { w: SeasonalWindow }) {
  let value: string;
  let label: string;
  let tone = "";
  switch (w.phase) {
    case "upcoming":
      value = String(w.daysUntilResearch);
      label = `day${w.daysUntilResearch === 1 ? "" : "s"} until research opens`;
      break;
    case "research":
      value = String(w.daysUntilSellingStart);
      label = `day${w.daysUntilSellingStart === 1 ? "" : "s"} until selling starts`;
      tone = "text-info";
      break;
    case "selling":
    case "closing":
      value = w.daysRemaining === 0 ? "Today" : String(w.daysRemaining);
      label = w.daysRemaining === 0 ? "is the last day of the selling window" : `day${w.daysRemaining === 1 ? "" : "s"} left to sell`;
      tone = w.lateEntryRisk === "TOO_LATE" ? "text-bad" : w.phase === "closing" ? "text-warn" : "text-good";
      break;
    default:
      value = "Closed";
      label = w.daysUntilPeak >= 0 ? `peak ${relativeDays(w.daysUntilPeak)} — too late to enter this year` : "too late to enter this year";
      tone = "text-muted-foreground";
  }
  return (
    <div className="flex items-baseline gap-2">
      <span className={cn("text-2xl font-semibold tracking-tight tabular", tone)}>{value}</span>
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  );
}

const CALL_VARIANT: Record<TimingCall, "outline" | "info" | "good" | "warn" | "bad"> = { TOO_EARLY: "outline", RESEARCH_NOW: "info", LIST_NOW: "good", LATE_ENTRY: "warn", TOO_LATE: "bad" };

export function TimingCallBadge({ call }: { call: TimingCall }) {
  return <Badge variant={CALL_VARIANT[call]} className="font-semibold tracking-wide">{TIMING_CALL_LABELS[call]}</Badge>;
}

export function SeasonalWindowCard({ w, currentYear, productCount = 0, productsAnchor }: { w: SeasonalWindow; currentYear: number; productCount?: number; productsAnchor?: string }) {
  const researchEnd = isoOf(dayNum(w.sellingStart) - 1);
  const timing = timingCall(w);
  return (
    <Card className="gap-3 px-5 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm leading-snug font-semibold">{w.name}</h3>
          <p className="text-[11px] text-muted-foreground">{w.kind === "event" ? "Event" : "Season"}</p>
        </div>
        <PhaseBadge phase={w.phase} />
      </div>

      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <TimingCallBadge call={timing.call} />
          <span className="text-[11px] text-muted-foreground">{w.kind === "event" ? "Seasonal event" : "Seasonal period"} — timing, not demand</span>
        </div>
        <p className="text-xs"><span className="label-caps mr-1">Why now</span>{timing.whyNow}</p>
      </div>

      <KeyStat w={w} />
      <SeasonalTimeline w={w} />

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Research</dt>
        <dd>
          {dateRange(w.researchStart, researchEnd, currentYear)}
          <span className="text-muted-foreground"> · {w.daysUntilResearch > 0 ? `opens ${relativeDays(w.daysUntilResearch)}` : `opened ${relativeDays(w.daysUntilResearch)}`}</span>
        </dd>
        <dt className="text-muted-foreground">Lead time</dt>
        <dd>~{LISTING_LEAD_DAYS} days to source and list{timing.call === "TOO_EARLY" || timing.call === "RESEARCH_NOW" ? <span className="text-muted-foreground"> · list by {formatSeasonalDate(w.sellingStart, currentYear)}</span> : null}</dd>
        <dt className="text-muted-foreground">Likely selling</dt>
        <dd>{dateRange(w.sellingStart, w.sellingEnd, currentYear)}</dd>
        <dt className="text-muted-foreground">Peak window</dt>
        <dd>
          {formatSeasonalDate(w.peak, currentYear, true)}
          <span className="text-muted-foreground"> · {w.daysUntilPeak >= 0 ? relativeDays(w.daysUntilPeak) : `passed ${days(-w.daysUntilPeak)} ago`}</span>
        </dd>
        <dt className="text-muted-foreground">Days remaining</dt>
        <dd className="tabular">{w.phase === "closed" ? "Selling window closed" : `${days(w.daysRemaining)} until the selling window closes`}</dd>
      </dl>

      <div className="flex flex-wrap items-center gap-1.5">
        <RiskBadge risk={w.lateEntryRisk} />
        <ConfidenceBadge confidence={w.confidence} prefix="Calendar" />
        {productCount > 0 && productsAnchor ? (
          <Link href={`#${productsAnchor}`} className="rounded-md focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
            <Badge variant="secondary" className="hover:bg-secondary/80">
              {productCount} of your product{productCount === 1 ? "" : "s"}
            </Badge>
          </Link>
        ) : null}
      </div>

      <p className="text-xs leading-relaxed text-muted-foreground">{w.buyerNote}</p>

      <details className="group border-t pt-2">
        <summary className="cursor-pointer text-xs font-medium text-primary select-none">Why this timing</summary>
        <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
          {w.reasons.map((r) => (
            <li key={r} className="flex gap-1.5">
              <span aria-hidden>•</span>
              <span>{r}</span>
            </li>
          ))}
        </ul>
        {w.keywords.length ? (
          <p className="mt-2 text-[11px] text-muted-foreground">
            <span className="font-medium text-foreground">Product keywords: </span>
            {w.keywords.slice(0, 12).join(", ")}
            {w.keywords.length > 12 ? "…" : ""}
          </p>
        ) : null}
      </details>
    </Card>
  );
}

export interface SeasonalProductHit {
  productId: string;
  title: string;
  isDemo: boolean;
  relevance: number;
  matchedTerms: string[];
}

const MAX_PRODUCTS_PER_WINDOW = 8;

export function SeasonalProductsCard({ w, hits, id }: { w: SeasonalWindow; hits: SeasonalProductHit[]; id: string }) {
  const shown = hits.slice(0, MAX_PRODUCTS_PER_WINDOW);
  return (
    <Card id={id} className="scroll-mt-24 gap-2 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{w.name}</h3>
        <div className="flex flex-wrap items-center gap-1.5">
          <TimingCallBadge call={timingCall(w).call} />
          <PhaseBadge phase={w.phase} />
        </div>
      </div>
      <ul className="divide-y">
        {shown.map((h) => (
          <li key={h.productId} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0">
              <Link href={`/products/${h.productId}`} className="block truncate text-sm font-medium hover:underline" title={h.title}>
                {h.title}
              </Link>
              {h.matchedTerms.length ? <p className="truncate text-[11px] text-muted-foreground">Matched: {h.matchedTerms.slice(0, 3).join(", ")}</p> : null}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {h.isDemo ? (
                <Badge variant="excellent" className="text-[10px] uppercase">
                  Demo
                </Badge>
              ) : null}
              <Badge variant="outline" className="tabular" title="How closely the title and category match this event's keywords — not a demand figure">
                Fit {h.relevance}
              </Badge>
            </div>
          </li>
        ))}
      </ul>
      {hits.length > shown.length ? <p className="text-[11px] text-muted-foreground">+ {hits.length - shown.length} more</p> : null}
    </Card>
  );
}
