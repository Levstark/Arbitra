import { VERDICTS, type VerdictCode } from "@/lib/domain/scoring";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export const VERDICT_VARIANT = {
  excellent: "excellent",
  good: "good",
  ok: "ok",
  warn: "warn",
  bad: "bad",
  muted: "muted",
} as const;

export function VerdictBadge({ code, size = "sm", className }: { code: VerdictCode | string; size?: "sm" | "lg"; className?: string }) {
  const v = VERDICTS[code as VerdictCode] ?? VERDICTS.INSUFFICIENT_DATA;
  return (
    <Badge variant={VERDICT_VARIANT[v.tone]} className={cn(size === "lg" ? "px-3 py-1 text-sm font-semibold tracking-wide uppercase" : "uppercase tracking-wide text-[10px] font-semibold", className)}>
      <span aria-hidden>{v.emoji}</span> {v.label}
    </Badge>
  );
}
