"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BarChart3, Bookmark, Inbox, MousePointerClick, Plus, ScanSearch, Sparkles, Store, Workflow, Zap } from "lucide-react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { MOBILE_TABS, isActive } from "./nav-items";

const QUICK = [
  { href: "/data", label: "Capture data", sub: "Import Seller Hub, research, trends", icon: Inbox },
  { href: "/companion", label: "Browser capture", sub: "What you saw on a page", icon: MousePointerClick },
  { href: "/analyst", label: "Ask the analyst", sub: "Grounded answers", icon: Sparkles },
  { href: "/agents", label: "Run agents", sub: "ARBITRA CORE verdict", icon: Workflow },
  { href: "/calculator", label: "Profit check", sub: "Fees, margin, break-even", icon: BarChart3 },
  { href: "/signals", label: "Signals", sub: "What changed", icon: Zap },
  { href: "/sellers", label: "Sellers", sub: "Research a competitor", icon: Store },
  { href: "/watchlist", label: "Watchlist", sub: "Products you track", icon: Bookmark },
] as const;

/** Phone navigation: the intelligence core + Market / Analyst / Agents, with quick analyse & capture in the middle. */
export function MobileTabbar() {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [left, right] = [MOBILE_TABS.slice(0, 2), MOBILE_TABS.slice(2)];
  const tab = (t: (typeof MOBILE_TABS)[number]) => {
    const on = isActive(pathname, t.href);
    return (
      <Link key={t.href} href={t.href} aria-current={on ? "page" : undefined} className={cn("relative flex min-h-[58px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-sm text-[10.5px] font-medium focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-ring", on ? "text-core" : "text-muted-foreground")}>
        <t.icon className="size-5" aria-hidden />
        {on ? <span className="absolute top-0 h-px w-8 bg-core shadow-[0_0_8px_var(--core)]" aria-hidden /> : null}
        {t.label}
      </Link>
    );
  };
  return (
    <>
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-border/80 bg-background/95 shadow-[0_-8px_30px_-15px_color-mix(in_oklch,var(--core)_20%,transparent)] backdrop-blur-md lg:hidden" aria-label="Quick navigation" data-testid="mobile-tabbar">
        <div className="mx-auto flex max-w-lg items-stretch px-2">
          {left.map(tab)}
          <div className="flex flex-1 items-center justify-center">
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="relative flex size-14 -translate-y-2 items-center justify-center rounded-full border border-core/65 bg-background text-core shadow-[0_0_18px_color-mix(in_oklch,var(--core)_25%,transparent),inset_0_0_14px_color-mix(in_oklch,var(--core)_16%,transparent)] transition-colors hover:bg-core/10 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
              aria-label="Quick analyse and capture"
              data-testid="quick-actions"
            >
              <span className="absolute inset-1 rounded-full border border-core/30" aria-hidden />
              <span className="absolute inset-2 rounded-full border border-dashed border-core/40" aria-hidden />
              <Plus className="size-6" aria-hidden />
            </button>
          </div>
          {right.map(tab)}
        </div>
      </nav>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" title="Quick analyse and capture" className="gap-4 px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto h-1 w-10 rounded-full bg-border-strong" aria-hidden />
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!url.trim()) return;
              setOpen(false);
              router.push(`/analyse?url=${encodeURIComponent(url.trim())}`);
            }}
          >
            <label htmlFor="quick-url" className="label-caps">
              Quick analyse
            </label>
            <div className="flex min-w-0 gap-2">
              <Input className="min-w-0" id="quick-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Amazon link or ASIN" inputMode="url" autoComplete="off" />
              <Button type="submit" disabled={!url.trim()}>
                <ScanSearch /> Analyse
              </Button>
            </div>
          </form>
          <div className="grid grid-cols-2 gap-2">
            {QUICK.map((q) => (
              <Link key={q.href} href={q.href} onClick={() => setOpen(false)} className="surface-panel flex min-h-16 min-w-0 items-start gap-2.5 rounded-lg p-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                <q.icon className="mt-0.5 size-4 shrink-0 text-core" aria-hidden />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{q.label}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{q.sub}</span>
                </span>
              </Link>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
