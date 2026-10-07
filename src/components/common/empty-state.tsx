import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** "Nothing here yet" — says what's missing and how to get it. Never shows fake placeholder data. */
export function EmptyState({ icon: Icon, title, description, action, className }: { icon: LucideIcon; title: string; description?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border-strong/60 bg-surface-1/40 px-6 py-12 text-center", className)}>
      <div className="flex size-10 items-center justify-center rounded-md border border-border bg-surface-2">
        <Icon className="size-5 text-core/80" aria-hidden />
      </div>
      <div className="space-y-1">
        <p className="font-medium">{title}</p>
        {description ? <p className="mx-auto max-w-md text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}
