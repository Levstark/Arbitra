"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink, Loader2, ScanSearch, Search } from "lucide-react";
import { formatMoney } from "@/lib/domain/format";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { MatchBadge } from "@/components/metrics/match-badge";
import { SourceBadge } from "@/components/metrics/source-badge";
import { ProductImage } from "@/components/product/source-product-card";
import { api } from "@/lib/client-api";

interface Match {
  asin: string | null;
  title: string;
  url: string;
  imageUrl: string | null;
  price: number | null;
  priceSource: string;
  matchScore: number;
  matchLabel: string;
  matched: string[];
  differences: string[];
  priceDifference: number | null;
  estimatedProfit: number | null;
  estimatedMarginPct: number | null;
}
interface Result {
  supported: boolean;
  message: string | null;
  listing: { title: string; url: string; imageUrl: string | null; price: number; shipping: number | null; currency: string; seller: { username: string }; source: string; legacyItemId: string | null };
  requirements: Record<string, string | null>;
  sellPrice?: number;
  exact: Match[];
  alternatives: Match[];
  mode: "demo" | "live";
}

export function SupplierMatch({ initialItem, currency }: { initialItem?: string; currency: string }) {
  const [item, setItem] = useState(initialItem ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<Result | null>(null);
  const ran = useRef(false);

  async function run(ref = item) {
    setBusy(true);
    setError(null);
    try {
      setData(await api<Result>(`/api/listings/${encodeURIComponent(ref.trim())}/supplier-matches`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (initialItem && !ran.current) {
      ran.current = true;
      void run(initialItem);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialItem]);

  return (
    <div className="space-y-6">
      <Card>
        <CardContent>
          <form
            className="flex flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              if (item.trim()) run();
            }}
          >
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="item">eBay listing URL or item number</Label>
              <Input id="item" value={item} onChange={(e) => setItem(e.target.value)} placeholder="https://www.ebay.co.uk/itm/123456789012" className="h-10" />
            </div>
            <Button type="submit" disabled={busy || !item.trim()} className="h-10">
              {busy ? <Loader2 className="animate-spin" /> : <Search />} Find supplier matches
            </Button>
          </form>
        </CardContent>
      </Card>
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {data ? (
        <>
          <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
            <Card>
              <CardHeader>
                <CardTitle>eBay listing</CardTitle>
              </CardHeader>
              <CardContent className="flex gap-4">
                <div className="size-20 shrink-0">
                  <ProductImage src={data.listing.imageUrl} alt="" className="size-20 rounded-lg bg-muted object-contain" />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <a href={data.listing.url} target="_blank" rel="noopener noreferrer" className="line-clamp-2 text-sm font-medium hover:underline">
                    {data.listing.title}
                  </a>
                  <div className="text-sm">
                    Selling price <span className="font-semibold">{formatMoney(data.listing.price + (data.listing.shipping ?? 0), currency)}</span> · {data.listing.seller.username}
                  </div>
                  <SourceBadge source={data.listing.source} />
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Original listing requirements</CardTitle>
                <CardDescription>What a supplier item must match to be the same product.</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-2 text-sm">
                {Object.entries(data.requirements).map(([k, v]) => (
                  <div key={k}>
                    <span className="text-xs text-muted-foreground capitalize">{k}</span>
                    <div className="font-medium">{v || <span className="font-normal text-muted-foreground italic">not stated</span>}</div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
          {!data.supported ? (
            <Alert variant="info">
              <AlertDescription>{data.message}</AlertDescription>
            </Alert>
          ) : (
            <>
              <section className="space-y-3">
                <div>
                  <h2 className="text-sm font-semibold">Exact Product Match</h2>
                  <p className="text-xs text-muted-foreground">Only items with no specification differences (or ≥90% confidence) appear here.</p>
                </div>
                {data.exact.length ? (
                  <div className="grid gap-4 md:grid-cols-2">
                    {data.exact.map((m) => (
                      <MatchCard key={m.url} m={m} currency={currency} sellPrice={data.sellPrice ?? 0} exact />
                    ))}
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground">No identical supplier item found. Check the alternatives below — and their differences — before deciding.</p>
                )}
              </section>
              <section className="space-y-3">
                <div>
                  <h2 className="text-sm font-semibold">Alternative Product Finder</h2>
                  <p className="text-xs text-muted-foreground">Similar supplier items. Every difference is listed — an alternative is never the identical item.</p>
                </div>
                {data.alternatives.length ? (
                  <div className="grid gap-4 md:grid-cols-2">
                    {data.alternatives.map((m) => (
                      <MatchCard key={m.url} m={m} currency={currency} sellPrice={data.sellPrice ?? 0} />
                    ))}
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground">No similar supplier items found.</p>
                )}
              </section>
            </>
          )}
        </>
      ) : null}
    </div>
  );
}

function MatchCard({ m, currency, sellPrice, exact }: { m: Match; currency: string; sellPrice: number; exact?: boolean }) {
  return (
    <Card className="gap-3 px-4 py-4">
      <div className="flex gap-3">
        <div className="size-16 shrink-0">
          <ProductImage src={m.imageUrl} alt="" className="size-16 rounded-lg bg-muted object-contain" />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="line-clamp-2 text-sm font-medium">{m.title}</div>
          <div className="flex flex-wrap items-center gap-1.5">
            <MatchBadge score={m.matchScore} />
            {exact ? <Badge variant="good">Identical specs</Badge> : <Badge variant="warn">Alternative — check differences</Badge>}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-4 gap-2 text-sm">
        <div>
          <div className="text-[10px] text-muted-foreground uppercase">eBay price</div>
          <div className="font-medium tabular">{formatMoney(sellPrice, currency)}</div>
        </div>
        <div>
          <div className="text-[10px] text-muted-foreground uppercase">Source price</div>
          <div className="flex items-center gap-1 font-medium tabular">
            {formatMoney(m.price, currency)} <SourceBadge source={m.priceSource} />
          </div>
        </div>
        <div>
          <div className="text-[10px] text-muted-foreground uppercase">Difference</div>
          <div className="font-medium tabular">{formatMoney(m.priceDifference, currency)}</div>
        </div>
        <div>
          <div className="text-[10px] text-muted-foreground uppercase">Est. profit</div>
          <div className={`font-semibold tabular ${m.estimatedProfit !== null && m.estimatedProfit > 0 ? "text-good" : "text-bad"}`}>{formatMoney(m.estimatedProfit, currency)}</div>
        </div>
      </div>
      <div className="grid gap-2 text-xs sm:grid-cols-2">
        <div>
          <div className="mb-1 font-semibold text-good uppercase">Matched</div>
          {m.matched.length ? m.matched.map((x) => <div key={x}>✓ {x}</div>) : <div className="text-muted-foreground">—</div>}
        </div>
        <div>
          <div className="mb-1 font-semibold text-warn uppercase">Different</div>
          {m.differences.length ? m.differences.map((x) => <div key={x}>⚠ {x}</div>) : <div className="text-muted-foreground">No differences found</div>}
        </div>
      </div>
      <div className="flex gap-1 border-t pt-2">
        <Button asChild size="sm" variant="secondary">
          <Link href={`/analyse?url=${encodeURIComponent(m.url)}`}>
            <ScanSearch /> Analyse this product
          </Link>
        </Button>
        <Button asChild size="sm" variant="ghost">
          <a href={m.url} target="_blank" rel="noopener noreferrer">
            <ExternalLink /> Supplier page
          </a>
        </Button>
      </div>
    </Card>
  );
}
