import { TREND_META, type TrendCode } from "@/lib/domain/sales";
import { Badge } from "@/components/ui/badge";

export function TrendBadge({ code, reason }: { code: TrendCode | null; reason?: string }) {
  if (!code) return <Badge variant="muted" title={reason}>Trend unavailable</Badge>;
  const m = TREND_META[code];
  const variant = m.tone === "good" ? "good" : m.tone === "neutral" ? "info" : m.tone === "warn" ? "warn" : "bad";
  return (
    <Badge variant={variant} title={reason} className="uppercase tracking-wide text-[10px] font-semibold">
      <span aria-hidden>{m.icon}</span> {m.label}
    </Badge>
  );
}
