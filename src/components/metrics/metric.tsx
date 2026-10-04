import type { Sourced } from "@/lib/domain/types";
import { cn } from "@/lib/utils";
import { SourceBadge } from "./source-badge";

/** Label + value + where the value came from. Null values render as "Data unavailable". */
export function Metric<T>({
  label,
  value,
  format,
  className,
  showSource = true,
  size = "md",
}: {
  label: string;
  value: Sourced<T> | null | undefined;
  format?: (v: T) => React.ReactNode;
  className?: string;
  showSource?: boolean;
  size?: "sm" | "md" | "lg";
}) {
  const v = value?.value ?? null;
  return (
    <div className={cn("min-w-0 space-y-1", className)}>
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span>{label}</span>
        {showSource && value ? <SourceBadge source={value.source} confidence={value.confidence} note={value.note} /> : null}
      </div>
      <div className={cn("tabular", size === "lg" ? "text-2xl font-semibold tracking-tight" : size === "sm" ? "text-sm font-medium" : "text-base font-semibold")}>
        {v === null ? <span className="text-sm font-normal text-muted-foreground italic">Data unavailable</span> : format ? format(v as T) : String(v)}
      </div>
    </div>
  );
}

export function KeyValue({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-start justify-between gap-4 py-1.5 text-sm", className)}>
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 text-right font-medium break-words tabular">{children ?? <span className="font-normal text-muted-foreground italic">Data unavailable</span>}</span>
    </div>
  );
}
