import { cn } from "@/lib/utils";
import { DECISION_LABELS, DECISION_TONE, decisionFromAnyVerdict } from "@/lib/analyst/decision";

const TONES = {
  good: "border-good/35 bg-good/10 text-good",
  info: "border-info/35 bg-info/10 text-info",
  warn: "border-warn/35 bg-warn/10 text-warn",
  bad: "border-bad/35 bg-bad/10 text-bad",
  muted: "border-border bg-surface-2 text-muted-foreground",
  core: "border-core/40 bg-core/10 text-core",
} as const;
export type ChipTone = keyof typeof TONES;

const VERDICT_TONE: Record<string, ChipTone> = {
  STRONG_SELL: "good",
  SELL: "good",
  WATCH: "info",
  RESEARCH_MORE: "warn",
  RESEARCH_REQUIRED: "warn",
  AVOID: "bad",
  STRONG_AVOID: "bad",
  INVESTIGATE: "info",
  HIGH_RISK: "bad",
  INSUFFICIENT_DATA: "muted",
  PASS: "good",
  CAUTION: "warn",
  BLOCK: "bad",
};

export function verdictTone(code: string | null | undefined): ChipTone {
  return (code && VERDICT_TONE[code.replace(/ /g, "_").toUpperCase()]) || "muted";
}

/** A verdict as a compact, high-contrast chip (STRONG SELL … STRONG AVOID, PASS / CAUTION / BLOCK). */
/** Engine words that never reach the screen as-is: a missing input reads as what is needed. */
const DISPLAY_WORD: Record<string, string> = { UNKNOWN: "NEEDS EVIDENCE" };
const displayVerdict = (v: string) => DISPLAY_WORD[v.replace(/ /g, "_").toUpperCase()] ?? v.replace(/_/g, " ");

export function VerdictChip({ verdict, size = "sm", tone, className, ...rest }: { verdict: string | null | undefined; size?: "sm" | "md" | "lg"; tone?: ChipTone; className?: string } & React.ComponentProps<"span">) {
  const label = verdict ? displayVerdict(verdict) : "NO VERDICT";
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center rounded-[5px] border font-mono font-semibold tracking-[0.08em] whitespace-nowrap uppercase",
        size === "lg" ? "px-3 py-1.5 text-sm" : size === "md" ? "px-2 py-1 text-xs" : "px-1.5 py-0.5 text-[10.5px]",
        TONES[tone ?? verdictTone(verdict)],
        className,
      )}
      {...rest}
    >
      {label}
    </span>
  );
}

export function Chip({ tone = "muted", children, className, ...rest }: { tone?: ChipTone; children: React.ReactNode; className?: string } & React.ComponentProps<"span">) {
  return (
    <span className={cn("inline-flex w-fit items-center gap-1 rounded-[5px] border px-1.5 py-0.5 text-[11px] leading-tight whitespace-nowrap", TONES[tone], className)} {...rest}>
      {children}
    </span>
  );
}

/**
 * A product verdict shown in Arbitra's one decision vocabulary — SELL / WATCH / AVOID / RESEARCH
 * REQUIRED — whichever engine produced it (analyst, agents, score classification). Words that aren't
 * product decisions (agent HOLD / MIXED, audit PASS) are shown as they are.
 */
export function DecisionChip({ verdict, size = "sm", className, ...rest }: { verdict: string | null | undefined; size?: "sm" | "md" | "lg"; className?: string } & React.ComponentProps<"span">) {
  const d = decisionFromAnyVerdict(verdict);
  if (!d) return <VerdictChip verdict={verdict} size={size} className={className} {...rest} />;
  return <VerdictChip verdict={DECISION_LABELS[d]} tone={DECISION_TONE[d]} size={size} className={className} title={verdict && verdict.replace(/_/g, " ") !== DECISION_LABELS[d] ? `Engine verdict: ${verdict.replace(/_/g, " ")}` : undefined} {...rest} />;
}

/** The decision word for any verdict text (plain string, for headings and streams). */
export function decisionWord(verdict: string | null | undefined): string {
  const d = decisionFromAnyVerdict(verdict);
  return d ? DECISION_LABELS[d] : verdict ? displayVerdict(verdict) : "";
}
