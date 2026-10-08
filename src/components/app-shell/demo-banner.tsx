"use client";

import Link from "next/link";
import { Popover } from "radix-ui";
import { FlaskConical, X } from "lucide-react";

/** A persistent, compact data-source label; its explanation is available on demand. */
export function DemoBanner({ reason }: { reason?: string }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-warn/50 bg-background px-2.5 font-mono text-[9px] font-semibold tracking-[0.12em] text-warn transition-colors hover:bg-warn/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          aria-label="Demo data — view data source details"
          data-testid="data-mode"
        >
          <span className="size-1.5 rounded-full bg-warn shadow-[0_0_7px_color-mix(in_oklch,var(--warn)_60%,transparent)]" aria-hidden />
          <span>DEMO<span className="sr-only"> DATA</span></span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={10} collisionPadding={12} aria-label="Demo data details" className="z-50 w-80 max-w-[calc(100vw-24px)] rounded-lg border border-warn/30 bg-popover p-4 shadow-xl shadow-black/40">
          <div className="mb-2 flex items-center gap-2 pr-5 font-mono text-[11px] tracking-[0.1em] text-warn">
            <FlaskConical className="size-4" aria-hidden /> DEMO DATA
          </div>
          <p className="text-sm leading-relaxed text-foreground">Everything shown is generated sample data, not real Amazon or eBay data.</p>
          {reason ? <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{reason}</p> : null}
          <Link href="/settings#data-sources" className="mt-3 inline-flex text-xs font-medium text-core underline underline-offset-4">Connect eBay for live data</Link>
          <Popover.Close className="absolute top-2 right-2 flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring" aria-label="Close data source details"><X className="size-4" aria-hidden /></Popover.Close>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
