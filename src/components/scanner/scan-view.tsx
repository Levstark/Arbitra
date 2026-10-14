"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, OctagonX, Radar } from "lucide-react";
import { toast } from "sonner";
import { Panel } from "@/components/system/panel";
import { Metric } from "@/components/system/metric";
import { StatusDot } from "@/components/system/status";
import { ErrorState } from "@/components/system/states";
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
  const noMarketplace = (s.type === "seller" || s.type === "discover") && data.results.length === 0 && (s.warnings ?? []).some((w) => /marketplace data is not configured/i.test(w));
  const tone = s.status === "completed" ? "good" : s.status === "failed" ? "bad" : active ? "live" : "idle";
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 space-y-1.5">
          <p className="label-caps">Intelligence · Scan</p>
          <h1 className="text-xl font-semibold tracking-tight sm:text-[22px]">
            Scanner · {data.results.length} result{data.results.length === 1 ? "" : "s"}
          </h1>
          <p className="truncate text-sm text-muted-foreground">{s.name}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={STATUS[s.status] ?? "muted"}>
            <StatusDot tone={tone} label="" pulse={active} />
            {s.status}
          </Badge>
          {s.isDemo ? <Badge variant="excellent">Demo data</Badge> : null}
          {active ? (
            <Button variant="outline" size="sm" onClick={cancel}>
              <OctagonX /> Cancel
            </Button>
          ) : null}
        </div>
      </div>

      <Panel label="Scan progress" icon={Radar} tone={s.status === "failed" ? "bad" : active ? "core" : s.status === "completed" ? "good" : undefined} className="relative" data-testid="scan-progress" data-status={s.status}>
        {active ? (
          <div className="absolute inset-x-0 top-0 h-0.5 overflow-hidden" aria-hidden>
            <span className="absolute inset-y-0 left-0 w-1/3 animate-scan bg-gradient-to-r from-transparent via-core to-transparent" />
          </div>
        ) : null}
        <div className="space-y-4">
          <div className="flex items-center gap-3" role="status" aria-live="polite">
            {active ? <Loader2 className="size-4 animate-spin text-core motion-reduce:animate-none" aria-hidden /> : <Radar className="size-4 text-muted-foreground" aria-hidden />}
            <span className="text-sm font-medium">{s.stage ?? s.status}</span>
            <span className="ml-auto font-mono text-sm font-semibold tabular">{s.progress}%</span>
          </div>
          <Progress value={s.progress} aria-label="Scan progress" />
          <div className="grid grid-cols-3 gap-4">
            <Metric label="Processed" value={s.total ? `${s.processed} / ${s.total}` : active ? `${s.processed} / …` : String(s.processed)} size="sm" />
            <Metric label={s.type === "asin_list" ? "Products with eBay matches" : "Supplier matches found"} value={s.matchesFound} size="sm" />
            <Metric label="Strong opportunities" value={s.strongFound} tone={s.strongFound ? "good" : "muted"} size="sm" />
          </div>
          {active ? <p className="text-xs text-muted-foreground">You can leave this page — the scan keeps running and results are saved as they arrive.</p> : null}
          {s.error ? <ErrorState title="Scan failed" detail={s.error} /> : null}
          {s.warnings?.length ? (
            <ul className="space-y-1 border-t border-border/60 pt-3 text-xs text-muted-foreground">
              {s.warnings.slice(0, 12).map((w, i) => (
                <li key={i}>• {w}</li>
              ))}
            </ul>
          ) : null}
        </div>
      </Panel>

      <div className="flex items-center justify-between gap-2">
        <h2 className="label-caps">Results</h2>
        <div className="w-48">
          <Select
            value={sort}
            onValueChange={(v) => {
              setSort(v);
              load(v);
            }}
          >
            <SelectTrigger aria-label="Sort results">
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
        <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {data.results.map((r) => (
            <ScanResultCard key={r.id} data={r.data} currency={currency} />
          ))}
        </div>
      ) : active ? (
        <EmptyState icon={Radar} title="Results will appear here as they're found" />
      ) : noMarketplace ? (
        // nothing was fetched — say so instead of blaming the filters
        <EmptyState
          icon={Radar}
          title="Nothing to scan — eBay marketplace data isn't connected"
          description={`${s.type === "seller" ? "Seller" : "Discovery"} scans read live eBay listings, and eBay's official API isn't available to Arbitra, so no listings were fetched. This isn't a filter problem. To research ${s.type === "seller" ? "this seller" : "these products"} now: open the listings on eBay and capture them with the Browser Companion, or import eBay Product Research in the Data Inbox.`}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button asChild variant="outline" size="sm"><Link href="/companion">Browser Companion</Link></Button>
              <Button asChild size="sm"><Link href="/data">Import Product Research</Link></Button>
            </div>
          }
        />
      ) : (
        <EmptyState icon={Radar} title="No results matched your filters" description="Try a lower minimum sold quantity, a wider price range, or a different seller/keyword." />
      )}
    </div>
  );
}
