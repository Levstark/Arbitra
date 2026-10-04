"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Compass, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApiError, api } from "@/lib/client-api";
import { ScanFilters, defaultFilters, filtersToPayload, type FilterState } from "@/components/scanner/scan-filters";

export function DiscoverForm({ categories, marketplaceLabel, defaults }: { categories: Array<{ id: string; name: string }>; marketplaceLabel: string; defaults: { minSales: number; minPrice: number; period: number } }) {
  const router = useRouter();
  const [category, setCategory] = useState<string>("any");
  const [keyword, setKeyword] = useState("");
  const [filters, setFilters] = useState<FilterState>({ ...defaultFilters(defaults.minSales, defaults.minPrice, defaults.period), maxCompetition: "10" });
  const [busy, setBusy] = useState(false);

  async function start() {
    if (category === "any" && !keyword.trim()) {
      toast.error("Choose a category or enter a keyword — marketplace searches need one of them.");
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ scanId: string }>("/api/scans", {
        body: { type: "discover", keyword: keyword || null, categoryId: category === "any" ? null : category, maxListings: 40, filters: filtersToPayload(filters) },
      });
      router.push(`/scanner/${res.scanId}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "DUPLICATE_SCAN" && err.details?.scanId) router.push(`/scanner/${err.details.scanId}`);
      else toast.error(err instanceof Error ? err.message : "Couldn't start discovery");
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Discover products</CardTitle>
        <CardDescription>
          Results are ranked by opportunity — recent and sustained sales, fewer competitors, healthy margin and strong data confidence — not simply by most sold. Marketplace:{" "}
          <span className="font-medium text-foreground">{marketplaceLabel}</span> (change in Settings).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Category</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Any category (keyword required)</SelectItem>
                {categories.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="d-kw">Keyword</Label>
            <Input id="d-kw" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="e.g. wall clock, heated throw" />
          </div>
        </div>
        <ScanFilters value={filters} onChange={setFilters} show={["minSold", "period", "minPrice", "maxPrice", "minMarginPct", "maxCompetition", "minOpportunity"]} />
        <Button onClick={start} disabled={busy} className="font-semibold">
          {busy ? <Loader2 className="animate-spin" /> : <Compass />} Discover products
        </Button>
      </CardContent>
    </Card>
  );
}
