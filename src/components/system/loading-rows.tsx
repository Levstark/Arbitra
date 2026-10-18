/** A quiet, fixed-height placeholder: no layout shift when the real rows arrive. */
export function LoadingRows({ rows, label }: { rows: number; label: string }) {
  return (
    <div role="status" aria-live="polite" className="space-y-2" data-testid="loading-rows">
      <span className="sr-only">{label}</span>
      <span aria-hidden className="block text-[11px] text-muted-foreground">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} aria-hidden className="block h-9 animate-pulse rounded-md bg-surface-2/70" />
      ))}
    </div>
  );
}
