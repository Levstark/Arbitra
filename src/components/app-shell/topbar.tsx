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
import { Logo, NavLinks } from "./sidebar";

const MODE = {
  live: { label: "Live data", tone: "good", cls: "border-good/35 text-good" },
  demo: { label: "Demo data", tone: "warn", cls: "border-excellent/40 text-excellent" },
  unavailable: { label: "No data source", tone: "bad", cls: "border-bad/40 text-bad" },
} as const;

/** The console status bar: navigation (phones), command palette, data mode, alerts, quick analyse, account. */
export function Topbar({ email, mode, unreadAlerts }: { email: string; mode: "demo" | "live" | "unavailable"; unreadAlerts: number }) {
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
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border/80 bg-background/80 px-3 backdrop-blur-md supports-[backdrop-filter]:bg-background/65 md:px-6">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open navigation">
            <Menu />
          </Button>
        </SheetTrigger>
        <SheetContent className="gap-5 px-3 py-4" title="Navigation">
          <Logo />
          <NavLinks unreadAlerts={unreadAlerts} onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
      <div className="lg:hidden">
        <Logo compact />
      </div>

      <button
        type="button"
        onClick={() => palette.setOpen(true)}
        className="ml-1 hidden h-9 w-full max-w-sm items-center gap-2 rounded-md border border-border bg-surface-1/70 px-3 text-left text-sm text-subtle transition-colors hover:border-border-strong hover:text-muted-foreground md:flex"
        aria-keyshortcuts="Control+K Meta+K"
        data-testid="command-trigger"
      >
        <Search className="size-4" aria-hidden />
        <span className="flex-1 truncate">Search, paste a link, or ask…</span>
        <span className="sr-only">(command palette)</span>
        <Kbd>⌘K</Kbd>
      </button>

      <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
        <Button variant="ghost" size="icon" className="md:hidden" onClick={() => palette.setOpen(true)} aria-label="Open command palette">
          <Search />
        </Button>
        <span className={cn("hidden h-7 items-center gap-1.5 rounded-md border bg-surface-1/60 px-2 text-[11px] font-medium sm:inline-flex", m.cls)} data-testid="data-mode">
          <StatusDot tone={m.tone} label={m.label} pulse={mode === "live"} />
          {m.label}
        </span>
        <Button asChild variant="ghost" size="icon" className="relative" aria-label={unreadAlerts ? `Alerts, ${unreadAlerts} unread` : "Alerts"}>
          <Link href="/alerts">
            <Bell />
            {unreadAlerts > 0 ? <span className="absolute top-1.5 right-1.5 flex min-w-4 items-center justify-center rounded-full bg-core px-1 font-mono text-[9px] font-bold text-primary-foreground tabular">{unreadAlerts}</span> : null}
          </Link>
        </Button>
        <Button asChild size="sm" className="hidden sm:inline-flex">
          <Link href="/analyse">
            <ScanSearch /> Analyse Product
          </Link>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Account">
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
