import { CONFIDENCE_ORDER, type ConfidenceLevel } from "./core";

export interface DiscoveryItem {
  id: string; title: string; href: string; category: string | null; currency: string;
  price: number | null; margin: number | null; sellers: number | null;
  soldPerDay: number | null; velocityBasis: string | null; observedAt: string | null;
  confidence: ConfidenceLevel; opportunity: number | null; risk: boolean;
  stock: string | null; seasons: string[]; provenance: string[]; note: string;
  /** The product's decision and evidence strength (same as its product page); null for unlinked observations. */
  decision?: "SELL" | "WATCH" | "AVOID" | "RESEARCH_REQUIRED" | null;
  strength?: "STRONG" | "MODERATE" | "WEAK" | "RESEARCH_REQUIRED" | null;
  /** True when sold-per-day comes from a search (Product Research), not this exact item. */
  velocitySearchLevel?: boolean;
}

const STRENGTH_RANK: Record<string, number> = { STRONG: 3, MODERATE: 2, WEAK: 1, RESEARCH_REQUIRED: 0 };
const DECISION_RANK: Record<string, number> = { SELL: 3, WATCH: 2, RESEARCH_REQUIRED: 1, AVOID: 0 };
export interface DiscoveryFilters {
  query?: string; minPrice?: number; maxPrice?: number; minMargin?: number;
  maxSellers?: number; minVelocity?: number; maxAgeDays?: number;
  confidence?: ConfidenceLevel; category?: string; season?: string; risk?: string; stock?: string;
}

/**
 * Unknown values never satisfy a numerical filter. Ranking puts stronger evidence first — a high
 * opportunity score on weak evidence never outranks a moderate score on strong evidence — then the
 * decision, then the opportunity score, then freshness.
 */
export function filterDiscovery(items: DiscoveryItem[], filters: DiscoveryFilters, now = Date.now()) {
  const minimum = (value: number | null, bound: number | undefined) => bound === undefined || (value !== null && value >= bound);
  const maximum = (value: number | null, bound: number | undefined) => bound === undefined || (value !== null && value <= bound);
  return items.filter((i) => (!filters.query || `${i.title} ${i.note}`.toLowerCase().includes(filters.query.toLowerCase()))
    && minimum(i.price, filters.minPrice) && maximum(i.price, filters.maxPrice) && minimum(i.margin, filters.minMargin)
    && maximum(i.sellers, filters.maxSellers) && minimum(i.soldPerDay, filters.minVelocity)
    && maximum(i.observedAt ? Math.max(0, (now - Date.parse(i.observedAt)) / 86400000) : null, filters.maxAgeDays)
    && (!filters.confidence || CONFIDENCE_ORDER.indexOf(i.confidence) >= CONFIDENCE_ORDER.indexOf(filters.confidence))
    && (!filters.category || i.category === filters.category) && (!filters.season || i.seasons.includes(filters.season))
    && (!filters.risk || (filters.risk === "flagged" ? i.risk : !i.risk))
    && (!filters.stock || (filters.stock === "unknown" ? !i.stock || i.stock === "unknown" : i.stock === filters.stock)))
    .sort(
      (a, b) =>
        (STRENGTH_RANK[b.strength ?? "RESEARCH_REQUIRED"] ?? 0) - (STRENGTH_RANK[a.strength ?? "RESEARCH_REQUIRED"] ?? 0) ||
        (DECISION_RANK[b.decision ?? "RESEARCH_REQUIRED"] ?? 1) - (DECISION_RANK[a.decision ?? "RESEARCH_REQUIRED"] ?? 1) ||
        (b.opportunity ?? -1) - (a.opportunity ?? -1) ||
        (b.observedAt ?? "").localeCompare(a.observedAt ?? ""),
    );
}
