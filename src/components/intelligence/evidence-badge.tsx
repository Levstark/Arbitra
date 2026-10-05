import { EVIDENCE_BADGE_HELP, EVIDENCE_BADGE_LABELS, type EvidenceBadge } from "@/lib/intelligence/evidence";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * Provenance badges (Real Data Ingestion). Every major result shows where its data came from —
 * provenance is never hidden. OWN STORE data, market research and demo data look different.
 */

const TONE: Record<EvidenceBadge, "good" | "info" | "ok" | "excellent" | "muted" | "warn" | "default"> = {
  VERIFIED_OWN_SALES: "good",
  SELLER_HUB_REPORT: "good",
  EBAY_PRODUCT_RESEARCH: "info",
  SUPPLIER_OBSERVATION: "ok",
  GOOGLE_TRENDS: "muted",
  USER_SUPPLIED: "default",
  DEMO_DATA: "excellent",
  INFERRED: "warn",
  DIRECTLY_OBSERVED: "info",
  MARKETPLACE_API: "info",
};

const isBadge = (b: string): b is EvidenceBadge => b in EVIDENCE_BADGE_LABELS;

export function EvidenceBadgeView({ badge, className }: { badge: EvidenceBadge; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant={TONE[badge]} data-evidence={badge} className={cn("cursor-help text-[10px] tracking-wide uppercase", className)}>
          {EVIDENCE_BADGE_LABELS[badge]}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{EVIDENCE_BADGE_HELP[badge]}</TooltipContent>
    </Tooltip>
  );
}

export function EvidenceBadges({ badges, className }: { badges: readonly string[] | undefined | null; className?: string }) {
  const list = (badges ?? []).filter(isBadge);
  if (!list.length) return null;
  return (
    <div className={cn("flex flex-wrap gap-1", className)} aria-label="Data sources">
      {list.map((b) => (
        <EvidenceBadgeView key={b} badge={b} />
      ))}
    </div>
  );
}
