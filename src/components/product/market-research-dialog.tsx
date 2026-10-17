"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ebaySearchLinks } from "@/lib/market/search-links";
import { attachGuidedMarketContext } from "@/lib/companion/guided-market";

/** The user explicitly opens and captures public pages; no background marketplace requests. */
export function MarketResearchDialog({ productId, title, query, action }: { productId: string; title: string; query: string; action: "GET_EBAY_MARKET_DATA" | "REFRESH_MARKET_DATA" }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState(query);
  const [openedStep, setOpenedStep] = useState<"sold" | "active" | null>(null);
  const links = ebaySearchLinks(search.trim());

  // Captures persist/recalculate server-side. Returning to this tab reads that new state.
  useEffect(() => {
    if (!open || !openedStep) return;
    const refresh = () => { if (document.visibilityState === "visible") router.refresh(); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [open, openedStep, router]);

  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button className="min-h-11 w-full sm:w-auto" data-testid="primary-market-action">{action === "REFRESH_MARKET_DATA" ? "REFRESH MARKET DATA" : "GET EBAY MARKET DATA"}</Button></DialogTrigger>
    <DialogContent className="p-5" data-testid="market-research-dialog">
      <DialogHeader>
        <DialogTitle>Get eBay market data</DialogTitle>
        <DialogDescription>Capture the public results with Arbitra Companion. They link back to this product automatically.</DialogDescription>
      </DialogHeader>
      <p className="line-clamp-2 text-sm font-medium">{title}</p>
      <div className="space-y-2"><Label htmlFor="market-query">eBay search</Label><Input id="market-query" value={search} onChange={(event) => setSearch(event.target.value)} maxLength={200} /></div>
      <ol className="space-y-4 text-sm">
        <li className="space-y-2"><p className="font-medium">1. Capture sold results</p><p className="text-muted-foreground">Open the results, then press Capture in the Companion to save visible sales and prices.</p><Button asChild disabled={!search.trim()} className="min-h-11 w-full" variant="outline"><a href={search.trim() ? attachGuidedMarketContext(links.sold, productId, "sold") : undefined} target="_blank" rel="noopener noreferrer" aria-disabled={!search.trim()} onClick={(event) => { if (!search.trim()) event.preventDefault(); else setOpenedStep("sold"); }} data-testid="market-open-sold">Open sold results <ArrowUpRight aria-hidden /></a></Button></li>
        <li className="space-y-2"><p className="font-medium">2. Capture active competition</p><p className="text-muted-foreground">Next, capture current listings. Asking prices stay separate from sold prices.</p><Button asChild className="min-h-11 w-full" variant="outline"><a href={search.trim() ? attachGuidedMarketContext(links.active, productId, "active") : undefined} target="_blank" rel="noopener noreferrer" aria-disabled={!search.trim()} onClick={(event) => { if (!search.trim()) event.preventDefault(); else setOpenedStep("active"); }} data-testid="market-open-active">Open active results <ArrowUpRight aria-hidden /></a></Button></li>
        <li className="space-y-2"><p className="font-medium">3. Return to your result</p><p className="text-muted-foreground">Arbitra updates the analysis when you return. Only exact and strong matches count.</p><Button className="min-h-11 w-full" onClick={() => { router.refresh(); setOpen(false); }} variant="outline" data-testid="market-view-result"><RefreshCw aria-hidden /> View updated result</Button></li>
      </ol>
      <Link href={`/companion?product=${productId}&market=1`} className="inline-flex min-h-11 items-center text-xs text-core underline underline-offset-4">Connect or troubleshoot Companion</Link>
    </DialogContent>
  </Dialog>;
}
