import { cn } from "@/lib/utils";

export type ScoreKind = "higher-better" | "lower-better";

export function scoreTone(score: number | null | undefined, kind: ScoreKind = "higher-better"): "good" | "ok" | "warn" | "bad" | "muted" {
  if (score === null || score === undefined) return "muted";
  const s = kind === "higher-better" ? score : 100 - score;
  if (s >= 70) return "good";
  if (s >= 52) return "ok";
  if (s >= 35) return "warn";
  return "bad";
}

const BAR: Record<string, string> = { good: "bg-good", ok: "bg-ok", warn: "bg-warn", bad: "bg-bad", muted: "bg-muted-foreground/40" };
const TEXT: Record<string, string> = { good: "text-good", ok: "text-ok", warn: "text-warn", bad: "text-bad", muted: "text-muted-foreground" };

/** A labelled 0–100 meter. For "lower-better" scores (competition, risk) the colour inverts. */
export function ScoreMeter({ label, score, kind = "higher-better", hint, className }: { label: string; score: number | null | undefined; kind?: ScoreKind; hint?: string; className?: string }) {
  const tone = scoreTone(score, kind);
  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="label-caps text-[10px]">
          {label}
          {hint ? <span className="ml-1 text-[10px] normal-case">({hint})</span> : null}
        </span>
        <span className={cn("font-mono text-sm font-semibold tabular", score === null || score === undefined ? "text-muted-foreground" : "text-foreground")}>
          {score === null || score === undefined ? "—" : score}
          <span className="text-xs font-normal text-muted-foreground">/100</span>
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3" role="presentation">
        <div className={cn("h-full rounded-full transition-all", BAR[tone])} style={{ width: `${Math.max(0, Math.min(100, score ?? 0))}%` }} />
      </div>
    </div>
  );
}

export function ScoreNumber({ score, kind = "higher-better", className }: { score: number | null | undefined; kind?: ScoreKind; className?: string }) {
  const tone = scoreTone(score, kind);
  return <span className={cn("font-semibold tabular", TEXT[tone], className)}>{score === null || score === undefined ? "—" : score}</span>;
}

/** Circular opportunity score. */
export function ScoreRing({ score, size = 112 }: { score: number | null; size?: number }) {
  const r = (size - 12) / 2;
  const c = 2 * Math.PI * r;
  const tone = scoreTone(score);
  const stroke = { good: "var(--good)", ok: "var(--ok)", warn: "var(--warn)", bad: "var(--bad)", muted: "var(--muted-foreground)" }[tone];
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={score === null ? "Opportunity score unavailable" : `Opportunity score ${score} out of 100`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--muted)" strokeWidth={8} />
        {score !== null ? (
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={stroke} strokeWidth={8} strokeLinecap="round" strokeDasharray={`${(c * score) / 100} ${c}`} />
        ) : null}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-3xl font-semibold tracking-tight">{score ?? "—"}</span>
        <span className="text-[10px] tracking-wider text-muted-foreground uppercase">/ 100</span>
      </div>
    </div>
  );
}
