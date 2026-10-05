"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ExternalLink, Loader2, Radar, Search, Shuffle, Store } from "lucide-react";
import { toast } from "sonner";
import { formatMoney } from "@/lib/domain/format";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
  const autoRan = useRef(false);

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

  useEffect(() => {
    if (initialSeller && !autoRan.current) {
      autoRan.current = true;
      void run();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSeller]);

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
    <div className="space-y-6">
      <Card>
        <CardContent className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (seller.trim()) run();
            }}
            className="space-y-4"
          >
            <div className="grid gap-3 sm:grid-cols-[2fr_2fr_auto]">
              <div className="space-y-1.5">
                <Label htmlFor="s-seller">eBay seller username</Label>
                <Input id="s-seller" value={seller} onChange={(e) => setSeller(e.target.value)} placeholder="e.g. homeharbour_uk" className="h-10" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="s-kw">Keyword (optional)</Label>
                <Input id="s-kw" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="Narrow to a product type" className="h-10" />
              </div>
              <div className="flex items-end">
                <Button type="submit" disabled={busy || !seller.trim()} className="h-10">
                  {busy ? <Loader2 className="animate-spin" /> : <Search />} Research seller
                </Button>
              </div>
            </div>
            <ScanFilters value={filters} onChange={setFilters} show={["minSold", "period", "minPrice", "maxPrice"]} />
          </form>
          {demoSellers.length ? (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              Demo sellers:
              {demoSellers.map((s) => (
                <button key={s} type="button" onClick={() => setSeller(s)} className="rounded border px-1.5 py-0.5 hover:bg-accent hover:text-foreground">
                  {s}
                </button>
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {error ? <p className="rounded-lg border border-bad/30 bg-bad/10 px-4 py-3 text-sm text-bad">{error}</p> : null}

      {data ? (
        <>
          <div className="grid gap-4 md:grid-cols-[1fr_2fr]">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Store className="size-4" /> {data.seller?.username ?? seller}
                </CardTitle>
                <CardDescription>
                  <a href={`https://www.ebay.co.uk/usr/${encodeURIComponent(data.seller?.username ?? seller)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                    View seller on eBay <ExternalLink className="size-3" />
                  </a>
                </CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4 text-sm">
                <S label="Feedback count" value={data.seller?.feedbackScore?.toLocaleString("en-GB") ?? "—"} />
                <S label="Feedback %" value={data.seller?.feedbackPercentage != null ? `${data.seller.feedbackPercentage}%` : "—"} />
                <S label="Active listings" value={data.activeListings} />
                <S label="Matched researched products" value={data.researchedProducts} />
                <S label="Average listing price" value={formatMoney(data.averagePrice, currency)} />
                <S label="Listings with sold data" value={`${data.listingsWithSalesData} / ${data.analysedListings}`} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Categories</CardTitle>
                <CardDescription>Where this seller&apos;s analysed listings sit.</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {data.categories.length ? data.categories.map((c) => <Badge key={c.name} variant="secondary">{c.name} · {c.count}</Badge>) : <span className="text-sm text-muted-foreground">No category data.</span>}
              </CardContent>
            </Card>
          </div>
          {data.warnings.length ? (
            <ul className="space-y-1 text-xs text-muted-foreground">
              {data.warnings.map((w) => (
                <li key={w}>• {w}</li>
              ))}
            </ul>
          ) : null}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle>Products</CardTitle>
                  <CardDescription>
                    {data.rows.filter((r) => r.passes).length} of {data.rows.length} listings meet your filters. Next step: check competition and find a cheaper supplier for the same item.
                  </CardDescription>
                </div>
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-2">
                    <Switch id="passing" checked={onlyPassing} onCheckedChange={setOnlyPassing} />
                    <Label htmlFor="passing">Only matching filters</Label>
                  </div>
                  <Button onClick={deepScan} disabled={scanBusy}>
                    {scanBusy ? <Loader2 className="animate-spin" /> : <Radar />} Deep scan these products
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {rows.length ? (
                <div className="rounded-lg border">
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
                              {r.imageUrl ? <img src={r.imageUrl} alt="" referrerPolicy="no-referrer" className="size-10 rounded bg-muted object-contain" /> : <div className="size-10 rounded bg-muted" />}
                              <div className="min-w-0">
                                <a href={r.url} target="_blank" rel="noopener noreferrer" className="line-clamp-2 text-[13px] hover:underline">
                                  {r.title}
                                </a>
                                <div className="text-[11px] text-muted-foreground">{r.categoryName}</div>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="font-medium">{formatMoney(r.price + (r.shipping ?? 0), currency)}</TableCell>
                          <TableCell>
                            {r.sold === null ? (
                              <span className="text-xs text-muted-foreground italic">Unavailable</span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 font-semibold">
                                {r.sold} {r.salesSource ? <SourceBadge source={r.salesSource} /> : null}
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {r.salesWindows ? `${r.salesWindows["7"] ?? "—"} / ${r.salesWindows["30"] ?? "—"} / ${r.salesWindows["90"] ?? "—"}` : "—"}
                          </TableCell>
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
              ) : (
                <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">No listings match your filters. Lower the minimum sold quantity or widen the price range.</p>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}

function S({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-semibold tabular">{value}</div>
    </div>
  );
}
