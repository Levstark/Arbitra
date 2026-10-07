import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export function StatCard({ label, value, sub, icon: Icon, className }: { label: string; value: React.ReactNode; sub?: React.ReactNode; icon?: LucideIcon; className?: string }) {
  return (
    <div className={cn("surface-panel flex min-w-0 flex-col gap-1.5 rounded-lg px-4 py-3", className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="label-caps truncate">{label}</span>
        {Icon ? <Icon className="size-3.5 shrink-0 text-core/70" aria-hidden /> : null}
      </div>
      <div className="text-2xl font-semibold tracking-tight tabular">{value}</div>
      {sub ? <div className="truncate text-[11px] text-muted-foreground">{sub}</div> : null}
    </div>
  );
}
