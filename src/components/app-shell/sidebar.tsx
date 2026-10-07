"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { NAV_GROUPS, isActive, type NavItem } from "./nav-items";

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <Link href="/dashboard" className="flex items-center gap-2.5 rounded-md px-2 py-1">
      <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
        <rect x="0.5" y="0.5" width="31" height="31" rx="7.5" fill="var(--surface-2)" stroke="var(--border-strong)" />
        <path d="M9 22 L16 9 L23 22" fill="none" stroke="var(--core)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M12 17.5 H20" stroke="var(--core)" strokeWidth="2.2" strokeLinecap="round" />
        <circle cx="16" cy="9" r="1.6" fill="var(--core)" />
      </svg>
      {compact ? null : (
        <span className="flex flex-col leading-none">
          <span className="text-[15px] font-semibold tracking-tight">Arbitra</span>
          <span className="mt-0.5 font-mono text-[9px] tracking-[0.18em] text-subtle uppercase">commerce intelligence</span>
        </span>
      )}
    <span className="sr-only"> — Command Center</span>
    </Link>
  );
}

export function NavLinks({ unreadAlerts = 0, onNavigate }: { unreadAlerts?: number; onNavigate?: () => void }) {
  const pathname = usePathname();
  const item = (n: NavItem) => {
    const on = isActive(pathname, n.href);
    return (
      <Link
        key={n.href}
        href={n.href}
        onClick={onNavigate}
        aria-current={on ? "page" : undefined}
        className={cn(
          "group relative flex min-h-9 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors lg:min-h-0",
          on ? "bg-sidebar-accent text-foreground" : "text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-foreground",
        )}
      >
        {on ? <span className="absolute inset-y-1.5 left-0 w-[2px] rounded-full bg-core" aria-hidden /> : null}
        <n.icon className={cn("size-4 shrink-0", on ? "text-core" : "opacity-65 group-hover:opacity-100")} aria-hidden />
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
    <nav className="flex flex-col gap-4" aria-label="Main">
      {NAV_GROUPS.map((g) => (
        <div key={g.id} className="flex flex-col gap-0.5">
          <p className="label-caps px-2.5 pb-1 text-[9.5px]">{g.label}</p>
          {g.items.map(item)}
        </div>
      ))}
    </nav>
  );
}

export function Sidebar({ unreadAlerts }: { unreadAlerts: number }) {
  return (
    <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col gap-5 overflow-y-auto border-r border-sidebar-border bg-sidebar px-3 py-4 lg:flex" aria-label="Sidebar">
      <Logo />
      <NavLinks unreadAlerts={unreadAlerts} />
      <p className="mt-auto px-2 text-[11px] leading-relaxed text-subtle">Research aid only. Every figure shows its source; estimates are labelled and nothing here guarantees sales or profit.</p>
    </aside>
  );
}
