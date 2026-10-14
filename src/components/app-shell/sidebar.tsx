"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { NAV_GROUPS, isActive, type NavItem } from "./nav-items";

export function Logo({ compact = false, mobile = false }: { compact?: boolean; mobile?: boolean }) {
  return (
    <Link href="/dashboard" aria-label={compact || mobile ? "ARBITRA" : undefined} className={cn("inline-flex shrink-0 items-center gap-3 rounded-md py-1", mobile ? "gap-2" : "px-2")}>
      <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden className="shrink-0 text-core">
        <circle cx="16" cy="16" r="14.5" fill="var(--background)" stroke="currentColor" strokeOpacity="0.7" strokeWidth="0.7" />
        <circle cx="16" cy="16" r="11.8" fill="none" stroke="currentColor" strokeOpacity="0.45" strokeWidth="0.6" strokeDasharray="1 2" />
        <path d="M9.5 22 L16 9 L22.5 22 M12.2 17 H19.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M16 0.5 V3 M16 29 V31.5 M0.5 16 H3 M29 16 H31.5" stroke="currentColor" strokeOpacity="0.55" strokeWidth="0.6" />
      </svg>
      {compact ? null : (
        <span className={cn("flex flex-col leading-none", mobile && "hidden min-[375px]:flex")}>
          <span className={cn("font-mono text-[13px] font-semibold tracking-[0.32em]", mobile && "text-[11px] tracking-[0.25em]")}>ARBITRA</span>
          {mobile ? null : <span aria-hidden="true" className="mt-1.5 font-mono text-[8px] tracking-[0.2em] text-subtle uppercase">commerce intelligence</span>}
        </span>
      )}
    </Link>
  );
}

export function NavLinks({ unreadAlerts = 0, onNavigate }: { unreadAlerts?: number; onNavigate?: () => void }) {
  const pathname = usePathname();
  const navRef = useRef<HTMLElement>(null);
  // keep the current page visible in a long, scrolling sidebar (e.g. Data Inbox on a 900px screen)
  // (scrollTop on the scroll container, not scrollIntoView — that would move the browser's
  // sequential-focus starting point past the skip link)
  useEffect(() => {
    const nav = navRef.current;
    const box = nav?.parentElement;
    const active = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!box || !active || box.scrollHeight <= box.clientHeight) return;
    const top = active.offsetTop - box.offsetTop;
    if (top < box.scrollTop || top + active.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = Math.max(0, top - box.clientHeight / 2);
  }, [pathname]);
  const item = (n: NavItem) => {
    const on = isActive(pathname, n.href);
    return (
      <Link
        key={n.href}
        href={n.href}
        onClick={onNavigate}
        aria-current={on ? "page" : undefined}
        className={cn(
          "group relative flex min-h-10 items-center gap-3 rounded-md border border-transparent px-2.5 py-2 text-[13px] font-medium transition-colors lg:min-h-8 lg:py-1.5",
          on ? "border-core/15 bg-core/[0.07] text-foreground shadow-[inset_12px_0_18px_-15px_var(--core)]" : "text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-foreground",
        )}
      >
        {on ? <span className="absolute inset-y-1.5 -left-px w-[2px] rounded-full bg-core shadow-[0_0_9px_var(--core)]" aria-hidden /> : null}
        <n.icon className={cn("size-4 shrink-0", on ? "text-core" : "text-subtle group-hover:text-muted-foreground")} aria-hidden />
        <span className="flex-1 truncate">{n.label}</span>
        {n.href === "/alerts" && unreadAlerts > 0 ? (
          <span className="rounded-full bg-core px-1.5 font-mono text-[10px] font-semibold text-primary-foreground tabular" aria-label={`${unreadAlerts} unread`}>
            {unreadAlerts}
          </span>
        ) : null}
      </Link>
    );
  };
  return (
    <nav ref={navRef} className="flex flex-col gap-4" aria-label="Main">
      {NAV_GROUPS.map((g) => (
        <div key={g.id} className="flex flex-col gap-0.5">
          <div className="mb-1 flex items-center gap-2 px-2.5">
            <p className="label-caps shrink-0 text-[9px]">{g.label}</p>
            <span className="h-px flex-1 bg-border/75" aria-hidden />
          </div>
          {g.items.map(item)}
        </div>
      ))}
    </nav>
  );
}

export function Sidebar({ unreadAlerts, mode = "unavailable" }: { unreadAlerts: number; mode?: "demo" | "live" | "unavailable" }) {
  const state = mode === "demo" ? "Demo" : mode === "live" ? "Real evidence" : "No source";
  return (
    <aside className="sticky top-0 hidden h-dvh w-[248px] shrink-0 flex-col border-r border-sidebar-border bg-sidebar lg:flex" aria-label="Sidebar">
      <div className="mx-3 flex h-[68px] shrink-0 items-center border-b border-border/60">
        <Logo />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 [scrollbar-width:thin]">
        <NavLinks unreadAlerts={unreadAlerts} />
      </div>
      <div className="shrink-0 border-t border-sidebar-border px-5 py-2.5" title="Research aid only. Sources and estimates are labelled; sales and profit are never guaranteed.">
        <div className="flex items-center justify-between gap-2 font-mono text-[9px] tracking-[0.14em] uppercase">
          <span className="text-subtle">Data source</span>
          <span className={cn("flex items-center gap-1.5", mode === "demo" ? "text-warn" : mode === "live" ? "text-good" : "text-bad")}>
            <span className="size-1.5 rounded-full bg-current" aria-hidden />{state}
          </span>
        </div>
        <p className="mt-1 text-[10px] leading-snug text-subtle">Research aid — never a guarantee.</p>
      </div>
    </aside>
  );
}
