"use client";

import { ProductImage } from "@/components/product/product-image";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ExternalLink, Loader2, Radar, Search, Shuffle, Store, Target } from "lucide-react";
import { toast } from "sonner";
import { formatMoney } from "@/lib/domain/format";
import { Panel } from "@/components/system/panel";
import { ScanLoader } from "@/components/system/scan";
import { ErrorState } from "@/components/system/states";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SourceBadge } from "@/components/metrics/source-badge";
import { ApiError, api } from "@/lib/client-api";
import { ScanFilters, defaultFilters, filtersToPayload, type FilterState } from "@/components/scanner/scan-filters";

interface SellerResult {
  seller: { username: string; feedbackScore: number | null; feedbackPercentage: number | null; topRated: boolean | null } | null;
  activeListings: number;
  analysedListings: number;
  researchedProducts: number;
  categories: Array<{ name: string; count: number }>;
  averagePrice: number | null;
  listingsWithSalesData: number;
  rows: Array<{
    listingId: string;
    legacyItemId: string | null;
    title: string;
    url: string;
    imageUrl: string | null;
    price: number;
    shipping: number | null;
    categoryName: string | null;
    sold: number | null;
    salesWindows: Record<string, number> | null;
    lastSoldAt: string | null;
    salesSource: string | null;
    salesMethod: string | null;
    passes: boolean;
    failReason: string | null;
  }>;
  warnings: string[];
  mode: "demo" | "live";
}

const REASON: Record<string, string> = { no_sales_data: "No sold data", sold: "Below min sold", price: "Outside price range" };

export function SellerResearch({ initialSeller, defaults, currency, demoSellers }: { initialSeller?: string; defaults: { minSales: number; minPrice: number; period: number }; currency: string; demoSellers: string[] }) {
  const router = useRouter();
  const [seller, setSeller] = useState(initialSeller ?? "");
  const [keyword, setKeyword] = useState("");
  const [filters, setFilters] = useState<FilterState>(defaultFilters(defaults.minSales, defaults.minPrice, defaults.period));
  const [busy, setBusy] = useState(false);
  const [scanBusy, setScanBusy] = useState(false);
  const [onlyPassing, setOnlyPassing] = useState(true);
  const [data, setData] = useState<SellerResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      setData(await api<SellerResult>("/api/sellers/analyse", { body: { seller, keyword: keyword || null, filters: filtersToPayload(filters) } }));
      router.refresh(); // refresh the server-rendered "sellers in your research" list (Seller Intelligence)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Seller research failed");
    } finally {
      setBusy(false);
    }
  }


  async function deepScan() {
    setScanBusy(true);
    try {
      const res = await api<{ scanId: string }>("/api/scans", { body: { type: "seller", seller, keyword: keyword || null, maxListings: 30, filters: filtersToPayload(filters) } });
      router.push(`/scanner/${res.scanId}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "DUPLICATE_SCAN" && err.details?.scanId) router.push(`/scanner/${err.details.scanId}`);
      else toast.error(err instanceof Error ? err.message : "Couldn't start scan");
      setScanBusy(false);
    }
  }

  const rows = data ? data.rows.filter((r) => !onlyPassing || r.passes) : [];
  const period = filters.period;

  return (
    <div className="space-y-4">
      <Panel label="Seller intelligence" icon={Search} tone="core">
        <form className="space-y-3" onSubmit={e => { e.preventDefault(); if (seller.trim()) router.push(`/sellers?seller=${encodeURIComponent(seller.trim())}`); }}>
          <Label htmlFor="primary-seller">Seller username</Label>
          <Input id="primary-seller" value={seller} onChange={e => setSeller(e.target.value)} autoComplete="off" autoCapitalize="none" placeholder="eBay seller username" className="min-h-11" />
          <p className="text-sm text-muted-foreground">Period: last 30 days of observed sales. Longer captured history remains available in the results.</p>
          <Button type="submit" className="min-h-11 w-full sm:w-auto" disabled={!seller.trim()}><Target /> Find this seller&apos;s winning products</Button>
        </form>
        <details className="mt-4 border-t border-border pt-3">
          <summary className="cursor-pointer min-h-11 text-sm">Advanced filters and live listing lookup</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (seller.trim()) run();
          }}
          className="space-y-4"
        >
          <div className="grid gap-3 sm:grid-cols-[2fr_2fr_auto]">
            <div className="space-y-1.5">
              <Label htmlFor="s-seller" className="label-caps text-core">eBay seller username</Label>
              <Input id="s-seller" value={seller} onChange={(e) => setSeller(e.target.value)} placeholder="e.g. homeharbour_uk" className="h-10 font-mono" autoComplete="off" autoCapitalize="none" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="s-kw" className="label-caps">Keyword (optional)</Label>
              <Input id="s-kw" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="Narrow to a product type" className="h-10" />
            </div>
            <div className="flex items-end">
              <Button type="submit" disabled={busy || !seller.trim()} className="h-10 w-full sm:w-auto">
                {busy ? <Loader2 className="animate-spin" /> : <Search />} Research seller
              </Button>
            </div>
          </div>
          <ScanFilters value={filters} onChange={setFilters} show={["minSold", "period", "minPrice", "maxPrice"]} />
        </form>
        {demoSellers.length ? (
          <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-3 text-xs text-muted-foreground">
            <span className="label-caps mr-1">Demo sellers</span>
            {demoSellers.map((s) => (
              <button key={s} type="button" onClick={() => setSeller(s)} className="rounded border border-border/70 bg-surface-2/60 px-1.5 py-0.5 font-mono text-[11px] hover:border-core/40 hover:text-foreground">
                {s}
              </button>
            ))}
          </div>
        ) : null}
        </details>
      </Panel>

      {busy ? <ScanLoader label={`Researching ${seller.trim() || "seller"}…`} detail="Reading their active listings and any legitimately available sold data." /> : null}
      {error ? <ErrorState title="Seller research failed" detail={error} /> : null}

      {data ? (
        <>
          <div className="grid gap-4 md:grid-cols-[1fr_2fr]">
            <Panel
              label="Seller profile"
              title={
                <span className="flex items-center gap-2">
                  <Store className="size-4 text-core" aria-hidden /> {data.seller?.username ?? seller}
                </span>
              }
              meta={
                <a href={`https://www.ebay.co.uk/usr/${encodeURIComponent(data.seller?.username ?? seller)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-core hover:underline">
                  eBay <ExternalLink className="size-3" aria-hidden />
                  <span className="sr-only">View seller on eBay</span>
                </a>
              }
            >
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                <S label="Feedback count" value={data.seller?.feedbackScore?.toLocaleString("en-GB") ?? "—"} />
                <S label="Feedback %" value={data.seller?.feedbackPercentage != null ? `${data.seller.feedbackPercentage}%` : "—"} />
                <S label="Active listings" value={data.activeListings} />
                <S label="Matched researched products" value={data.researchedProducts} />
                <S label="Average listing price" value={formatMoney(data.averagePrice, currency)} />
                <S label="Listings with sold data" value={`${data.listingsWithSalesData} / ${data.analysedListings}`} />
              </dl>
            </Panel>
            <Panel label="Categories" meta={<span className="font-mono tabular">{data.categories.length}</span>}>
              <p className="mb-2 text-xs text-muted-foreground">Where this seller&apos;s analysed listings sit.</p>
              <div className="flex flex-wrap gap-2">
                {data.categories.length ? (
                  data.categories.map((c) => (
                    <Badge key={c.name} variant="secondary">
                      {c.name} · <span className="font-mono tabular">{c.count}</span>
                    </Badge>
                  ))
                ) : (
                  <span className="text-sm text-muted-foreground">No category data.</span>
                )}
              </div>
            </Panel>
          </div>
          {data.warnings.length ? (
            <ul className="space-y-1 text-xs text-muted-foreground">
              {data.warnings.map((w) => (
                <li key={w}>• {w}</li>
              ))}
            </ul>
          ) : null}
          <Panel
            label="Products"
            meta={<span className="font-mono tabular">{data.rows.filter((r) => r.passes).length}/{data.rows.length} match</span>}
            bodyClassName="space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                {data.rows.filter((r) => r.passes).length} of {data.rows.length} listings meet your filters. Next step: check competition and find a cheaper supplier for the same item.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <Switch id="passing" checked={onlyPassing} onCheckedChange={setOnlyPassing} />
                  <Label htmlFor="passing" className="text-xs">Only matching filters</Label>
                </div>
                <Button onClick={deepScan} disabled={scanBusy} size="sm">
                  {scanBusy ? <Loader2 className="animate-spin" /> : <Radar />} Deep scan these products
                </Button>
              </div>
            </div>
            {rows.length ? (
              <>
                {/* phone: one card per listing */}
                <ul className="space-y-2 sm:hidden" data-testid="seller-rows-mobile">
                  {rows.map((r) => (
                    <li key={r.listingId} className="rounded-md border border-border/70 bg-surface-1/50 p-3 text-sm">
                      <div className="flex gap-3">
                        <ProductImage src={r.imageUrl} alt="" size={48} className="size-12 shrink-0 rounded border border-border/60 bg-surface-2 object-contain" />
                        <div className="min-w-0 flex-1">
                          <a href={r.url} target="_blank" rel="noopener noreferrer" className="line-clamp-2 text-[13px] hover:underline">
                            {r.title}
                          </a>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] tabular">
                            <span className="font-semibold">{formatMoney(r.price + (r.shipping ?? 0), currency)}</span>
                            <span className={r.sold === null ? "text-muted-foreground italic" : ""}>{r.sold === null ? "Sold: unavailable" : `${r.sold} sold / ${period}d`}</span>
                            {r.passes ? <Badge variant="good">Matches filters</Badge> : <Badge variant="muted">{REASON[r.failReason ?? ""] ?? r.failReason}</Badge>}
                          </div>
                        </div>
                      </div>
                      <Button asChild variant="ghost" size="sm" className="mt-2 w-full">
                        <Link href={`/supplier-match?item=${encodeURIComponent(r.legacyItemId ?? r.listingId)}`}>
                          <Shuffle /> Find supplier
                        </Link>
                      </Button>
                    </li>
                  ))}
                </ul>
                <div className="hidden rounded-md border border-border/70 sm:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="min-w-[300px]">Listing</TableHead>
                        <TableHead>Price</TableHead>
                        <TableHead>Sold ({period}d)</TableHead>
                        <TableHead>7d / 30d / 90d</TableHead>
                        <TableHead>Last sale</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((r) => (
                        <TableRow key={r.listingId}>
                          <TableCell className="whitespace-normal">
                            <div className="flex items-center gap-3">
                              <ProductImage src={r.imageUrl} alt="" size={40} className="size-10 rounded border border-border/60 bg-surface-2 object-contain" />
                              <div className="min-w-0">
                                <a href={r.url} target="_blank" rel="noopener noreferrer" className="line-clamp-2 text-[13px] hover:underline">
                                  {r.title}
                                </a>
                                <div className="text-[11px] text-muted-foreground">{r.categoryName}</div>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="font-mono font-medium tabular">{formatMoney(r.price + (r.shipping ?? 0), currency)}</TableCell>
                          <TableCell>
                            {r.sold === null ? (
                              <span className="text-xs text-muted-foreground italic">Unavailable</span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 font-mono font-semibold tabular">
                                {r.sold} {r.salesSource ? <SourceBadge source={r.salesSource} /> : null}
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="font-mono text-muted-foreground tabular">{r.salesWindows ? `${r.salesWindows["7"] ?? "—"} / ${r.salesWindows["30"] ?? "—"} / ${r.salesWindows["90"] ?? "—"}` : "—"}</TableCell>
                          <TableCell className="text-muted-foreground">{r.lastSoldAt ? new Date(r.lastSoldAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "—"}</TableCell>
                          <TableCell>{r.passes ? <Badge variant="good">Matches filters</Badge> : <Badge variant="muted">{REASON[r.failReason ?? ""] ?? r.failReason}</Badge>}</TableCell>
                          <TableCell className="text-right">
                            <Button asChild variant="ghost" size="sm">
                              <Link href={`/supplier-match?item=${encodeURIComponent(r.legacyItemId ?? r.listingId)}`}>
                                <Shuffle /> Find supplier
                              </Link>
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </>
            ) : (
              <p className="rounded-lg border border-dashed border-border-strong/60 bg-surface-1/40 p-6 text-center text-sm text-muted-foreground">No listings match your filters. Lower the minimum sold quantity or widen the price range.</p>
            )}
          </Panel>
        </>
      ) : null}
    </div>
  );
}

function S({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="label-caps truncate">{label}</dt>
      <dd className={cn("mt-0.5 font-mono font-semibold tabular", value === "—" && "text-subtle")}>{value}</dd>
    </div>
  );
}
