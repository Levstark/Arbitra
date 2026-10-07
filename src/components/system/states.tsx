import { AlertOctagon } from "lucide-react";
import { cn } from "@/lib/utils";

/** A failure the user can understand and act on (never a raw stack). */
export function ErrorState({ title, detail, action, className }: { title: string; detail?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div role="alert" className={cn("flex items-start gap-3 rounded-lg border border-bad/35 bg-bad/[0.07] px-4 py-3", className)}>
      <AlertOctagon className="mt-0.5 size-4 shrink-0 text-bad" aria-hidden />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-medium text-bad">{title}</p>
        {detail ? <div className="text-xs text-muted-foreground">{detail}</div> : null}
        {action ? <div className="pt-1">{action}</div> : null}
      </div>
    </div>
  );
}
