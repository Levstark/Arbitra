import { cn } from "@/lib/utils";

export type StatusTone = "live" | "good" | "warn" | "bad" | "info" | "idle";
const DOT: Record<StatusTone, string> = { live: "bg-core text-core", good: "bg-good text-good", warn: "bg-warn text-warn", bad: "bg-bad text-bad", info: "bg-info text-info", idle: "bg-subtle text-subtle" };

/**
 * A status light. `pulse` is only for something genuinely in progress right now (a scan, a run).
 * The label is always available to screen readers.
 */
export function StatusDot({ tone, label, pulse = false, className, showLabel = false }: { tone: StatusTone; label: string; pulse?: boolean; className?: string; showLabel?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      <span className={cn("inline-block size-1.5 shrink-0 rounded-full", DOT[tone], pulse && "animate-pulse-dot")} aria-hidden />
      <span className={showLabel ? "text-[11px] text-muted-foreground" : "sr-only"}>{label}</span>
    </span>
  );
}

const DAY = 86_400_000;
export type FreshnessBand = "fresh" | "recent" | "aging" | "stale" | "unknown";

export function freshnessBand(at: string | Date | null | undefined, now: Date): FreshnessBand {
  if (!at) return "unknown";
  const t = typeof at === "string" ? Date.parse(at) : at.getTime();
  if (!Number.isFinite(t)) return "unknown";
  const days = (now.getTime() - t) / DAY;
  return days < 2 ? "fresh" : days < 7 ? "recent" : days <= 28 ? "aging" : "stale";
}

export function relativeAge(at: string | Date | null | undefined, now: Date): string {
  if (!at) return "never";
  const t = typeof at === "string" ? Date.parse(at) : at.getTime();
  if (!Number.isFinite(t)) return "unknown";
  const mins = Math.max(0, Math.round((now.getTime() - t) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d < 60 ? `${d}d ago` : `${Math.round(d / 30)}mo ago`;
}

const BAND_TONE: Record<FreshnessBand, StatusTone> = { fresh: "good", recent: "info", aging: "warn", stale: "bad", unknown: "idle" };

/** How old a piece of evidence is, with a colour that means the same everywhere. */
export function Freshness({ at, now, label, className }: { at: string | Date | null | undefined; now: Date; label?: string; className?: string }) {
  const band = freshnessBand(at, now);
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[11px] text-muted-foreground tabular", className)} title={typeof at === "string" ? at : at?.toISOString()}>
      <StatusDot tone={BAND_TONE[band]} label={band} />
      {label ? <span>{label}</span> : null}
      <span>{relativeAge(at, now)}</span>
      <span className="text-subtle">· {band}</span>
    </span>
  );
}

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return <kbd className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded border border-border-strong/70 bg-surface-2 px-1 font-mono text-[10px] text-muted-foreground", className)}>{children}</kbd>;
}
