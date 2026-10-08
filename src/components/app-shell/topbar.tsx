"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, LogOut, Menu, ScanSearch, Search, Settings, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Kbd, StatusDot } from "@/components/system/status";
import { cn } from "@/lib/utils";
import { CommandPalette, useCommandPalette } from "./command-palette";
import { DemoBanner } from "./demo-banner";
import { Logo, NavLinks } from "./sidebar";

const MODE = {
  live: { label: "Real evidence", tone: "good", cls: "border-good/35 text-good" },
  demo: { label: "Demo data", tone: "warn", cls: "border-warn/40 text-warn" },
  unavailable: { label: "No source", tone: "bad", cls: "border-bad/40 text-bad" },
} as const;

/** Navigation, search and data provenance stay accessible at every viewport size. */
export function Topbar({ email, mode, reason, unreadAlerts }: { email: string; mode: "demo" | "live" | "unavailable"; reason?: string; unreadAlerts: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const palette = useCommandPalette();
  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }
  const m = MODE[mode];
  return (
    <header className="sticky top-0 z-30 flex h-14 min-w-0 shrink-0 items-center gap-1.5 border-b border-border/80 bg-background/95 px-2 backdrop-blur-md sm:px-4 md:gap-3 md:px-6">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="lg:hidden" aria-label="Open navigation">
            <Menu />
          </Button>
        </SheetTrigger>
        <SheetContent className="gap-5 px-3 py-4" title="Navigation">
          <Logo />
          <NavLinks unreadAlerts={unreadAlerts} onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
      <div className="flex shrink-0 items-center md:hidden">
        <Logo mobile />
      </div>

      <button
        type="button"
        onClick={() => palette.setOpen(true)}
        className="hidden h-9 min-w-0 flex-1 items-center gap-2.5 rounded-md border border-border bg-background px-3 text-left text-[13px] text-muted-foreground transition-colors hover:border-core/50 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:flex md:max-w-md"
        aria-keyshortcuts="Control+K Meta+K"
        data-testid="command-trigger"
      >
        <Search className="size-4 shrink-0 text-core" aria-hidden />
        <span className="flex-1 truncate">Search, paste a product link, or ask Arbitra…</span>
        <span className="sr-only">(command palette)</span>
        <Kbd>⌘K</Kbd>
      </button>

      <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-2">
        {mode === "demo" ? <DemoBanner reason={reason} /> : (
          <span className={cn("inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border bg-background px-2 font-mono text-[9px] font-medium tracking-[0.06em] uppercase", m.cls)} data-testid="data-mode">
            <StatusDot tone={m.tone} label={m.label} />
            <span aria-hidden>{m.label}</span>
          </span>
        )}
        <Button variant="ghost" size="icon-sm" className="md:hidden" onClick={() => palette.setOpen(true)} aria-label="Open command palette">
          <Search />
        </Button>
        <Button asChild variant="ghost" size="icon-sm" className="relative" aria-label={unreadAlerts ? `Alerts, ${unreadAlerts} unread` : "Alerts"}>
          <Link href="/alerts">
            <Bell />
            {unreadAlerts > 0 ? <span className="absolute top-0.5 right-0 flex min-w-4 items-center justify-center rounded-full bg-core px-1 font-mono text-[9px] font-bold text-primary-foreground tabular">{unreadAlerts}</span> : null}
          </Link>
        </Button>
        <Button asChild size="sm" className="hidden lg:inline-flex">
          <Link href="/analyse">
            <ScanSearch /> Analyse Product
          </Link>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Account">
              <User />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel className="max-w-56 truncate">{email}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href="/settings">
                <Settings /> Settings
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={logout}>
              <LogOut /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <CommandPalette open={palette.open} onOpenChange={palette.setOpen} />
    </header>
  );
}
