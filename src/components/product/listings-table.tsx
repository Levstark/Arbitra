"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpDown, ExternalLink, Shuffle, Store } from "lucide-react";
import type { AnalysedListing } from "@/lib/domain/analysis";
import { formatMoney } from "@/lib/domain/format";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { MatchBadge } from "@/components/metrics/match-badge";
import { SourceBadge } from "@/components/metrics/source-badge";
import { Button } from "@/components/ui/button";
import { EBAY_DOMAINS } from "@/lib/domain/settings";

type SortKey = "match" | "price" | "sold30" | "margin" | "recent";

export function ListingsTable({ listings, currency }: { listings: AnalysedListing[]; currency: string }) {
  const [tab, setTab] = useState<"competitor" | "similar" | "excluded">("competitor");
  const [sort, setSort] = useState<SortKey>("match");
  const [now] = useState(() => Date.now());
  const counts = { competitor: 0, similar: 0, excluded: 0 };
  listings.forEach((l) => counts[l.role]++);
  const rows = useMemo(() => {
    const r = listings.filter((l) => l.role === tab);
    const val = (l: AnalysedListing): number => {
      switch (sort) {
        case "price":
          return -(l.listing.price + (l.listing.shipping ?? 0));
        case "sold30":
          return l.sales?.windows[30] ?? -1;
        case "margin":
          return l.estimatedMarginPct ?? -999;
        case "recent":
          return l.sales?.lastSoldAt ? new Date(l.sales.lastSoldAt).getTime() : 0;
        default:
          return l.match.score;
      }
    };
    return [...r].sort((a, b) => val(b) - val(a));
  }, [listings, tab, sort]);

  return (
    <div className="space-y-3">
      <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
        <TabsList className="w-full justify-start overflow-x-auto sm:w-auto">
          <TabsTrigger value="competitor">Competitors ({counts.competitor})</TabsTrigger>
          <TabsTrigger value="similar">Similar ({counts.similar})</TabsTrigger>
          <TabsTrigger value="excluded">Excluded ({counts.excluded})</TabsTrigger>
        </TabsList>
        {(["competitor", "similar", "excluded"] as const).map((v) => (
          <TabsContent key={v} value={v}>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border-strong/60 bg-surface-1/40 p-6 text-center text-sm text-muted-foreground">
          {tab === "competitor" ? "No closely matched listings were found." : tab === "similar" ? "No similar listings." : "Nothing was excluded."}
        </p>
      ) : (
        <div className="rounded-md border border-border/70">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-[280px]">Listing</TableHead>
                <TableHead>Seller</TableHead>
                <SortHead sort={sort} setSort={setSort} k="match">Match</SortHead>
                <SortHead sort={sort} setSort={setSort} k="price">Price</SortHead>
                <TableHead>Postage</TableHead>
                <SortHead sort={sort} setSort={setSort} k="sold30">Sold 7d / 30d</SortHead>
                <SortHead sort={sort} setSort={setSort} k="recent">Last sale</SortHead>
                <TableHead>Age</TableHead>
                <SortHead sort={sort} setSort={setSort} k="margin">Est. margin</SortHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((l) => {
                const lst = l.listing;
                const age = lst.itemCreationDate ? Math.round((now - new Date(lst.itemCreationDate).getTime()) / 86_400_000) : null;
                return (
                  <TableRow key={lst.listingId}>
                    <TableCell className="whitespace-normal">
                      <div className="flex items-start gap-3">
                        {lst.imageUrl ? <img src={lst.imageUrl} alt="" referrerPolicy="no-referrer" className="size-10 shrink-0 rounded bg-muted object-contain" /> : <div className="size-10 shrink-0 rounded bg-muted" />}
                        <div className="min-w-0">
                          <a href={lst.url} target="_blank" rel="noopener noreferrer" className="line-clamp-2 text-[13px] leading-snug hover:underline">
                            {lst.title}
                          </a>
                          {l.excludedReason ? <div className="mt-0.5 text-[11px] text-warn">{l.excludedReason}</div> : null}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="text-[13px]">{lst.seller.username}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {lst.seller.feedbackScore?.toLocaleString("en-GB") ?? "—"} · {lst.seller.feedbackPercentage !== null ? `${lst.seller.feedbackPercentage}%` : "—"}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="cursor-help">
                            <MatchBadge score={l.match.score} showLabel={false} />
                          </span>
                        </TooltipTrigger>
                        <TooltipContent className="max-w-sm space-y-1">
                          <p className="font-medium">{l.match.label}</p>
                          {l.match.matched.map((m) => (
                            <p key={m} className="text-good">✓ {m}</p>
                          ))}
                          {l.match.differences.map((d) => (
                            <p key={d} className="text-warn">⚠ {d}</p>
                          ))}
                        </TooltipContent>
                      </Tooltip>
                    </TableCell>
                    <TableCell className="font-medium">{formatMoney(lst.price, currency)}</TableCell>
                    <TableCell className="text-muted-foreground">{lst.shipping === null ? "—" : lst.shipping === 0 ? "Free" : formatMoney(lst.shipping, currency)}</TableCell>
                    <TableCell>
                      {l.sales ? (
                        <div className="flex items-center gap-1.5">
                          <span>
                            {l.sales.windows[7] ?? "—"} / {l.sales.windows[30] ?? "—"}
                          </span>
                          <SourceBadge source={l.sales.source} confidence={l.sales.method === "lifetime_average" ? l.sales.confidence : undefined} note={l.sales.note} />
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground italic">Unavailable</span>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{l.sales?.lastSoldAt ? new Date(l.sales.lastSoldAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "—"}</TableCell>
                    <TableCell className="text-muted-foreground">{age !== null ? `${age}d` : "—"}</TableCell>
                    <TableCell className={l.estimatedMarginPct === null ? "text-muted-foreground" : l.estimatedMarginPct >= 15 ? "text-good" : l.estimatedMarginPct >= 0 ? "text-ok" : "text-bad"}>
                      {l.estimatedMarginPct === null ? "—" : `${l.estimatedMarginPct.toFixed(1)}%`}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button asChild variant="ghost" size="icon-sm" title="View listing" aria-label="View listing">
                          <a href={lst.url} target="_blank" rel="noopener noreferrer">
                            <ExternalLink />
                          </a>
                        </Button>
                        <Button asChild variant="ghost" size="icon-sm" title="Research this seller" aria-label="Research this seller">
                          <Link href={`/sellers?seller=${encodeURIComponent(lst.seller.username)}`}>
                            <Store />
                          </Link>
                        </Button>
                        <Button asChild variant="ghost" size="icon-sm" title="Find supplier match" aria-label="Find supplier match">
                          <Link href={`/supplier-match?item=${encodeURIComponent(lst.legacyItemId ?? lst.listingId)}`}>
                            <Shuffle />
                          </Link>
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
          </TabsContent>
        ))}
      </Tabs>
      <p className="text-[11px] text-muted-foreground">
        Seller profiles open on {EBAY_DOMAINS.EBAY_GB}. Hover a match badge to see exactly what matched and what differs.
      </p>
    </div>
  );
}

function SortHead({ k, sort, setSort, children, className }: { k: SortKey; sort: SortKey; setSort: (k: SortKey) => void; children: React.ReactNode; className?: string }) {
  return (
    <TableHead className={className}>
      <button type="button" onClick={() => setSort(k)} className={`inline-flex items-center gap-1 hover:text-foreground ${sort === k ? "text-foreground" : ""}`}>
        {children}
        <ArrowUpDown className="size-3 opacity-60" />
      </button>
    </TableHead>
  );
}
