"use client";

import { useEffect, useRef } from "react";
import { ChevronDown } from "lucide-react";

/** Closed on each visit; an explicit deep link still opens its requested detail section. */
export function AdvancedDetails({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const openForHash = () => {
      let id: string;
      try { id = decodeURIComponent(window.location.hash.slice(1)); } catch { return; }
      if (!id) return;
      const target = document.getElementById(id);
      if (target && el.contains(target)) {
        el.open = true;
        requestAnimationFrame(() => target.scrollIntoView({ block: "start" }));
      }
    };
    openForHash();
    window.addEventListener("hashchange", openForHash);
    return () => window.removeEventListener("hashchange", openForHash);
  }, []);
  return <details ref={ref} id="advanced" className="group/adv scroll-mt-20" data-testid="advanced-details">
    <summary className="surface-panel flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-core [&::-webkit-details-marker]:hidden" data-testid="advanced-toggle">
      <ChevronDown className="size-4 shrink-0 transition-transform group-open/adv:rotate-180" aria-hidden />
      <span>Advanced details</span>
      <span className="ml-auto hidden truncate text-xs font-normal text-muted-foreground sm:block group-open/adv:hidden">Evidence, profit inputs, history and notes</span>
      <span className="ml-auto hidden text-xs font-normal text-muted-foreground group-open/adv:inline">Hide</span>
    </summary>
    <div className="mt-4 space-y-5">{children}</div>
  </details>;
}
