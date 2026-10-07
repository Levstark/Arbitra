import { AlertTriangle, CircleCheck, CircleMinus, CircleX, Info } from "lucide-react";
import { CONFIDENCE_LABELS, type Confidence, type ConfidenceLevel, type ExplainedScore, type Reason } from "@/lib/intelligence/core";
import { Badge } from "@/components/ui/badge";
import { ScoreMeter } from "@/components/metrics/score";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * Shared presentational pieces for the Commerce Intelligence pages, so every
 * score, confidence level and explanation looks the same everywhere.
 */

const LEVEL_VARIANT: Record<ConfidenceLevel, "good" | "ok" | "warn" | "bad" | "muted"> = {
  VERY_HIGH: "good",
  HIGH: "good",
  MEDIUM: "ok",
  LOW: "warn",
  INSUFFICIENT_DATA: "muted",
};

export function ConfidenceBadge({ confidence, level, className, prefix = "Confidence" }: { confidence?: Confidence; level?: ConfidenceLevel; className?: string; prefix?: string | null }) {
  const lv = confidence?.level ?? level ?? "INSUFFICIENT_DATA";
  const badge = (
    <Badge variant={LEVEL_VARIANT[lv]} className={cn("cursor-help text-[10px] tracking-wide uppercase", className)}>
      {prefix ? `${prefix}: ` : ""}
      {CONFIDENCE_LABELS[lv]}
    </Badge>
  );
  if (!confidence?.reasons.length) return badge;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{badge}</TooltipTrigger>
      <TooltipContent>
        <p className="font-semibold">
          {CONFIDENCE_LABELS[lv]} confidence{confidence.score ? ` (${confidence.score}/100)` : ""}
        </p>
        <ul className="mt-1 space-y-0.5">
          {confidence.reasons.map((r) => (
            <li key={r}>• {r}</li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}

/** Imported sources are tagged inline so provenance is never hidden. */
const IMPORTED_SOURCE_TAG: Record<string, string> = {
  seller_hub: "Seller Hub",
  ebay_product_research: "Product Research",
  supplier_observation: "Supplier capture",
  google_trends: "Google Trends",
};

const IMPACT_ICON = { positive: CircleCheck, negative: CircleX, neutral: CircleMinus } as const;
const IMPACT_TONE = { positive: "text-good", negative: "text-bad", neutral: "text-muted-foreground" } as const;

export function ReasonList({ reasons, className, max }: { reasons: Reason[]; className?: string; max?: number }) {
  const shown = max ? reasons.slice(0, max) : reasons;
  if (!shown.length) return null;
  return (
    <ul className={cn("space-y-1.5 text-sm", className)}>
      {shown.map((r, i) => {
        const Icon = IMPACT_ICON[r.impact];
        return (
          <li key={`${r.label}-${i}`} className="flex gap-2">
            <Icon className={cn("mt-0.5 size-3.5 shrink-0", IMPACT_TONE[r.impact])} />
            <span className="min-w-0">
              <span className="font-medium">{r.label}</span>
              <span className="text-muted-foreground"> — {r.detail}</span>
              {r.source && r.source in IMPORTED_SOURCE_TAG ? <span className="ml-1 rounded border px-1 text-[9px] tracking-wide text-muted-foreground uppercase">{IMPORTED_SOURCE_TAG[r.source]}</span> : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** A score meter with its summary, confidence and expandable reasons. */
export function ExplainedScoreView({ s, open = false }: { s: ExplainedScore; open?: boolean }) {
  return (
    <div className="space-y-2 rounded-md border border-border/70 bg-surface-1/50 p-3">
      <ScoreMeter label={s.label} score={s.score} kind={s.direction} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{s.summary}</p>
        <ConfidenceBadge confidence={s.confidence} prefix={null} />
      </div>
      {s.reasons.length ? (
        <details open={open} className="group">
          <summary className="cursor-pointer font-mono text-[10.5px] font-medium tracking-[0.08em] text-core uppercase select-none hover:text-core/80">Why this score</summary>
          <ReasonList reasons={s.reasons} className="mt-2" />
        </details>
      ) : null}
    </div>
  );
}

export function DemoNotice({ show, className }: { show: boolean; className?: string }) {
  if (!show) return null;
  return (
    <div className={cn("flex items-start gap-2 rounded-lg border border-excellent/40 bg-excellent/10 px-3 py-2 text-xs text-excellent", className)}>
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
      <span>
        <strong>DEMO DATA</strong> — built from generated sample data, not real Amazon or eBay data.
      </span>
    </div>
  );
}

/** Calm explanatory note (e.g. "Calendar-based timing — not demand figures"). */
export function Note({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-start gap-2 rounded-md border border-border/70 bg-surface-1/60 px-3 py-2 text-xs text-muted-foreground", className)}>
      <Info className="mt-0.5 size-3.5 shrink-0 text-info" aria-hidden />
      <div>{children}</div>
    </div>
  );
}
