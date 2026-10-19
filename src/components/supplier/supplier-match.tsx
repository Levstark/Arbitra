"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Check, CheckCircle2, ExternalLink, Factory, GitCompareArrows, Loader2, ScanSearch, Search } from "lucide-react";
import { formatMoney } from "@/lib/domain/format";
import { Card } from "@/components/ui/card";
import { Panel } from "@/components/system/panel";
import { ScanLoader } from "@/components/system/scan";
import { ErrorState } from "@/components/system/states";
import { EmptyState } from "@/components/common/empty-state";
import { cn } from "@/lib/utils";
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
  currency: string;
  shipping: number | null;
  profitLimitations: string[];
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
  sellPrice?: number | null;
  exact: Match[];
  alternatives: Match[];
  mode: "demo" | "live";
}

export function SupplierMatch({ initialItem }: { initialItem?: string; currency: string }) {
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

  const best = data ? [...data.exact, ...data.alternatives].map((m) => m.estimatedProfit).filter((v): v is number => v !== null).sort((x, y) => y - x)[0] ?? null : null;

  return (
    <div className="space-y-4">
      <Panel label="Source listing" icon={Search} tone="core">
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (item.trim()) run();
          }}
        >
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="item" className="label-caps text-core">eBay listing URL or item number</Label>
            <Input id="item" value={item} onChange={(e) => setItem(e.target.value)} placeholder="https://www.ebay.co.uk/itm/123456789012" className="h-11 font-mono" autoComplete="off" />
          </div>
          <Button type="submit" disabled={busy || !item.trim()} className="h-11">
            {busy ? <Loader2 className="animate-spin" /> : <Search />} Find supplier matches
          </Button>
        </form>
      </Panel>
      {busy ? <ScanLoader label="Searching for supplier matches…" detail="Reading the listing, then comparing supplier items spec by spec." /> : null}
      {error ? (
        <ErrorState
          title="Supplier search failed"
          detail={error}
          action={
            item.trim() ? (
              <Button type="button" size="sm" variant="outline" onClick={() => void run()}>
                Try again
              </Button>
            ) : null
          }
        />
      ) : null}
      {data ? (
        <>
          <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
            <Panel label="eBay listing" meta={<SourceBadge source={data.listing.source} />}>
              <div className="flex gap-4">
                <div className="size-20 shrink-0">
                  <ProductImage src={data.listing.imageUrl} alt="" size={80} className="size-20 rounded-md border border-border/60 bg-surface-2 object-contain" />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <a href={data.listing.url} target="_blank" rel="noopener noreferrer" className="line-clamp-2 text-sm font-medium hover:underline">
                    {data.listing.title}
                  </a>
                  <div className="text-sm">
                    <span className="label-caps mr-1.5">Selling price</span>
                    <span className="font-mono font-semibold tabular">{formatMoney(data.listing.price, data.listing.currency)}</span> · {data.listing.shipping == null ? "Postage not measured" : `Postage ${formatMoney(data.listing.shipping, data.listing.currency)}`} · {data.listing.seller.username}
                  </div>
                </div>
              </div>
            </Panel>
            <Panel label="Original listing requirements">
              <p className="mb-2 text-xs text-muted-foreground">What a supplier item must match to be the same product.</p>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                {Object.entries(data.requirements).map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="label-caps truncate">{k}</dt>
                    <dd className="truncate font-medium">{v || <span className="font-normal text-muted-foreground italic">not stated</span>}</dd>
                  </div>
                ))}
              </dl>
            </Panel>
          </div>
          {!data.supported ? (
            <Alert variant="info">
              <AlertDescription>{data.message}</AlertDescription>
            </Alert>
          ) : (
            <>
              <div className="surface-panel grid grid-cols-3 divide-x divide-border/60 rounded-lg text-center" data-testid="supplier-summary">
                <div className="px-2 py-2.5">
                  <p className="label-caps">Exact matches</p>
                  <p className={cn("mt-0.5 font-mono text-xl font-semibold tabular", data.exact.length ? "text-good" : "text-subtle")}>{data.exact.length}</p>
                </div>
                <div className="px-2 py-2.5">
                  <p className="label-caps">Alternatives</p>
                  <p className={cn("mt-0.5 font-mono text-xl font-semibold tabular", data.alternatives.length ? "text-warn" : "text-subtle")}>{data.alternatives.length}</p>
                </div>
                <div className="px-2 py-2.5">
                  <p className="label-caps">Best est. profit</p>
                  <p className={cn("mt-0.5 font-mono text-xl font-semibold tabular", best === null ? "text-subtle" : best > 0 ? "text-good" : "text-bad")}>{best === null ? "—" : formatMoney(best, "GBP")}</p>
                </div>
              </div>
              <section className="space-y-3" aria-labelledby="sm-exact">
                <div>
                  <h2 id="sm-exact" className="label-caps flex items-center gap-1.5 text-good">
                    <CheckCircle2 className="size-3.5" aria-hidden /> Exact Product Match
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">Requires an identifier match, at least 90% confidence and no known specification conflicts. Confirm any unstated attributes before buying.</p>
                </div>
                {data.exact.length ? (
                  <div className="grid gap-3 md:grid-cols-2">
                    {data.exact.map((m) => (
                      <MatchCard key={m.url} m={m} currency={data.listing.currency} sellPrice={data.sellPrice ?? null} exact />
                    ))}
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-border-strong/60 bg-surface-1/40 p-5 text-sm text-muted-foreground">No identical supplier item found. Check the alternatives below — and their differences — before deciding.</p>
                )}
              </section>
              <section className="space-y-3" aria-labelledby="sm-alt">
                <div>
                  <h2 id="sm-alt" className="label-caps flex items-center gap-1.5 text-warn">
                    <GitCompareArrows className="size-3.5" aria-hidden /> Alternative Product Finder
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">Similar supplier items. Every difference is listed — an alternative is never the identical item.</p>
                </div>
                {data.alternatives.length ? (
                  <div className="grid gap-3 md:grid-cols-2">
                    {data.alternatives.map((m) => (
                      <MatchCard key={m.url} m={m} currency={data.listing.currency} sellPrice={data.sellPrice ?? null} />
                    ))}
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-border-strong/60 bg-surface-1/40 p-5 text-sm text-muted-foreground">No similar supplier items found.</p>
                )}
              </section>
            </>
          )}
        </>
      ) : !busy && !error ? (
        <EmptyState icon={Factory} title="Start from a listing that sells" description="Paste an eBay listing URL or item number. Arbitra reads its specifications, then shows the identical supplier item (if any) and close alternatives with every difference spelled out." />
      ) : null}
    </div>
  );
}

function MatchCard({ m, currency, sellPrice, exact }: { m: Match; currency: string; sellPrice: number | null; exact?: boolean }) {
  return (
    <Card className={cn("relative gap-3 overflow-hidden px-4 py-3.5 before:absolute before:inset-y-0 before:left-0 before:w-[2px]", exact ? "before:bg-good" : "before:bg-warn")} data-exact={exact ? "true" : "false"}>
      <div className="flex gap-3">
        <div className="size-16 shrink-0">
          <ProductImage src={m.imageUrl} alt="" size={64} className="size-16 rounded-md border border-border/60 bg-surface-2 object-contain" />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="line-clamp-2 text-sm font-medium">{m.title}</div>
          <div className="flex flex-wrap items-center gap-1.5">
            <MatchBadge score={m.matchScore} />
            {exact ? <Badge variant="good">Identifier match</Badge> : <Badge variant="warn">Alternative — check differences</Badge>}
          </div>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-2 rounded-md border border-border/60 bg-surface-1/50 p-2 text-sm sm:grid-cols-4">
        <div className="min-w-0">
          <dt className="label-caps text-[9.5px]">eBay price</dt>
          <dd className="font-mono font-medium tabular">{formatMoney(sellPrice, currency)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="label-caps text-[9.5px]">Source price</dt>
          <dd className="flex flex-wrap items-center gap-1 font-mono font-medium tabular">
            {formatMoney(m.price, m.currency)} <SourceBadge source={m.priceSource} />
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="label-caps text-[9.5px]">Difference</dt>
          <dd className="font-mono font-medium tabular">{formatMoney(m.priceDifference, "GBP")}</dd>
        </div>
        <div className="min-w-0">
          <dt className="label-caps text-[9.5px]">Est. profit</dt>
          <dd className={`font-mono font-semibold tabular ${m.estimatedProfit === null ? "text-subtle" : m.estimatedProfit > 0 ? "text-good" : "text-bad"}`}>{formatMoney(m.estimatedProfit, "GBP")}</dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">Supplier delivery: {m.shipping == null ? "Not measured" : formatMoney(m.shipping, m.currency)}. Profit is an estimate before income tax using your configured fees and costs.</p>
      {m.profitLimitations.length > 0 && <ul className="text-xs text-warn">{m.profitLimitations.map(reason => <li key={reason}>{reason}</li>)}</ul>}
      <div className="grid gap-2 text-xs sm:grid-cols-2">
        <div>
          <div className="label-caps mb-1 text-good">Matched</div>
          {m.matched.length ? (
            <ul className="space-y-0.5">
              {m.matched.map((x) => (
                <li key={x} className="flex gap-1.5">
                  <Check className="mt-0.5 size-3 shrink-0 text-good" aria-hidden /> {x}
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-muted-foreground">—</div>
          )}
        </div>
        <div>
          <div className="label-caps mb-1 text-warn">Different</div>
          {m.differences.length ? (
            <ul className="space-y-0.5">
              {m.differences.map((x) => (
                <li key={x} className="flex gap-1.5">
                  <AlertTriangle className="mt-0.5 size-3 shrink-0 text-warn" aria-hidden /> {x}
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-muted-foreground">No differences found</div>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-1 border-t border-border/60 pt-2">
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
