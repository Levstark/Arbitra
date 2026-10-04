import type { LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export function StatCard({ label, value, sub, icon: Icon, className }: { label: string; value: React.ReactNode; sub?: React.ReactNode; icon?: LucideIcon; className?: string }) {
  return (
    <Card className={cn("gap-2 px-5 py-4", className)}>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{label}</span>
        {Icon ? <Icon className="size-4 opacity-60" /> : null}
      </div>
      <div className="text-2xl font-semibold tracking-tight tabular">{value}</div>
      {sub ? <div className="text-xs text-muted-foreground">{sub}</div> : null}
    </Card>
  );
}
