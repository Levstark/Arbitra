"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, OctagonX, Radar } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState } from "@/components/common/empty-state";
import { api } from "@/lib/client-api";
import { ScanResultCard, type ListingCard, type ProductCardData } from "./scan-result-card";

interface ScanData {
  scan: {
    id: string;
    name: string;
    type: string;
    status: string;
    stage: string | null;
    total: number;
    processed: number;
    matchesFound: number;
    strongFound: number;
    progress: number;
    warnings: string[];
    error: string | null;
    isDemo: boolean;
    createdAt: string;
    finishedAt: string | null;
  };
  results: Array<{ id: string; data: ListingCard | ProductCardData }>;
}

const STATUS: Record<string, "good" | "info" | "bad" | "muted"> = { completed: "good", running: "info", queued: "info", failed: "bad", cancelled: "muted" };

export function ScanView({ initial, currency }: { initial: ScanData; currency: string }) {
  const [data, setData] = useState<ScanData>(initial);
  const [sort, setSort] = useState("opportunity");
  const active = data.scan.status === "running" || data.scan.status === "queued";

  const load = useCallback(
    async (s = sort) => {
      try {
        setData(await api<ScanData>(`/api/scans/${initial.scan.id}?sort=${s}`));
      } catch {
        // transient — next poll retries
      }
    },
    [initial.scan.id, sort],
  );

  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => load(), 2000);
    return () => clearInterval(t);
  }, [active, load]);

  async function cancel() {
    try {
      await api(`/api/scans/${data.scan.id}/cancel`, { method: "POST" });
      toast.message("Scan cancelled");
      load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't cancel");
    }
  }

  const s = data.scan;
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">
            Scanner · {data.results.length} result{data.results.length === 1 ? "" : "s"}
          </h1>
          <p className="text-sm text-muted-foreground">{s.name}</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={STATUS[s.status] ?? "muted"}>{s.status}</Badge>
          {s.isDemo ? <Badge variant="excellent">Demo data</Badge> : null}
          {active ? (
            <Button variant="outline" size="sm" onClick={cancel}>
              <OctagonX /> Cancel
            </Button>
          ) : null}
        </div>
      </div>

      <Card>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-3">
            {active ? <Loader2 className="size-4 animate-spin text-primary" /> : <Radar className="size-4 text-muted-foreground" />}
            <span className="text-sm font-medium">{s.stage ?? s.status}</span>
            <span className="ml-auto text-sm font-semibold tabular">{s.progress}%</span>
          </div>
          <Progress value={s.progress} />
          <div className="grid grid-cols-3 gap-4 text-sm">
            <div>
              <div className="text-xs text-muted-foreground">Processed</div>
              <div className="font-semibold tabular">
                {s.processed} / {s.total || "…"}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">{s.type === "asin_list" ? "Products with eBay matches" : "Supplier matches found"}</div>
              <div className="font-semibold tabular">{s.matchesFound}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Strong opportunities</div>
              <div className="font-semibold text-good tabular">{s.strongFound}</div>
            </div>
          </div>
          {active ? <p className="text-xs text-muted-foreground">You can leave this page — the scan keeps running and results are saved as they arrive.</p> : null}
          {s.error ? <p className="rounded-md border border-bad/30 bg-bad/10 px-3 py-2 text-sm text-bad">{s.error}</p> : null}
          {s.warnings?.length ? (
            <ul className="space-y-1 border-t pt-3 text-xs text-muted-foreground">
              {s.warnings.slice(0, 12).map((w, i) => (
                <li key={i}>• {w}</li>
              ))}
            </ul>
          ) : null}
        </CardContent>
      </Card>

      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Results</h2>
        <div className="w-48">
          <Select
            value={sort}
            onValueChange={(v) => {
              setSort(v);
              load(v);
            }}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="opportunity">Highest opportunity</SelectItem>
              <SelectItem value="sold">Most sold (30d)</SelectItem>
              <SelectItem value="margin">Highest margin</SelectItem>
              <SelectItem value="price">Lowest price</SelectItem>
              <SelectItem value="recent">Newest first</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      {data.results.length ? (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {data.results.map((r) => (
            <ScanResultCard key={r.id} data={r.data} currency={currency} />
          ))}
        </div>
      ) : (
        <EmptyState icon={Radar} title={active ? "Results will appear here as they're found" : "No results matched your filters"} description={active ? undefined : "Try a lower minimum sold quantity, a wider price range, or a different seller/keyword."} />
      )}
    </div>
  );
}
