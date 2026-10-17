"use client";

import { useEffect, useRef } from "react";
import { ChevronDown } from "lucide-react";

const KEY = "arbitra.advanced";

/**
 * "Advanced details" — every detail section of the product page, closed by default so the first
 * screen stays short. Opens when the user asks, when a link points at a section inside it
 * (e.g. #profit), and remembers the choice in this browser (best-effort: storage may be blocked).
 */
export function AdvancedDetails({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  // an open done by code (hash link, remembered choice) isn't saved as the user's choice; holds the
  // state code set until its toggle event arrives (events coalesce, so compare the final state)
  const auto = useRef<boolean | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let remembered = false;
    try {
      remembered = window.localStorage.getItem(KEY) === "open";
    } catch {
      // storage blocked (private window, previews) — stay closed
    }
    const openForHash = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (!id) return false;
      const target = document.getElementById(id);
      if (target && el.contains(target)) {
        if (!el.open) auto.current = true;
        el.open = true;
        requestAnimationFrame(() => target.scrollIntoView({ block: "start" }));
        return true;
      }
      return false;
    };
    if (!openForHash() && remembered) {
      auto.current = true;
      el.open = true;
    }
    const onHash = () => void openForHash();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return (
    <details
      ref={ref}
      id="advanced"
      className="group/adv scroll-mt-20"
      data-testid="advanced-details"
      onToggle={(e) => {
        const isOpen = (e.currentTarget as HTMLDetailsElement).open;
        if (auto.current !== null) {
          const set = auto.current;
          auto.current = null;
          if (isOpen === set) return;
        }
        try {
          window.localStorage.setItem(KEY, isOpen ? "open" : "closed");
        } catch {
          // best-effort only
        }
      }}
    >
      <summary className="surface-panel flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-core [&::-webkit-details-marker]:hidden" data-testid="advanced-toggle">
        <ChevronDown className="size-4 shrink-0 transition-transform group-open/adv:rotate-180" aria-hidden />
        <span>Advanced details</span>
        <span className="ml-auto truncate text-xs font-normal text-muted-foreground group-open/adv:hidden">Every period, evidence, profit inputs, listings, history and notes</span>
        <span className="ml-auto hidden text-xs font-normal text-muted-foreground group-open/adv:inline">Hide</span>
      </summary>
      <div className="mt-4 space-y-5">{children}</div>
    </details>
  );
}
