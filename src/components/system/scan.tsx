import { cn } from "@/lib/utils";

/**
 * Shown ONLY while real work is in progress (a request is pending): a scanning bar and what is
 * being done. It never pretends to report progress it doesn't have.
 */
export function ScanLoader({ label, detail, className, ...rest }: { label: string; detail?: React.ReactNode; className?: string } & React.ComponentProps<"div">) {
  return (
    <div role="status" aria-live="polite" className={cn("surface-panel overflow-hidden rounded-lg", className)} {...rest}>
      <div className="relative h-0.5 overflow-hidden bg-surface-3">
        <span className="absolute inset-y-0 left-0 w-1/3 animate-scan bg-gradient-to-r from-transparent via-core to-transparent" />
      </div>
      <div className="px-4 py-3">
        <p className="text-sm font-medium">{label}</p>
        {detail ? <div className="mt-0.5 text-xs text-muted-foreground">{detail}</div> : null}
      </div>
    </div>
  );
}
