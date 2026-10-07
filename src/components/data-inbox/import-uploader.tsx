"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileUp, Loader2, Upload, X } from "lucide-react";
import { IMPORT_KIND_LABELS, IMPORT_KINDS, type ImportKind, type NormalizedRecord, type ProcessedImport } from "@/lib/ingestion/types";
import type { ImportOutcome } from "@/lib/ingestion/outcome";
import { TRENDS_CAVEAT } from "@/lib/ingestion/trends";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { commitImport, parseImport } from "./import-client";
import { ImportOutcomeView, ImportStats, IssueList, PrivacyNote } from "./import-summary";
import { cn } from "@/lib/utils";

export interface ProductOption {
  id: string;
  title: string;
  isDemo: boolean;
}

const money = (n: number | null | undefined, cur = "GBP") => (n === null || n === undefined ? "—" : `${cur === "GBP" ? "£" : `${cur} `}${n.toFixed(2)}`);
const num = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n.toLocaleString("en-GB"));
const pct = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${n}%`);
const day = (s: string | null | undefined) => (s ? s.slice(0, 10) : "—");

type Col = [string, (r: NormalizedRecord) => string];
function columnsFor(r: NormalizedRecord | undefined): Col[] {
  switch (r?.kind) {
    case "own_sale":
      return [["Sale date", (x) => day((x as Extract<NormalizedRecord, { kind: "own_sale" }>).saleDate)], ["Item", (x) => (x as Extract<NormalizedRecord, { kind: "own_sale" }>).itemId ?? "—"], ["Title", (x) => (x as Extract<NormalizedRecord, { kind: "own_sale" }>).title], ["Qty", (x) => num((x as Extract<NormalizedRecord, { kind: "own_sale" }>).quantity)], ["Total", (x) => { const s = x as Extract<NormalizedRecord, { kind: "own_sale" }>; return money(s.totalPrice, s.currency); }], ["eBay fees", (x) => { const s = x as Extract<NormalizedRecord, { kind: "own_sale" }>; return money(s.ebayFees === null ? null : Math.abs(s.ebayFees), s.currency); }]];
    case "own_listing":
      return [["Item", (x) => (x as Extract<NormalizedRecord, { kind: "own_listing" }>).itemId], ["Title", (x) => (x as Extract<NormalizedRecord, { kind: "own_listing" }>).title], ["Price", (x) => { const s = x as Extract<NormalizedRecord, { kind: "own_listing" }>; return money(s.price, s.currency); }], ["Available", (x) => num((x as Extract<NormalizedRecord, { kind: "own_listing" }>).quantityAvailable)], ["Sold", (x) => num((x as Extract<NormalizedRecord, { kind: "own_listing" }>).quantitySold)], ["Page views", (x) => num((x as Extract<NormalizedRecord, { kind: "own_listing" }>).pageViews)]];
    case "ad_stat":
      return [["Item / campaign", (x) => { const s = x as Extract<NormalizedRecord, { kind: "ad_stat" }>; return s.itemId ?? s.campaign ?? "—"; }], ["Impressions", (x) => num((x as Extract<NormalizedRecord, { kind: "ad_stat" }>).impressions)], ["Clicks", (x) => num((x as Extract<NormalizedRecord, { kind: "ad_stat" }>).clicks)], ["Sold", (x) => num((x as Extract<NormalizedRecord, { kind: "ad_stat" }>).soldQuantity)], ["Ad sales", (x) => { const s = x as Extract<NormalizedRecord, { kind: "ad_stat" }>; return money(s.salesAmount, s.currency); }], ["Ad fees", (x) => { const s = x as Extract<NormalizedRecord, { kind: "ad_stat" }>; return money(s.adFees, s.currency); }]];
    case "product_research":
      return [["Query", (x) => (x as Extract<NormalizedRecord, { kind: "product_research" }>).query], ["Period", (x) => { const s = x as Extract<NormalizedRecord, { kind: "product_research" }>; return s.periodLabel ?? (s.periodDays ? `${s.periodDays} days` : "—"); }], ["Avg sold", (x) => { const s = x as Extract<NormalizedRecord, { kind: "product_research" }>; return money(s.avgSoldPrice, s.currency); }], ["Sell-through", (x) => pct((x as Extract<NormalizedRecord, { kind: "product_research" }>).sellThroughPct)], ["Total sold", (x) => num((x as Extract<NormalizedRecord, { kind: "product_research" }>).totalSold)], ["Sellers", (x) => num((x as Extract<NormalizedRecord, { kind: "product_research" }>).sellerCount)]];
    case "supplier_product":
      return [["Supplier", (x) => (x as Extract<NormalizedRecord, { kind: "supplier_product" }>).supplier], ["Title", (x) => (x as Extract<NormalizedRecord, { kind: "supplier_product" }>).title], ["Price", (x) => { const s = x as Extract<NormalizedRecord, { kind: "supplier_product" }>; return money(s.price, s.currency); }], ["Postage", (x) => { const s = x as Extract<NormalizedRecord, { kind: "supplier_product" }>; return money(s.postage, s.currency); }], ["Stock", (x) => (x as Extract<NormalizedRecord, { kind: "supplier_product" }>).stockStatus.replace(/_/g, " ")], ["SKU / ASIN", (x) => (x as Extract<NormalizedRecord, { kind: "supplier_product" }>).supplierRef ?? "—"]];
    case "trend":
      return [["Keyword", (x) => (x as Extract<NormalizedRecord, { kind: "trend" }>).keyword], ["Region", (x) => (x as Extract<NormalizedRecord, { kind: "trend" }>).geo ?? "—"], ["Dates", (x) => { const s = x as Extract<NormalizedRecord, { kind: "trend" }>; return `${day(s.dateFrom)} → ${day(s.dateTo)}`; }], ["Points", (x) => num((x as Extract<NormalizedRecord, { kind: "trend" }>).points.length)], ["Direction", (x) => (x as Extract<NormalizedRecord, { kind: "trend" }>).direction], ["Change", (x) => { const c = (x as Extract<NormalizedRecord, { kind: "trend" }>).changePct; return c === null ? "—" : `${c >= 0 ? "+" : ""}${c}%`; }]];
    default:
      return [];
  }
}

export function ImportUploader({
  products,
  defaultCurrency,
  marketplace,
  kinds,
  title = "Import a file",
  hint,
  allowCreateProducts = false,
}: {
  products: ProductOption[];
  defaultCurrency: string;
  marketplace: string;
  /** Kinds offered in the "treat as" override (default: all). */
  kinds?: ImportKind[];
  title?: string;
  hint?: React.ReactNode;
  allowCreateProducts?: boolean;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [kind, setKind] = useState<ImportKind | "">("");
  const [productId, setProductId] = useState("");
  const [createProducts, setCreateProducts] = useState(true);
  const [preview, setPreview] = useState<ProcessedImport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"parsing" | "importing" | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [dragging, setDragging] = useState(false);
  const offered = kinds ?? IMPORT_KINDS;

  const reset = () => {
    setFile(null);
    setText("");
    setPreview(null);
    setError(null);
    setOutcome(null);
    setProgress(null);
    if (inputRef.current) inputRef.current.value = "";
  };

  async function runPreview(f: File | null, t: string, k: ImportKind | "") {
    setBusy("parsing");
    setError(null);
    setOutcome(null);
    setPreview(null);
    try {
      const res = await parseImport({ file: f, text: t, kind: k || null, defaultCurrency, marketplace, productId: productId || null });
      if (!res.ok) setError(res.error);
      else if (kinds && !kinds.includes(res.result.kind)) setError(`This looks like a ${IMPORT_KIND_LABELS[res.result.kind]} — import it from the matching tab, or choose a different type below.`);
      else setPreview(res.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't read that data.");
    } finally {
      setBusy(null);
    }
  }

  async function runImport() {
    if (!preview) return;
    setBusy("importing");
    setError(null);
    try {
      const out = await commitImport(preview, { productId: productId || null, createProducts: allowCreateProducts && createProducts }, (done, total) => setProgress({ done, total }));
      setOutcome(out);
      setPreview(null);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed.");
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }

  const cols = columnsFor(preview?.records[0]);
  return (
    <div className="space-y-3 rounded-xl border p-4" data-testid="import-uploader">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {file || text || preview || outcome ? (
          <Button variant="ghost" size="sm" onClick={reset}>
            <X className="size-3.5" /> Clear
          </Button>
        ) : null}
      </div>
      {hint ? <div className="text-xs text-muted-foreground">{hint}</div> : null}

      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const f = e.dataTransfer.files?.[0] ?? null;
          if (f) {
            setFile(f);
            setText("");
            void runPreview(f, "", kind);
          }
        }}
        className={cn("flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-4 py-6 text-center text-sm transition-colors", dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/40")}
      >
        <FileUp className="size-5 text-muted-foreground" />
        <span className="font-medium">{file ? file.name : "Drag a file here, or click to choose"}</span>
        <span className="text-xs text-muted-foreground">CSV, TSV, XLSX or JSON — read on your device, never uploaded as a file</span>
        <input
          ref={inputRef}
          type="file"
          accept=".csv,.tsv,.txt,.xlsx,.xlsm,.json,text/csv,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="sr-only"
          data-testid="import-file"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            setFile(f);
            if (f) {
              setText("");
              void runPreview(f, "", kind);
            }
          }}
        />
      </label>

      <details className="text-sm">
        <summary className="cursor-pointer text-xs font-medium text-primary select-none">…or paste data (copied table / CSV text)</summary>
        <Textarea className="mt-2 min-h-28 font-mono text-xs" placeholder="Paste rows copied from a spreadsheet or report, including the header row" value={text} onChange={(e) => setText(e.target.value)} data-testid="import-paste" />
        <Button className="mt-2" size="sm" variant="outline" disabled={!text.trim() || busy !== null} onClick={() => { setFile(null); void runPreview(null, text, kind); }}>
          Preview pasted data
        </Button>
      </details>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-xs">
          <span className="font-medium">Data type</span>
          <select className="h-10 w-full rounded-md border border-input bg-surface-2/70 px-2 text-base sm:h-9 sm:text-sm focus-visible:border-core/60 focus-visible:ring-2 focus-visible:ring-core/30 focus-visible:outline-none" value={kind} onChange={(e) => { const k = e.target.value as ImportKind | ""; setKind(k); if (file || text.trim()) void runPreview(file, text, k); }} data-testid="import-kind">
            <option value="">Detect automatically</option>
            {offered.map((k) => (
              <option key={k} value={k}>
                {IMPORT_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium">Link to product (optional)</span>
          <select className="h-10 w-full rounded-md border border-input bg-surface-2/70 px-2 text-base sm:h-9 sm:text-sm focus-visible:border-core/60 focus-visible:ring-2 focus-visible:ring-core/30 focus-visible:outline-none" value={productId} onChange={(e) => setProductId(e.target.value)} data-testid="import-product">
            <option value="">Match automatically (SKU / item number / search words)</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title.length > 70 ? `${p.title.slice(0, 67)}…` : p.title}
                {p.isDemo ? " (demo)" : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      {allowCreateProducts ? (
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={createProducts} onChange={(e) => setCreateProducts(e.target.checked)} />
          Create a product for supplier items that don&apos;t match one yet (real data, no demo values)
        </label>
      ) : null}

      {busy === "parsing" ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Reading and checking the data on your device…
        </p>
      ) : null}
      {error ? (
        <p className="rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-xs text-bad" role="alert" data-testid="import-error">
          {error}
        </p>
      ) : null}

      {preview ? (
        <div className="space-y-3" data-testid="import-preview">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold">Detected:</span>
            <Badge variant="info">{IMPORT_KIND_LABELS[preview.kind]}</Badge>
            {preview.summary.periodStart || preview.summary.periodEnd ? <span className="text-xs text-muted-foreground">Period {day(preview.summary.periodStart)} → {day(preview.summary.periodEnd)}</span> : null}
            {preview.summary.stale ? <Badge variant="warn">STALE DATA</Badge> : null}
            <Badge variant="muted">Historical — not live</Badge>
          </div>
          {preview.kind === "google_trends" ? <p className="text-xs text-muted-foreground">{TRENDS_CAVEAT}</p> : null}
          <ImportStats imported={preview.records.length} importedLabel="Rows to import" skipped={preview.summary.rowsSkipped} duplicates={preview.summary.duplicates} warnings={preview.summary.issues.filter((i) => i.severity === "warning").length + preview.summary.warnings.length} confidence={preview.summary.confidence} />
          <PrivacyNote removed={preview.summary.piiColumnsRemoved} />
          {preview.summary.warnings.length ? (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-warn">
              {preview.summary.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : null}
          {cols.length ? (
            <div tabIndex={0} className="overflow-x-auto rounded-md border border-border/70 focus-visible:ring-2 focus-visible:ring-core/40 focus-visible:outline-none">
              <table className="w-full text-xs">
                <thead className="bg-surface-2/70">
                  <tr>
                    {cols.map(([h]) => (
                      <th key={h} className="px-2 py-1.5 text-left font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.records.slice(0, 8).map((r, i) => (
                    <tr key={i} className="border-t">
                      {cols.map(([h, f]) => (
                        <td key={h} className="max-w-64 truncate px-2 py-1.5">
                          {f(r)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.records.length > 8 ? <p className="border-t px-2 py-1 text-[11px] text-muted-foreground">…and {preview.records.length - 8} more</p> : null}
            </div>
          ) : null}
          <IssueList issues={preview.summary.issues} />
          {preview.summary.ignoredColumns.length ? <p className="text-[11px] text-muted-foreground">Ignored (not stored): {preview.summary.ignoredColumns.slice(0, 12).join(", ")}{preview.summary.ignoredColumns.length > 12 ? "…" : ""}</p> : null}
          <Button onClick={runImport} disabled={!preview.records.length || busy !== null} data-testid="import-confirm">
            {busy === "importing" ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
            {busy === "importing" ? (progress ? `Importing ${progress.done}/${progress.total}…` : "Importing…") : `Import ${preview.records.length} row${preview.records.length === 1 ? "" : "s"}`}
          </Button>
        </div>
      ) : null}

      {outcome ? <ImportOutcomeView outcome={outcome} /> : null}
    </div>
  );
}
