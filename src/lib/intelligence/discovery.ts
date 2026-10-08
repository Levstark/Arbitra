import { CONFIDENCE_ORDER, type ConfidenceLevel } from "./core";

export interface DiscoveryItem {
  id: string; title: string; href: string; category: string | null; currency: string;
  price: number | null; margin: number | null; sellers: number | null;
  soldPerDay: number | null; velocityBasis: string | null; observedAt: string | null;
  confidence: ConfidenceLevel; opportunity: number | null; risk: boolean;
  stock: string | null; seasons: string[]; provenance: string[]; note: string;
}
export interface DiscoveryFilters {
  query?: string; minPrice?: number; maxPrice?: number; minMargin?: number;
  maxSellers?: number; minVelocity?: number; maxAgeDays?: number;
  confidence?: ConfidenceLevel; category?: string; season?: string; risk?: string; stock?: string;
}

/** Unknown values never satisfy a numerical filter. Ranking needs direct sales evidence. */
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
    .sort((a, b) => (b.opportunity ?? -1) - (a.opportunity ?? -1) || (b.observedAt ?? "").localeCompare(a.observedAt ?? ""));
}
