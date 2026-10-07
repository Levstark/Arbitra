"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Radar } from "lucide-react";
import { toast } from "sonner";
import { Panel } from "@/components/system/panel";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { ApiError, api } from "@/lib/client-api";
import { ScanFilters, defaultFilters, filtersToPayload, type FilterState } from "./scan-filters";

export function NewScanForm({ defaults, initialSeller, demoSellers }: { defaults: { minSales: number; minPrice: number; period: number }; initialSeller?: string; demoSellers: string[] }) {
  const router = useRouter();
  const [tab, setTab] = useState<"seller" | "asin_list">("seller");
  const [seller, setSeller] = useState(initialSeller ?? "");
  const [keyword, setKeyword] = useState("");
  const [maxListings, setMaxListings] = useState("30");
  const [urls, setUrls] = useState("");
  const [filters, setFilters] = useState<FilterState>(defaultFilters(defaults.minSales, defaults.minPrice, defaults.period));
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    try {
      const body =
        tab === "seller"
          ? { type: "seller", seller, keyword: keyword || null, maxListings: Number(maxListings) || 30, filters: filtersToPayload(filters) }
          : {
              type: "asin_list",
              urls: urls
                .split(/[\s,]+/)
                .map((u) => u.trim())
                .filter(Boolean),
              filters: { ...filtersToPayload(filters), minSold: 0, minPrice: null, maxPrice: null },
            };
      const res = await api<{ scanId: string }>("/api/scans", { body });
      router.push(`/scanner/${res.scanId}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "DUPLICATE_SCAN" && err.details?.scanId) {
        toast.message(err.message);
        router.push(`/scanner/${err.details.scanId}`);
      } else toast.error(err instanceof Error ? err.message : "Couldn't start the scan");
      setBusy(false);
    }
  }

  return (
    <Panel label="New scan" icon={Radar} tone="core" bodyClassName="space-y-5">
        <p className="text-xs text-muted-foreground">Scans run in the background — you can leave this page and come back. Each result is analysed for demand, competition and a supplier match.</p>
        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
          <TabsList className="w-full justify-start overflow-x-auto sm:w-auto">
            <TabsTrigger value="seller">Scan an eBay seller</TabsTrigger>
            <TabsTrigger value="asin_list">Scan Amazon products</TabsTrigger>
          </TabsList>
          <TabsContent value="seller" className="space-y-3 pt-2">
            <div className="grid gap-3 sm:grid-cols-[2fr_2fr_1fr]">
              <div className="space-y-1.5">
                <Label htmlFor="seller" className="label-caps text-core">eBay seller username</Label>
                <Input id="seller" value={seller} onChange={(e) => setSeller(e.target.value)} placeholder="e.g. homeharbour_uk" className="font-mono" autoComplete="off" autoCapitalize="none" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="kw" className="label-caps">Keyword (optional)</Label>
                <Input id="kw" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="Narrows the search and saves API calls" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="max" className="label-caps">Max results</Label>
                <Input id="max" inputMode="numeric" className="font-mono" value={maxListings} onChange={(e) => setMaxListings(e.target.value)} />
              </div>
            </div>
            {demoSellers.length ? (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <span className="label-caps mr-1">Demo sellers</span>
                {demoSellers.map((s) => (
                  <button key={s} type="button" onClick={() => setSeller(s)} className="rounded border border-border/70 bg-surface-2/60 px-1.5 py-0.5 font-mono text-[11px] hover:border-core/40 hover:text-foreground">
                    {s}
                  </button>
                ))}
              </div>
            ) : null}
          </TabsContent>
          <TabsContent value="asin_list" className="space-y-2 pt-2">
            <Label htmlFor="urls" className="label-caps text-core">Amazon URLs or ASINs (one per line, up to 50)</Label>
            <Textarea id="urls" rows={5} value={urls} onChange={(e) => setUrls(e.target.value)} placeholder={"https://www.amazon.co.uk/dp/B0XXXXXXXX\nB0YYYYYYYY"} className="font-mono text-xs" />
          </TabsContent>
        </Tabs>
        <ScanFilters
          value={filters}
          onChange={setFilters}
          show={tab === "seller" ? undefined : ["minMarginPct", "maxCompetition", "minOpportunity"]}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={start} disabled={busy || (tab === "seller" ? !seller.trim() : !urls.trim())} className="font-semibold tracking-wide">
            {busy ? <Loader2 className="animate-spin" /> : <Radar />} APPLY FILTERS &amp; SCAN
          </Button>
          <p className="text-xs text-muted-foreground">
            Listings without sold data can&apos;t be checked against a minimum-sold filter, so they&apos;re left out (and counted in the scan summary).
          </p>
        </div>
    </Panel>
  );
}
