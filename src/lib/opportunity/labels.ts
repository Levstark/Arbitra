import type { Decision } from "@/lib/analyst/decision";

/** Opportunity Radar vocabulary (pure constants — safe for client components). */
export type OpportunityLabel = "STRONG_OPPORTUNITY" | "PROMISING" | "WATCH" | "NEEDS_RESEARCH" | "REJECTED";
export const OPPORTUNITY_LABELS: Record<OpportunityLabel, string> = { STRONG_OPPORTUNITY: "STRONG OPPORTUNITY", PROMISING: "PROMISING", WATCH: "WATCH", NEEDS_RESEARCH: "NEEDS RESEARCH", REJECTED: "REJECTED" };
export const OPPORTUNITY_ORDER: OpportunityLabel[] = ["STRONG_OPPORTUNITY", "PROMISING", "WATCH", "NEEDS_RESEARCH", "REJECTED"];
/** Every discovery label is one of the four product decisions. */
export const LABEL_DECISION: Record<OpportunityLabel, Decision> = { STRONG_OPPORTUNITY: "SELL", PROMISING: "WATCH", WATCH: "WATCH", NEEDS_RESEARCH: "RESEARCH_REQUIRED", REJECTED: "AVOID" };
export const OPPORTUNITY_TONE: Record<OpportunityLabel, "good" | "info" | "warn" | "bad" | "muted"> = { STRONG_OPPORTUNITY: "good", PROMISING: "info", WATCH: "muted", NEEDS_RESEARCH: "warn", REJECTED: "bad" };

export type SourceKind = "product" | "ebay_search" | "ebay_seller" | "supplier" | "research" | "ebay_listing";
export const SOURCE_KIND_LABELS: Record<SourceKind, string> = {
  product: "Your product",
  ebay_search: "eBay search you captured",
  ebay_seller: "A seller's eBay pages",
  supplier: "Supplier page you captured",
  research: "Product Research import",
  ebay_listing: "eBay listing you captured",
};

