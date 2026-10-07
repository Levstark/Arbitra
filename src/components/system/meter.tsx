import type { ConfidenceLevel } from "@/lib/intelligence/core";
import { cn } from "@/lib/utils";

const LEVEL_BG: Record<ConfidenceLevel, string> = { VERY_HIGH: "bg-good", HIGH: "bg-good", MEDIUM: "bg-ok", LOW: "bg-warn", INSUFFICIENT_DATA: "bg-subtle" };
const LEVEL_TEXT: Record<ConfidenceLevel, string> = { VERY_HIGH: "text-good", HIGH: "text-good", MEDIUM: "text-ok", LOW: "text-warn", INSUFFICIENT_DATA: "text-muted-foreground" };

export function levelFor(score: number): ConfidenceLevel {
  return score >= 85 ? "VERY_HIGH" : score >= 70 ? "HIGH" : score >= 50 ? "MEDIUM" : score >= 30 ? "LOW" : "INSUFFICIENT_DATA";
}

/**
 * Confidence as ten segments. Segments fill with a short stagger when the value changes
 * (communicates a confidence change); static under reduced motion.
 */
export function ConfidenceMeter({ score, level, label = "Confidence", showValue = true, size = "md", className }: { score: number | null; level?: ConfidenceLevel; label?: string; showValue?: boolean; size?: "sm" | "md"; className?: string }) {
  const s = score === null ? null : Math.max(0, Math.min(100, Math.round(score)));
  const lv = level ?? (s === null ? "INSUFFICIENT_DATA" : levelFor(s));
  const filled = s === null ? 0 : Math.round(s / 10);
  return (
    <div className={cn("min-w-0", className)} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={s ?? undefined} aria-valuetext={s === null ? "unavailable" : `${s} out of 100, ${lv.replace(/_/g, " ").toLowerCase()}`}>
      {showValue ? (
        <div className="mb-1 flex items-baseline justify-between gap-2">
          <span className="label-caps">{label}</span>
          <span className={cn("text-xs font-semibold tabular", LEVEL_TEXT[lv])}>
            {s === null ? "—" : s}
            <span className="font-normal text-subtle">/100 · {lv.replace(/_/g, " ").toLowerCase()}</span>
          </span>
        </div>
      ) : null}
      <div className={cn("flex gap-[3px]", size === "sm" ? "h-1" : "h-1.5")} aria-hidden>
        {Array.from({ length: 10 }, (_, i) => (
          <span key={i} className={cn("flex-1 rounded-[1px] transition-colors duration-300", i < filled ? LEVEL_BG[lv] : "bg-surface-3")} style={{ transitionDelay: `${i * 25}ms` }} />
        ))}
      </div>
    </div>
  );
}

/** A plain 0–100 bar with an optional inverted colour scale (lower is better). */
export function ScoreBar({ value, inverted = false, className, label }: { value: number | null; inverted?: boolean; className?: string; label: string }) {
  const v = value === null ? null : Math.max(0, Math.min(100, value));
  const eff = v === null ? null : inverted ? 100 - v : v;
  const tone = eff === null ? "bg-subtle" : eff >= 70 ? "bg-good" : eff >= 52 ? "bg-ok" : eff >= 35 ? "bg-warn" : "bg-bad";
  return (
    <div className={cn("h-1 w-full overflow-hidden rounded-full bg-surface-3", className)} role="img" aria-label={`${label}: ${v === null ? "unavailable" : `${v} out of 100`}`}>
      <div className={cn("h-full rounded-full transition-[width] duration-500 ease-out", tone)} style={{ width: `${v ?? 0}%` }} />
    </div>
  );
}
