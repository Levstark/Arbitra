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
      <Link key={t.href} href={t.href} aria-current={on ? "page" : undefined} className={cn("flex min-h-12 flex-1 flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium", on ? "text-core" : "text-muted-foreground")}>
        <t.icon className="size-5" aria-hidden />
        {t.label}
      </Link>
    );
  };
  return (
    <>
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-border/80 bg-background/90 backdrop-blur-md lg:hidden" aria-label="Quick navigation" data-testid="mobile-tabbar">
        <div className="mx-auto flex max-w-lg items-stretch px-2">
          {left.map(tab)}
          <div className="flex flex-1 items-center justify-center">
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="flex size-12 -translate-y-3 items-center justify-center rounded-full border border-core/50 bg-surface-2 text-core shadow-[0_8px_24px_-8px_color-mix(in_oklch,var(--core)_60%,transparent)]"
              aria-label="Quick analyse and capture"
              data-testid="quick-actions"
            >
              <Plus className="size-6" aria-hidden />
            </button>
          </div>
          {right.map(tab)}
        </div>
      </nav>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" title="Quick analyse and capture" className="gap-4 px-4 pt-4 pb-6">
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
            <div className="flex gap-2">
              <Input id="quick-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Amazon link or ASIN" inputMode="url" autoComplete="off" />
              <Button type="submit" disabled={!url.trim()}>
                <ScanSearch /> Analyse
              </Button>
            </div>
          </form>
          <div className="grid grid-cols-2 gap-2">
            {QUICK.map((q) => (
              <Link key={q.href} href={q.href} onClick={() => setOpen(false)} className="surface-panel flex min-h-16 items-start gap-2.5 rounded-lg p-3">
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
