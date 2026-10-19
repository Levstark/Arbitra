"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/client-api";
import { formatMoney } from "@/lib/domain/format";
import { Button } from "@/components/ui/button";
import type { CompetitorProfile } from "@/lib/services/competitors/competitor-db-service";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** The competitor database rows with bulk selection → one bounded research job saved as a session. */
export function CompetitorDatabase({ rows, periodDays, currency }: { rows: CompetitorProfile[]; periodDays: number; currency: string }) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const toggle = (seller: string, on: boolean) => setSelected((s) => (on ? [...new Set([...s, seller])].slice(0, 25) : s.filter((x) => x !== seller)));
  async function research() {
    setBusy(true);
    try {
      const r = await api<{ sessionId: string | null }>("/api/competitors/research", { body: { sellers: selected, periodDays } });
      toast.success(`Researched ${selected.length} competitor${selected.length === 1 ? "" : "s"} from your captures`);
      router.push(r.sessionId ? `/competitors?session=${r.sessionId}` : "/competitors");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Research failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2" data-testid="competitor-database">
      <div className="sticky top-14 z-10 flex flex-wrap items-center gap-2 rounded-md border border-border bg-background/90 px-3 py-2 backdrop-blur">
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-5" checked={rows.length > 0 && rows.slice(0, 25).every((r) => selected.includes(r.seller))} onChange={(e) => setSelected(e.target.checked ? rows.slice(0, 25).map((r) => r.seller) : [])} aria-label="Select the first 25 competitors on this page" />
          Select page
        </label>
        <span className="text-xs text-muted-foreground">{selected.length} selected (max 25)</span>
        <Button size="sm" disabled={!selected.length || busy} onClick={research} data-testid="competitor-research">
          {busy ? <Loader2 className="animate-spin" /> : <Search />} Research selected
        </Button>
      </div>
      <ul className="divide-y divide-border/60 rounded-md border border-border">
        {rows.map((r) => (
          <li key={r.key} className="flex gap-3 px-3 py-2.5" data-testid="competitor-row">
            <input type="checkbox" className="mt-1 size-5 shrink-0" checked={selected.includes(r.seller)} onChange={(e) => toggle(r.seller, e.target.checked)} aria-label={`Select ${r.seller}`} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <a href={r.links.profile} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 break-all text-sm font-semibold hover:underline sm:min-h-0">
                  {r.seller} <ExternalLink className="size-3 shrink-0" aria-hidden />
                </a>
                <span className="text-[11px] text-subtle">seen {day(r.firstSeen)}–{day(r.lastSeen)}</span>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                <b className="font-mono text-foreground tabular">{r.soldInPeriod}</b> dated sales seen ({periodDays} days) ·{" "}
                <b className="font-mono text-foreground tabular">{r.listingsSeen}</b> listings seen · {r.activeSeen7} active this week
                {r.medianSoldPrice !== null ? <> · median sold <b className="font-mono text-foreground tabular">{formatMoney(r.medianSoldPrice, currency)}</b></> : null}
                {r.yourProducts ? <> · competes on <b className="text-foreground">{r.yourProducts}</b> of your products</> : null}
              </p>
              {r.links.sold ? (
                <a href={r.links.sold} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-xs text-core underline sm:min-h-0">
                  Open their sold items to capture
                </a>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
