import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { CONNECTOR_STATUS_LABELS, type ConnectorStatus } from "@/lib/external/types";
import type { ExternalFreshness } from "@/lib/external/contract";

const VARIANT: Record<ConnectorStatus, "good" | "muted" | "bad" | "warn" | "info"> = {
  CONNECTED: "good",
  NOT_CONFIGURED: "muted",
  ERROR: "bad",
  RATE_LIMITED: "warn",
  OPTIONAL: "info",
};

/** CONNECTED / NOT CONFIGURED / ERROR / RATE LIMITED / OPTIONAL — the only states a connector shows. */
export function ConnectorStatusChip({ status, className, ...rest }: { status: ConnectorStatus; className?: string } & React.ComponentProps<"span">) {
  return (
    <Badge variant={VARIANT[status]} className={cn("font-mono tracking-[0.04em]", className)} {...rest}>
      {CONNECTOR_STATUS_LABELS[status]}
    </Badge>
  );
}

const FRESH_CLASS: Record<ExternalFreshness, string> = {
  FRESH: "text-good",
  RECENT: "text-info",
  AGING: "text-warn",
  STALE: "text-bad",
  UNKNOWN: "text-muted-foreground",
};

/** Freshness against the provider's own stale window (FX after 3 days, news after 7, YouTube after 14…). */
export function ExternalFreshnessLabel({ freshness, className }: { freshness: ExternalFreshness; className?: string }) {
  return <span className={cn("font-mono text-[10.5px] tracking-[0.04em]", FRESH_CLASS[freshness], className)}>{freshness === "UNKNOWN" ? "NO DATA YET" : freshness}</span>;
}

export function ago(at: string | null | undefined, now: Date): string {
  if (!at) return "never";
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return "unknown";
  const mins = Math.max(0, Math.round((now.getTime() - t) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d < 60 ? `${d}d ago` : `${Math.round(d / 30)}mo ago`;
}
