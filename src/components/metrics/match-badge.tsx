import { bandFor } from "@/lib/domain/matcher";
import { Badge } from "@/components/ui/badge";

const VARIANT = { exact: "good", high: "info", likely: "ok", similar: "warn", low: "muted" } as const;

export function MatchBadge({ score, showLabel = true }: { score: number | null | undefined; showLabel?: boolean }) {
  if (score === null || score === undefined) return <Badge variant="muted">No match</Badge>;
  const b = bandFor(score);
  return (
    <Badge variant={VARIANT[b.band]} className="tabular">
      {score}%{showLabel ? ` · ${b.label}` : ""}
    </Badge>
  );
}
