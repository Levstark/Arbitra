import { SOURCE_LABELS, dataKind, type DataSource } from "@/lib/domain/types";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const TONE: Record<DataSource, string> = {
  ebay_api: "text-info border-info/30",
  ebay_insights: "text-info border-info/30",
  amazon_api: "text-info border-info/30",
  keepa: "text-info border-info/30",
  user: "text-foreground/80 border-border",
  csv_import: "text-foreground/80 border-border",
  observed: "text-good border-good/30",
  estimated: "text-warn border-warn/30",
  cached: "text-muted-foreground border-border",
  demo: "text-excellent border-excellent/40",
  unavailable: "text-muted-foreground border-border",
};

const EXPLAIN: Record<DataSource, string> = {
  ebay_api: "Live data from the official eBay Browse API.",
  ebay_insights: "Official sold data from eBay's Marketplace Insights API.",
  amazon_api: "Official data from the Amazon Creators API.",
  keepa: "Licensed third-party Amazon data from Keepa.",
  user: "A value you entered yourself.",
  csv_import: "From sold data you imported as CSV.",
  observed: "Built from our own repeated observations of this listing over time.",
  estimated: "An estimate, not a reported figure. Treat with caution.",
  cached: "Re-used from an earlier fetch.",
  demo: "Generated demo data — not real marketplace data.",
  unavailable: "No connected source provides this value.",
};

export function SourceBadge({ source, confidence, note, className }: { source: DataSource | string | null | undefined; confidence?: number; note?: string; className?: string }) {
  const s = (source ?? "unavailable") as DataSource;
  const label = SOURCE_LABELS[s] ?? String(source);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            "inline-flex shrink-0 cursor-help items-center gap-1 rounded border px-1.5 py-px text-[10px] font-medium tracking-wide whitespace-nowrap uppercase",
            TONE[s] ?? TONE.unavailable,
            className,
          )}
        >
          {label}
          {s === "estimated" && confidence !== undefined ? ` · ${Math.round(confidence * 100)}%` : ""}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        <p className="font-semibold tracking-wide">{dataKind(s)} DATA</p>
        <p>{EXPLAIN[s] ?? "Data source"}</p>
        {note ? <p className="mt-1 text-muted-foreground">{note}</p> : null}
      </TooltipContent>
    </Tooltip>
  );
}
