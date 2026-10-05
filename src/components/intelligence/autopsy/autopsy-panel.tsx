"use client";

import { useMemo, useState } from "react";
import type { AnalysisResult } from "@/lib/domain/analysis";
import type { Currency } from "@/lib/domain/types";
import { AUTOPSY_STATUS_LABELS, productAutopsy, type AutopsySeasonalContext, type AutopsyTrend, type ListingPerformance } from "@/lib/intelligence/autopsy";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfidenceBadge, Note } from "@/components/intelligence/shared";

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

/** Product Autopsy, computed in the browser from the stored analysis plus optional figures the user supplies. */
export function AutopsyPanel({ analysis, seasonal, trend, currency }: { analysis: AnalysisResult; seasonal: AutopsySeasonalContext | null; trend: AutopsyTrend | null; currency: Currency }) {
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
  const result = useMemo(() => productAutopsy({ analysis, performance, trend, seasonal, settings: { currency } }), [analysis, performance, trend, seasonal, currency]);

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Your listing performance (optional)</h3>
        <p className="text-xs text-muted-foreground">Add figures from your own eBay listing to sharpen the diagnosis. They&apos;re labelled “User supplied” and stay in your browser.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {FIELDS.map((f) => (
            <div key={f.key} className="space-y-1">
              <Label htmlFor={`ap-${f.key}`} className="text-xs">{f.label}</Label>
              <Input id={`ap-${f.key}`} type="number" min={0} step={f.step ?? "1"} value={perf[f.key] ?? ""} onChange={(e) => setPerf((p) => ({ ...p, [f.key]: e.target.value }))} />
            </div>
          ))}
          <div className="space-y-1 sm:col-span-2 lg:col-span-4">
            <Label htmlFor="ap-title" className="text-xs">Your listing title</Label>
            <Input id="ap-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold tracking-wide uppercase">{result.headline}</h3>
        <p className="text-sm">{result.summary}</p>
        {result.salesDataNote ? <Note>{result.salesDataNote}</Note> : null}
        {result.topCauses.length ? (
          <div className="flex flex-wrap gap-2">
            {result.topCauses.map((c) => (
              <Badge key={c.category} variant={STATUS_VARIANT[c.status]}>{c.label}: {AUTOPSY_STATUS_LABELS[c.status]}</Badge>
            ))}
          </div>
        ) : null}
        {result.conversionRatePct !== null ? <p className="text-xs text-muted-foreground">Conversion (sales ÷ views): {result.conversionRatePct.toFixed(1)}% — user supplied</p> : null}
      </section>

      <div className="grid gap-3 md:grid-cols-2">
        {result.diagnoses.map((d) => (
          <div key={d.category} className="space-y-2 rounded-lg border p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{d.label}</span>
              <Badge variant={STATUS_VARIANT[d.status]} className="text-[10px]">{AUTOPSY_STATUS_LABELS[d.status]}</Badge>
              <ConfidenceBadge confidence={d.confidence} prefix={null} />
            </div>
            <p className="text-muted-foreground">{d.summary}</p>
            {d.evidence.length ? (
              <details>
                <summary className="cursor-pointer text-[11px] text-primary select-none">Evidence</summary>
                <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                  {d.evidence.map((e) => (
                    <li key={e}>• {e}</li>
                  ))}
                </ul>
              </details>
            ) : null}
            {d.whatToCheck.length ? (
              <details>
                <summary className="cursor-pointer text-[11px] text-primary select-none">What to check</summary>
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
  );
}
