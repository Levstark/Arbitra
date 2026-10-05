import { PROVENANCE_CATEGORY_LABELS, type FieldOrigin, type ProvenanceCategory } from "@/lib/companion/fields";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * The five provenance categories Arbitra always keeps apart. Inferred values are never shown
 * as verified; browser captures are never shown as marketplace API data.
 */
export const CATEGORY_HELP: Record<ProvenanceCategory, string> = {
  DIRECTLY_OBSERVED: "Seen on a page you were viewing and captured by you (Browser Companion). What the page showed at that moment — not official marketplace API data.",
  USER_SUPPLIED: "Typed in or edited by you.",
  IMPORTED: "From a file or report you imported (Seller Hub, Product Research, supplier sheets, Google Trends).",
  INFERRED: "Derived by Arbitra from other values (e.g. delivery days from a date, stock status from text, themes from review excerpts). Treat with caution.",
  OWN_STORE_VERIFIED: "From your own Seller Hub sales reports — verified for your store, historical.",
};
const TONE: Record<ProvenanceCategory, "info" | "default" | "ok" | "warn" | "good"> = {
  DIRECTLY_OBSERVED: "info",
  USER_SUPPLIED: "default",
  IMPORTED: "ok",
  INFERRED: "warn",
  OWN_STORE_VERIFIED: "good",
};
const ORIGIN_TO_CATEGORY: Record<FieldOrigin, ProvenanceCategory> = { observed: "DIRECTLY_OBSERVED", user_supplied: "USER_SUPPLIED", inferred: "INFERRED" };

export function CategoryChip({ category, className }: { category: ProvenanceCategory; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant={TONE[category]} data-category={category} className={cn("cursor-help text-[10px] tracking-wide uppercase", className)}>
          {PROVENANCE_CATEGORY_LABELS[category]}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{CATEGORY_HELP[category]}</TooltipContent>
    </Tooltip>
  );
}

export function OriginChip({ origin }: { origin: string | undefined }) {
  if (!origin || !(origin in ORIGIN_TO_CATEGORY)) return <Badge variant="muted" className="text-[10px] uppercase">missing</Badge>;
  return <CategoryChip category={ORIGIN_TO_CATEGORY[origin as FieldOrigin]} />;
}

export function ProvenanceLegend({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground", className)} data-testid="provenance-legend">
      <span>Provenance:</span>
      {(Object.keys(PROVENANCE_CATEGORY_LABELS) as ProvenanceCategory[]).map((c) => (
        <CategoryChip key={c} category={c} />
      ))}
    </div>
  );
}
