"use client";

import { useMemo, useState } from "react";
import type { AnalysisResult } from "@/lib/domain/analysis";
import type { Currency } from "@/lib/domain/types";
import { AUTOPSY_STATUS_LABELS, productAutopsy, type AutopsyResearch, type AutopsySeasonalContext, type AutopsyTrend, type ListingPerformance } from "@/lib/intelligence/autopsy";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfidenceBadge, Note } from "@/components/intelligence/shared";
import { cn } from "@/lib/utils";

const FIELDS: Array<{ key: keyof ListingPerformance; label: string; step?: string }> = [
  { key: "price", label: "Your price (incl. postage)", step: "0.01" },
  { key: "views", label: "Views" },
  { key: "watchers", label: "Watchers" },
  { key: "sales", label: "Sales" },
  { key: "daysListed", label: "Days listed" },
  { key: "returns", label: "Returns" },
  { key: "imageCount", label: "Photos" },
  { key: "itemSpecificsCount", label: "Item specifics filled" },
];

const STATUS_VARIANT = { LIKELY: "bad", POSSIBLE: "warn", NOT_INDICATED: "good", UNKNOWN: "muted" } as const;
const STATUS_RAIL = { LIKELY: "before:bg-bad", POSSIBLE: "before:bg-warn", NOT_INDICATED: "before:bg-good", UNKNOWN: "before:bg-border-strong" } as const;
const STATUS_TEXT = { LIKELY: "text-bad", POSSIBLE: "text-warn", NOT_INDICATED: "text-good", UNKNOWN: "text-muted-foreground" } as const;

/** Product Autopsy, computed in the browser from the stored analysis plus optional figures the user supplies. */
export function AutopsyPanel({ analysis, research = null, seasonal, trend, currency }: { analysis: AnalysisResult; research?: AutopsyResearch | null; seasonal: AutopsySeasonalContext | null; trend: AutopsyTrend | null; currency: Currency }) {
  const [perf, setPerf] = useState<Record<string, string>>({});
  const [title, setTitle] = useState("");
  const performance = useMemo<ListingPerformance | null>(() => {
    const out: ListingPerformance = {};
    for (const f of FIELDS) {
      const v = perf[f.key];
      if (v !== undefined && v.trim() !== "" && Number.isFinite(Number(v))) (out as Record<string, number>)[f.key] = Number(v);
    }
    if (title.trim()) out.title = title.trim();
    return Object.keys(out).length ? out : null;
  }, [perf, title]);
  const result = useMemo(() => productAutopsy({ analysis, research, performance, trend, seasonal, settings: { currency } }), [analysis, research, performance, trend, seasonal, currency]);

  const counts = { LIKELY: 0, POSSIBLE: 0, NOT_INDICATED: 0, UNKNOWN: 0 } as Record<keyof typeof STATUS_VARIANT, number>;
  for (const d of result.diagnoses) counts[d.status] += 1;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
      <section className="order-2 space-y-3 lg:order-1 lg:sticky lg:top-20 lg:self-start" aria-labelledby="ap-inputs">
        <h3 id="ap-inputs" className="label-caps">Your listing performance (optional)</h3>
        <p className="text-xs text-muted-foreground">Add figures from your own eBay listing to sharpen the diagnosis. They&apos;re labelled “User supplied” and stay in your browser.</p>
        <div className="grid grid-cols-2 gap-2.5 rounded-md border border-border/70 bg-surface-1/50 p-3">
          {FIELDS.map((f) => (
            <div key={f.key} className="space-y-1">
              <Label htmlFor={`ap-${f.key}`} className="text-[11px] text-muted-foreground">{f.label}</Label>
              <Input id={`ap-${f.key}`} type="number" min={0} step={f.step ?? "1"} inputMode={f.step ? "decimal" : "numeric"} className="font-mono" value={perf[f.key] ?? ""} onChange={(e) => setPerf((p) => ({ ...p, [f.key]: e.target.value }))} />
            </div>
          ))}
          <div className="col-span-2 space-y-1">
            <Label htmlFor="ap-title" className="text-[11px] text-muted-foreground">Your listing title</Label>
            <Input id="ap-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
        </div>
        {performance ? <p className="font-mono text-[10.5px] text-subtle">{Object.keys(performance).length} user-supplied figure{Object.keys(performance).length === 1 ? "" : "s"} applied</p> : null}
      </section>

      <div className="order-1 min-w-0 space-y-4 lg:order-2">
        <section className="space-y-3" aria-live="polite">
          <h3 className="font-mono text-[13px] font-semibold tracking-[0.08em] uppercase">{result.headline}</h3>
          <p className="text-sm">{result.summary}</p>
          <dl className="grid grid-cols-4 divide-x divide-border/60 overflow-hidden rounded-md border border-border/70 bg-surface-1/50 text-center" data-testid="autopsy-counts">
            {(["LIKELY", "POSSIBLE", "NOT_INDICATED", "UNKNOWN"] as const).map((k) => (
              <div key={k} className="px-1 py-2">
                <dt className="label-caps truncate text-[9.5px]">{AUTOPSY_STATUS_LABELS[k]}</dt>
                <dd className={cn("mt-0.5 font-mono text-lg font-semibold tabular", counts[k] ? STATUS_TEXT[k] : "text-subtle")}>{counts[k]}</dd>
              </div>
            ))}
          </dl>
          {result.salesDataNote ? <Note>{result.salesDataNote}</Note> : null}
          {result.topCauses.length ? (
            <div className="flex flex-wrap gap-2">
              {result.topCauses.map((c) => (
                <Badge key={c.category} variant={STATUS_VARIANT[c.status]}>{c.label}: {AUTOPSY_STATUS_LABELS[c.status]}</Badge>
              ))}
            </div>
          ) : null}
          {result.conversionRatePct !== null ? <p className="font-mono text-[11px] text-muted-foreground">Conversion (sales ÷ views): {result.conversionRatePct.toFixed(1)}% — user supplied</p> : null}
        </section>

        <div className="grid gap-3 md:grid-cols-2">
          {result.diagnoses.map((d) => (
            <div key={d.category} className={cn("relative space-y-2 overflow-hidden rounded-md border border-border/70 bg-surface-1/50 p-3 pl-4 text-sm before:absolute before:inset-y-0 before:left-0 before:w-[2px]", STATUS_RAIL[d.status])} data-status={d.status}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{d.label}</span>
                <Badge variant={STATUS_VARIANT[d.status]} className="text-[10px]">{AUTOPSY_STATUS_LABELS[d.status]}</Badge>
                <ConfidenceBadge confidence={d.confidence} prefix={null} />
              </div>
              <p className="text-muted-foreground">{d.summary}</p>
              {d.evidence.length ? (
                <details>
                  <summary className="cursor-pointer font-mono text-[10.5px] tracking-[0.08em] text-core uppercase select-none">Evidence · {d.evidence.length}</summary>
                  <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                    {d.evidence.map((e) => (
                      <li key={e}>• {e}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
              {d.whatToCheck.length ? (
                <details>
                  <summary className="cursor-pointer font-mono text-[10.5px] tracking-[0.08em] text-core uppercase select-none">What to check</summary>
                  <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                    {d.whatToCheck.map((e) => (
                      <li key={e}>• {e}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </div>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{result.caveat}</p>
      </div>
    </div>
  );
}
