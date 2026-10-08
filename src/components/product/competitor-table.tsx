"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, ScanSearch, Shuffle, Store, UserRound } from "lucide-react";
import type { CompetitorRow } from "@/lib/services/reports-service";
import { formatMoney } from "@/lib/domain/format";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { MatchBadge } from "@/components/metrics/match-badge";
import { SourceBadge } from "@/components/metrics/source-badge";
import { ScoreNumber } from "@/components/metrics/score";
import { QuickSaveButton } from "./product-actions";
import { cn } from "@/lib/utils";

const SORTS = {
  sold: { label: "Most sold", fn: (r: CompetitorRow) => r.sold30 ?? -1 },
  competition: { label: "Least competition", fn: (r: CompetitorRow) => r.productSellers === null ? -Infinity : -r.productSellers },
  margin: { label: "Highest margin", fn: (r: CompetitorRow) => r.marginPct ?? -999 },
  opportunity: { label: "Highest opportunity", fn: (r: CompetitorRow) => r.productOpportunity ?? -1 },
  price: { label: "Lowest price", fn: (r: CompetitorRow) => -(r.price + (r.shipping ?? 0)) },
  recent: { label: "Most recent sale", fn: (r: CompetitorRow) => (r.lastSoldAt ? new Date(r.lastSoldAt).getTime() : 0) },
} as const;

export function CompetitorTable({ rows, products, selectedProduct, currency }: { rows: CompetitorRow[]; products: Array<{ id: string; title: string }>; selectedProduct: string | null; currency: string }) {
  const router = useRouter();
  const [sort, setSort] = useState<keyof typeof SORTS>("sold");
  const [includeSimilar, setIncludeSimilar] = useState(false);
  const sorted = useMemo(() => {
    const fn = SORTS[sort].fn;
    return rows.filter((r) => includeSimilar || r.role === "competitor").sort((a, b) => fn(b) - fn(a));
  }, [rows, sort, includeSimilar]);

  const identical = rows.filter((r) => r.role === "competitor").length;
  const similar = rows.length - identical;
  const sellers = new Set(sorted.map((r) => r.seller)).size;
  const withSold = sorted.filter((r) => r.sold30 !== null).length;

  return (
    <div className="space-y-4">
      <div className="surface-panel flex flex-wrap items-end gap-3 rounded-lg px-3 py-3 sm:px-4" role="toolbar" aria-label="Filter competitor listings">
        <div className="w-full space-y-1.5 sm:w-80">
          <Label className="label-caps">Product</Label>
          <Select value={selectedProduct ?? "all"} onValueChange={(v) => router.push(v === "all" ? "/competitors" : `/competitors?product=${v}`)}>
            <SelectTrigger aria-label="Product">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All analysed products</SelectItem>
              {products.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.title.length > 60 ? `${p.title.slice(0, 57)}…` : p.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="w-full space-y-1.5 sm:w-48">
          <Label className="label-caps">Sort by</Label>
          <Select value={sort} onValueChange={(v) => setSort(v as keyof typeof SORTS)}>
            <SelectTrigger aria-label="Sort by">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(SORTS).map(([k, v]) => (
                <SelectItem key={k} value={k}>
                  {v.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex h-9 items-center gap-2">
          <Switch id="sim" checked={includeSimilar} onCheckedChange={setIncludeSimilar} />
          <Label htmlFor="sim" className="text-xs">Include similar (non-identical) listings</Label>
        </div>
        <span className="ml-auto font-mono text-[11px] text-muted-foreground tabular" aria-live="polite">{sorted.length} listings</span>
      </div>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border/70 bg-border/70 sm:grid-cols-4" data-testid="competitor-summary">
        <div className="bg-surface-1 px-3 py-2">
          <dt className="label-caps">Identical</dt>
          <dd className="font-mono text-lg font-semibold tabular">{identical}</dd>
        </div>
        <div className="bg-surface-1 px-3 py-2">
          <dt className="label-caps">Similar</dt>
          <dd className="font-mono text-lg font-semibold tabular">{similar}</dd>
        </div>
        <div className="bg-surface-1 px-3 py-2">
          <dt className="label-caps">Sellers shown</dt>
          <dd className="font-mono text-lg font-semibold tabular">{sellers}</dd>
        </div>
        <div className="bg-surface-1 px-3 py-2">
          <dt className="label-caps">With sold data</dt>
          <dd className={cn("font-mono text-lg font-semibold tabular", withSold ? "" : "text-subtle")}>
            {withSold}
            <span className="ml-1 text-xs font-normal text-muted-foreground">/ {sorted.length}</span>
          </dd>
        </div>
      </dl>
      {/* phone: one card per listing, key numbers first */}
      <ul className="space-y-2 sm:hidden" data-testid="competitor-cards">
        {sorted.map((r) => (
          <li key={r.key} className="surface-panel space-y-2 rounded-lg p-3 text-sm">
            <div className="flex items-start justify-between gap-2">
              <a href={r.url} target="_blank" rel="noopener noreferrer" className="line-clamp-2 text-[13px] hover:underline">
                {r.title}
              </a>
              <MatchBadge score={r.match} showLabel={false} />
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
              <span className="font-mono text-foreground">{r.seller}</span>
              {r.role === "similar" ? <Badge variant="warn">similar</Badge> : null}
              {r.isDemo ? <SourceBadge source="demo" /> : null}
            </div>
            <dl className="grid grid-cols-3 gap-2 rounded-md border border-border/60 bg-surface-1/50 p-2">
              <div>
                <dt className="label-caps text-[9.5px]">Price</dt>
                <dd className="font-mono font-medium tabular">{formatMoney(r.price, currency)}</dd>
              </div>
              <div>
                <dt className="label-caps text-[9.5px]">30-day sales</dt>
                <dd className={cn("font-mono tabular", r.sold30 === null && "text-xs text-muted-foreground italic")}>{r.sold30 === null ? "Unavailable" : r.sold30}</dd>
              </div>
              <div>
                <dt className="label-caps text-[9.5px]">Est. margin</dt>
                <dd className={cn("font-mono tabular", r.marginPct === null ? "text-muted-foreground" : r.marginPct >= 15 ? "text-good" : r.marginPct >= 0 ? "text-ok" : "text-bad")}>{r.marginPct === null ? "—" : `${r.marginPct.toFixed(1)}%`}</dd>
              </div>
            </dl>
            <div className="flex flex-wrap gap-1">
              <Button asChild variant="ghost" size="sm">
                <Link href={`/products/${r.productId}`}>
                  <ScanSearch /> Product
                </Link>
              </Button>
              <Button asChild variant="ghost" size="sm">
                <Link href={`/sellers?seller=${encodeURIComponent(r.seller)}`}>
                  <Store /> Seller
                </Link>
              </Button>
              <Button asChild variant="ghost" size="sm">
                <Link href={`/supplier-match?item=${encodeURIComponent(r.legacyItemId ?? r.listingId)}`}>
                  <Shuffle /> Supplier
                </Link>
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <div className="hidden rounded-lg border border-border/70 bg-card sm:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Seller</TableHead>
              <TableHead className="min-w-[260px]">Product</TableHead>
              <TableHead>Match</TableHead>
              <TableHead>Price</TableHead>
              <TableHead>Shipping</TableHead>
              <TableHead>Recent sold (7d)</TableHead>
              <TableHead>30-day sales</TableHead>
              <TableHead>Feedback</TableHead>
              <TableHead>Feedback %</TableHead>
              <TableHead>Listing age</TableHead>
              <TableHead>Last sale</TableHead>
              <TableHead>Est. margin</TableHead>
              <TableHead>Opportunity</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map((r) => (
              <TableRow key={r.key}>
                <TableCell className="font-mono text-[12.5px] font-medium">{r.seller}</TableCell>
                <TableCell className="whitespace-normal">
                  <a href={r.url} target="_blank" rel="noopener noreferrer" className="line-clamp-2 text-[13px] hover:underline">
                    {r.title}
                  </a>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <span className="truncate">for: {r.productTitle.slice(0, 50)}</span>
                    {r.role === "similar" ? <Badge variant="warn">similar</Badge> : null}
                    {r.isDemo ? <SourceBadge source="demo" /> : null}
                  </div>
                </TableCell>
                <TableCell>
                  <MatchBadge score={r.match} showLabel={false} />
                </TableCell>
                <TableCell className="font-mono font-medium tabular">{formatMoney(r.price, currency)}</TableCell>
                <TableCell className="text-muted-foreground">{r.shipping === null ? "—" : r.shipping === 0 ? "Free" : formatMoney(r.shipping, currency)}</TableCell>
                <TableCell>{r.sold7 ?? <span className="text-xs text-muted-foreground italic">n/a</span>}</TableCell>
                <TableCell>
                  {r.sold30 === null ? (
                    <span className="text-xs text-muted-foreground italic">Unavailable</span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5">
                      {r.sold30} {r.salesSource && r.salesSource !== "demo" ? <SourceBadge source={r.salesSource} /> : null}
                    </span>
                  )}
                </TableCell>
                <TableCell>{r.feedbackScore?.toLocaleString("en-GB") ?? "—"}</TableCell>
                <TableCell>{r.feedbackPct !== null ? `${r.feedbackPct}%` : "—"}</TableCell>
                <TableCell className="text-muted-foreground">{r.listingAgeDays !== null ? `${r.listingAgeDays}d` : "—"}</TableCell>
                <TableCell className="text-muted-foreground">{r.lastSoldAt ? new Date(r.lastSoldAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "—"}</TableCell>
                <TableCell className={r.marginPct === null ? "text-muted-foreground" : r.marginPct >= 15 ? "text-good" : r.marginPct >= 0 ? "text-ok" : "text-bad"}>
                  {r.marginPct === null ? "—" : `${r.marginPct.toFixed(1)}%`}
                </TableCell>
                <TableCell>
                  <ScoreNumber score={r.productOpportunity} />
                </TableCell>
                <TableCell>
                  <div className="flex justify-end gap-0.5">
                    <Button asChild variant="ghost" size="icon-sm" title="View listing" aria-label="View listing">
                      <a href={r.url} target="_blank" rel="noopener noreferrer">
                        <ExternalLink />
                      </a>
                    </Button>
                    <Button asChild variant="ghost" size="icon-sm" title="View seller on eBay" aria-label="View seller on eBay">
                      <a href={`https://www.ebay.co.uk/usr/${encodeURIComponent(r.seller)}`} target="_blank" rel="noopener noreferrer">
                        <UserRound />
                      </a>
                    </Button>
                    <Button asChild variant="ghost" size="icon-sm" title="Research this seller" aria-label="Research this seller">
                      <Link href={`/sellers?seller=${encodeURIComponent(r.seller)}`}>
                        <Store />
                      </Link>
                    </Button>
                    <Button asChild variant="ghost" size="icon-sm" title="Analyse product" aria-label="Analyse product">
                      <Link href={`/products/${r.productId}`}>
                        <ScanSearch />
                      </Link>
                    </Button>
                    <QuickSaveButton productId={r.productId} className="px-2" />
                    <Button asChild variant="ghost" size="icon-sm" title="Find supplier match" aria-label="Find supplier match">
                      <Link href={`/supplier-match?item=${encodeURIComponent(r.legacyItemId ?? r.listingId)}`}>
                        <Shuffle />
                      </Link>
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
