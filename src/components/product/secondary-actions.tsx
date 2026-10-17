import { Ellipsis } from "lucide-react";

/**
 * Lower-priority product controls (analyst, agents, save, alerts, refresh, listing studios). With the
 * research summary on the page they sit in a compact "More actions" menu so they never compete with
 * the one primary action; on the classic page (demo data, earlier snapshots) they stay in a row.
 */
export function SecondaryActions({ children, collapsed = true }: { children: React.ReactNode; collapsed?: boolean }) {
  if (!collapsed) return <div className="flex flex-wrap items-center gap-2" data-testid="product-actions">{children}</div>;
  return (
    <details className="relative shrink-0" data-testid="product-secondary-actions">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md border border-border px-3 text-xs font-medium text-muted-foreground hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-core [&::-webkit-details-marker]:hidden">
        <Ellipsis className="size-4" aria-hidden />
        <span>More actions</span>
      </summary>
      <div className="absolute top-full right-0 z-30 mt-2 flex w-64 max-w-[calc(100vw-3rem)] flex-wrap gap-2 rounded-lg border border-border-strong bg-card p-3 shadow-lg [&>a]:min-h-11 [&>button]:min-h-11">{children}</div>
    </details>
  );
}
