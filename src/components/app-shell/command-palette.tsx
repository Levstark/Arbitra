"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog as DialogPrimitive } from "radix-ui";
import { ArrowRight, CornerDownLeft, ScanSearch, Search, Sparkles, Workflow } from "lucide-react";
import { Kbd } from "@/components/system/status";
import { cn } from "@/lib/utils";
import { ALL_NAV, type NavItem } from "./nav-items";

interface Command {
  id: string;
  group: "Action" | "Go to";
  label: string;
  hint?: string;
  icon: NavItem["icon"];
  href: string;
}

const looksLikeProduct = (q: string) => /^https?:\/\//i.test(q) || /amazon\.|ebay\./i.test(q) || /^B0[A-Z0-9]{8}$/i.test(q.trim());

/** ⌘K / Ctrl+K: jump anywhere, analyse a pasted product link, or hand a question to the analyst or the agents. */
export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const commands = useMemo<Command[]>(() => {
    const text = q.trim();
    const out: Command[] = [];
    if (text && looksLikeProduct(text)) out.push({ id: "analyse", group: "Action", label: "Analyse this product", hint: text, icon: ScanSearch, href: `/analyse?url=${encodeURIComponent(text)}` });
    if (text && !looksLikeProduct(text)) {
      out.push({ id: "ask", group: "Action", label: `Ask the AI Analyst`, hint: `“${text}”`, icon: Sparkles, href: `/analyst?q=${encodeURIComponent(text)}` });
      out.push({ id: "agents", group: "Action", label: `Give ARBITRA CORE this objective`, hint: `“${text}”`, icon: Workflow, href: `/agents?objective=${encodeURIComponent(text)}` });
    }
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const nav = ALL_NAV.filter((n) => !words.length || words.every((w) => `${n.label} ${n.keywords ?? ""}`.toLowerCase().includes(w)));
    for (const n of nav) out.push({ id: n.href, group: "Go to", label: n.label, icon: n.icon, href: n.href });
    return out;
  }, [q]);

  const run = useCallback(
    (c: Command | undefined) => {
      if (!c) return;
      onOpenChange(false);
      setQ("");
      setActive(0);
      router.push(c.href);
    },
    [onOpenChange, router],
  );

  function onKey(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(commands.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      run(commands[active]);
    }
  }

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content className="fixed top-[12vh] left-1/2 z-50 w-[min(40rem,calc(100%-1.5rem))] -translate-x-1/2 overflow-hidden rounded-xl border border-border-strong/70 bg-popover shadow-2xl shadow-black/60 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95" aria-describedby={undefined} data-testid="command-palette">
          <DialogPrimitive.Title className="sr-only">Command palette</DialogPrimitive.Title>
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="size-4 shrink-0 text-subtle" aria-hidden />
            <input
              autoFocus
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKey}
              placeholder="Jump to a page, paste an Amazon link, or ask a question…"
              className="h-12 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-subtle sm:text-sm"
              role="combobox"
              aria-expanded="true"
              aria-controls="command-list"
              aria-activedescendant={commands[active] ? `cmd-${active}` : undefined}
              aria-label="Command"
              data-testid="command-input"
            />
            <Kbd>Esc</Kbd>
          </div>
          <ul id="command-list" ref={listRef} role="listbox" aria-label="Commands" className="max-h-[52vh] overflow-y-auto p-1.5">
            {commands.length === 0 ? <li className="px-3 py-6 text-center text-sm text-muted-foreground">No matches.</li> : null}
            {commands.map((c, i) => (
              <li
                key={c.id}
                id={`cmd-${i}`}
                data-index={i}
                role="option"
                aria-selected={i === active}
                onMouseMove={() => setActive(i)}
                onClick={() => run(c)}
                className={cn("flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 text-sm", i === active ? "bg-accent text-accent-foreground" : "text-muted-foreground")}
              >
                <c.icon className={cn("size-4 shrink-0", i === active ? "text-core" : "text-subtle")} aria-hidden />
                <span className="min-w-0 flex-1 truncate">
                  <span className={i === active ? "text-foreground" : undefined}>{c.label}</span>
                  {c.hint ? <span className="ml-2 truncate text-xs text-subtle">{c.hint}</span> : null}
                </span>
                <span className="label-caps hidden text-[9.5px] sm:inline">{c.group}</span>
                {i === active ? <CornerDownLeft className="size-3.5 text-subtle" aria-hidden /> : <ArrowRight className="size-3.5 opacity-0" aria-hidden />}
              </li>
            ))}
          </ul>
          <p className="flex items-center gap-3 border-t border-border px-3 py-2 text-[11px] text-subtle">
            <span className="inline-flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> move
            </span>
            <span className="inline-flex items-center gap-1">
              <Kbd>↵</Kbd> open
            </span>
            <span className="ml-auto">Questions go to the analyst or agents as a draft — nothing runs until you press Run.</span>
          </p>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Registers ⌘K / Ctrl+K and renders the palette. */
export function useCommandPalette() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return { open, setOpen };
}
