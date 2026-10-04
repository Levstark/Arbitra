"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { NAV, TOOLS } from "./nav-items";

export function Logo() {
  return (
    <Link href="/dashboard" className="flex items-center gap-2.5 px-2">
      <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
        <rect width="32" height="32" rx="8" fill="var(--primary)" />
        <path d="M9 22 L16 9 L23 22" fill="none" stroke="var(--primary-foreground)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M12 17.5 H20" stroke="var(--primary-foreground)" strokeWidth="2.6" strokeLinecap="round" />
      </svg>
      <span className="text-[15px] font-semibold tracking-tight">Arbitra</span>
    </Link>
  );
}

export function NavLinks({ unreadAlerts = 0, onNavigate }: { unreadAlerts?: number; onNavigate?: () => void }) {
  const pathname = usePathname();
  const active = (href: string) => pathname === href || pathname.startsWith(`${href}/`) || (href === "/analyse" && pathname.startsWith("/products/"));
  const item = (n: { href: string; label: string; icon: React.ComponentType<{ className?: string }> }) => (
    <Link
      key={n.href}
      href={n.href}
      onClick={onNavigate}
      className={cn(
        "group flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors",
        active(n.href) ? "bg-sidebar-accent text-foreground" : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-foreground",
      )}
    >
      <n.icon className={cn("size-4", active(n.href) ? "text-primary" : "opacity-70 group-hover:opacity-100")} />
      <span className="flex-1">{n.label}</span>
      {n.href === "/alerts" && unreadAlerts > 0 ? (
        <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground tabular">{unreadAlerts}</span>
      ) : null}
    </Link>
  );
  return (
    <nav className="flex flex-col gap-0.5">
      {NAV.map(item)}
      <div className="mt-5 mb-1 px-2.5 text-[10px] font-semibold tracking-wider text-muted-foreground/70 uppercase">Tools</div>
      {TOOLS.map(item)}
    </nav>
  );
}

export function Sidebar({ unreadAlerts }: { unreadAlerts: number }) {
  return (
    <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col gap-6 border-r border-sidebar-border bg-sidebar px-3 py-5 lg:flex">
      <Logo />
      <NavLinks unreadAlerts={unreadAlerts} />
      <div className="mt-auto px-2 text-[11px] leading-relaxed text-muted-foreground/70">
        Research aid only. Estimates are labelled; nothing here guarantees sales or profit.
      </div>
    </aside>
  );
}
