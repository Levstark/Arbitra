"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, CheckCircle2, Circle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ebaySearchLinks } from "@/lib/market/search-links";
import { attachGuidedMarketContext } from "@/lib/companion/guided-market";

interface Status {
  state: string;
  sold: { count: number; at: string | null; capturedThisSession: boolean };
  active: { count: number; at: string | null; capturedThisSession: boolean };
  matched: number;
  possible: number;
}

/**
 * GET EBAY MARKET DATA — one guided research operation. The user opens the public eBay searches
 * and captures them with the Companion (nothing is fetched by Arbitra). While the dialog is open it
 * reads the product's own research state from Arbitra and ticks off each side of the market.
 */
export function MarketResearchDialog({ productId, title, query, action }: { productId: string; title: string; query: string; action: "GET_EBAY_MARKET_DATA" | "REFRESH_MARKET_DATA" }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState(query);
  const [started, setStarted] = useState<string | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const busy = useRef(false);
  // focus the first step, not the search box — on a phone that would pop the keyboard over the steps
  const soldRef = useRef<HTMLAnchorElement>(null);
  const q = search.trim();
  const links = q ? ebaySearchLinks(q) : null;

  const poll = useCallback(async () => {
    if (!started || busy.current) return;
    busy.current = true;
    try {
      const r = await fetch(`/api/products/${productId}/market-research?since=${encodeURIComponent(started)}`, { cache: "no-store" });
      if (r.ok) setStatus((await r.json()) as Status);
    } catch {
      // offline for a moment — the next poll or focus retries
    } finally {
      busy.current = false;
    }
  }, [productId, started]);

  // only while the dialog is open and research has started; focus (returning from eBay) checks at once
  useEffect(() => {
    if (!open || !started) return;
    const first = setTimeout(() => void poll(), 0);
    const t = setInterval(() => void poll(), 4000);
    const onFocus = () => void poll();
    window.addEventListener("focus", onFocus);
    return () => {
      clearTimeout(first);
      clearInterval(t);
      window.removeEventListener("focus", onFocus);
    };
  }, [open, started, poll]);

  const start = () => setStarted((s) => s ?? new Date(Date.now() - 5_000).toISOString());
  const soldDone = Boolean(status?.sold.capturedThisSession);
  const activeDone = Boolean(status?.active.capturedThisSession);
  const complete = soldDone && activeDone;

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o && started && (soldDone || activeDone)) router.refresh(); }}>
      <DialogTrigger asChild>
        <Button className="min-h-11 w-full sm:w-auto" data-testid="primary-market-action">{action === "REFRESH_MARKET_DATA" ? "REFRESH MARKET DATA" : "GET EBAY MARKET DATA"}</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto p-5" data-testid="market-research-dialog" onOpenAutoFocus={(e) => { e.preventDefault(); soldRef.current?.focus(); }}>
        <DialogHeader>
          <DialogTitle>{action === "REFRESH_MARKET_DATA" ? "Refresh eBay market data" : "Get eBay market data"}</DialogTitle>
          <DialogDescription>Open the two eBay searches below and press the Arbitra Companion on each. They&apos;re saved to this product automatically.</DialogDescription>
        </DialogHeader>
        <p className="line-clamp-2 text-sm font-medium">{title}</p>
        <div className="space-y-1.5">
          <Label htmlFor="market-query">eBay search</Label>
          <Input id="market-query" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={200} data-testid="market-query" />
          <p className="text-[11px] text-muted-foreground">Made from the product&apos;s brand, type, size and model. Edit it if eBay shows other products.</p>
        </div>
        <ol className="space-y-3 text-sm" data-testid="market-steps">
          <li className="space-y-2">
            <p className="flex items-center gap-2 font-medium">
              {soldDone ? <CheckCircle2 className="size-4 text-good" aria-label="Done" /> : <Circle className="size-4 text-subtle" aria-label="To do" />} 1. Sold results
              {soldDone ? <span className="text-xs font-normal text-muted-foreground" data-testid="step-sold-done">{status!.sold.count} matched sales saved</span> : null}
            </p>
            <Button asChild className="min-h-11 w-full" variant={soldDone ? "outline" : "default"} disabled={!links}>
              <a ref={soldRef} href={links ? attachGuidedMarketContext(links.sold, productId, "sold") : undefined} target="_blank" rel="noopener noreferrer" aria-disabled={!links} onClick={(e) => { if (!links) e.preventDefault(); else start(); }} data-testid="market-open-sold">
                Open eBay sold results <ArrowUpRight aria-hidden />
              </a>
            </Button>
            {soldDone ? null : <p className="text-[11px] leading-snug text-muted-foreground" data-testid="sold-signin-note">eBay may ask you to sign in before it shows sold results. Sign in on eBay as usual — Arbitra never sees your eBay login.</p>}
          </li>
          <li className="space-y-2">
            <p className="flex items-center gap-2 font-medium">
              {activeDone ? <CheckCircle2 className="size-4 text-good" aria-label="Done" /> : <Circle className="size-4 text-subtle" aria-label="To do" />} 2. Active competition
              {activeDone ? <span className="text-xs font-normal text-muted-foreground" data-testid="step-active-done">{status!.active.count} current listings saved</span> : null}
            </p>
            <Button asChild className="min-h-11 w-full" variant={activeDone || !soldDone ? "outline" : "default"} disabled={!links}>
              <a href={links ? attachGuidedMarketContext(links.active, productId, "active") : undefined} target="_blank" rel="noopener noreferrer" aria-disabled={!links} onClick={(e) => { if (!links) e.preventDefault(); else start(); }} data-testid="market-open-active">
                Open eBay active listings <ArrowUpRight aria-hidden />
              </a>
            </Button>
          </li>
          <li className="flex items-center gap-2 font-medium">
            {status && status.matched > 0 ? <CheckCircle2 className="size-4 text-good" aria-label="Done" /> : <Circle className="size-4 text-subtle" aria-label="To do" />} 3. Product matches
            {status && status.matched > 0 ? <span className="text-xs font-normal text-muted-foreground" data-testid="step-matches">{status.matched} exact or strong{status.possible ? ` · ${status.possible} similar not counted` : ""}</span> : null}
          </li>
        </ol>
        {started && !complete ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status" data-testid="market-waiting">
            <Loader2 className="size-3.5 animate-spin" aria-hidden /> Waiting for your Companion captures…
          </p>
        ) : null}
        {complete ? (
          <p className="text-sm font-medium text-good" role="status" data-testid="market-complete">Research complete — both sides of the market are saved.</p>
        ) : null}
        <Button className="min-h-11 w-full" variant={complete ? "default" : "outline"} onClick={() => { router.refresh(); setOpen(false); }} data-testid="market-view-result">
          {complete ? "VIEW RESULT" : "View updated result"}
        </Button>
        <Link href={`/companion?product=${productId}&market=1`} className="inline-flex min-h-11 items-center text-xs text-core underline underline-offset-4">
          Companion not connected? Set it up
        </Link>
      </DialogContent>
    </Dialog>
  );
}
