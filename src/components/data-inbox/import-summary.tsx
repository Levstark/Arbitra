import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import type { ImportOutcome } from "@/lib/ingestion/outcome";
import type { ImportSummary } from "@/lib/ingestion/types";
import { ConfidenceBadge } from "@/components/intelligence/shared";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

function Stat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: "good" | "warn" | "bad" | "muted" }) {
  return (
    <div className="rounded-lg border px-3 py-2">
      <p className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">{label}</p>
      <p className={cn("text-lg font-semibold tabular-nums", tone === "good" && "text-good", tone === "warn" && "text-warn", tone === "bad" && "text-bad", tone === "muted" && "text-muted-foreground")}>{value}</p>
    </div>
  );
}

/** ROWS IMPORTED / SKIPPED / DUPLICATES / WARNINGS / DATA CONFIDENCE — the same five numbers everywhere. */
export function ImportStats({ imported, skipped, duplicates, warnings, confidence, importedLabel = "Rows imported" }: { imported: number; skipped: number; duplicates: number; warnings: number; confidence: ImportSummary["confidence"] | { level: string; score: number; reasons: string[] } | null; importedLabel?: string }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" data-testid="import-stats">
      <Stat label={importedLabel} value={imported} tone={imported ? "good" : "muted"} />
      <Stat label="Rows skipped" value={skipped} tone={skipped ? "warn" : "muted"} />
      <Stat label="Duplicates" value={duplicates} tone={duplicates ? "warn" : "muted"} />
      <Stat label="Warnings" value={warnings} tone={warnings ? "warn" : "muted"} />
      <div className="rounded-lg border px-3 py-2">
        <p className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">Data confidence</p>
        <div className="pt-1">{confidence ? <ConfidenceBadge confidence={confidence as ImportSummary["confidence"]} prefix={null} /> : <span className="text-sm text-muted-foreground">—</span>}</div>
      </div>
    </div>
  );
}

export function PrivacyNote({ removed }: { removed: string[] }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-good/30 bg-good/10 px-3 py-2 text-xs text-good" data-testid="privacy-note">
      <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
      <span>
        {removed.length ? (
          <>
            <strong>Buyer personal data removed on your device</strong> before upload — {removed.length} column{removed.length === 1 ? "" : "s"} dropped: {removed.slice(0, 8).join(", ")}
            {removed.length > 8 ? "…" : ""}. These values are never sent or stored.
          </>
        ) : (
          <>No buyer personal data found. Files are read on your device; only the normalised values are uploaded.</>
        )}
      </span>
    </div>
  );
}

export function IssueList({ issues, max = 8 }: { issues: Array<{ row: number | null; severity: string; code: string; message: string }>; max?: number }) {
  if (!issues.length) return null;
  return (
    <details className="rounded-lg border px-3 py-2 text-xs">
      <summary className="cursor-pointer font-medium select-none">
        {issues.length} note{issues.length === 1 ? "" : "s"} about individual rows
      </summary>
      <ul className="mt-2 space-y-1">
        {issues.slice(0, max * 5).map((i, n) => (
          <li key={n} className="flex gap-2">
            <Badge variant={i.severity === "error" ? "bad" : "warn"} className="text-[10px]">
              {i.code.replace(/_/g, " ")}
            </Badge>
            <span className="text-muted-foreground">
              {i.row ? `Row ${i.row}: ` : ""}
              {i.message}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** The server's final report after an import or capture. */
export function ImportOutcomeView({ outcome }: { outcome: ImportOutcome }) {
  return (
    <div className="space-y-3 rounded-lg border border-good/40 bg-good/5 p-3" data-testid="import-outcome">
      <p className="text-sm font-semibold">
        Imported: {outcome.kindLabel} {outcome.stale ? <Badge variant="warn" className="ml-1">STALE DATA</Badge> : null}
      </p>
      <ImportStats imported={outcome.rowsImported} skipped={outcome.rowsSkipped} duplicates={outcome.duplicates} warnings={outcome.warnings} confidence={outcome.confidence} />
      {outcome.createdProducts.length ? (
        <p className="text-xs">
          New product{outcome.createdProducts.length === 1 ? "" : "s"} created from your supplier capture:{" "}
          {outcome.createdProducts.map((p, i) => (
            <span key={p.id}>
              {i ? ", " : ""}
              <Link className="text-primary underline" href={`/products/${p.id}`}>
                {p.title}
              </Link>
            </span>
          ))}
        </p>
      ) : null}
      {outcome.affectedProducts.length ? (
        <div className="text-xs">
          <p className="font-medium">Intelligence updated for:</p>
          <ul className="mt-1 space-y-0.5">
            {outcome.affectedProducts.map((p) => (
              <li key={p.id}>
                <Link className="text-primary underline" href={`/products/${p.id}`}>
                  {p.title}
                </Link>{" "}
                {p.isDemo ? <Badge variant="excellent" className="text-[10px]">DEMO — shown, not combined</Badge> : p.refreshed ? <Badge variant="good" className="text-[10px]">refreshed</Badge> : <Badge variant="muted" className="text-[10px]">next analysis</Badge>}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Not linked to a product yet — link captures to a product (or import data whose SKU / item number or search matches one) to feed its scores.</p>
      )}
      <IssueList issues={outcome.issues} />
    </div>
  );
}
