import { DAY_MS } from "@/lib/intelligence/core";
import { quantile } from "./price";
import { COMPETITION_LABELS, isSameProduct, type ActiveListing, type CompetitionLevel, type EvidenceScope, type GapReason, type SoldEvent } from "./types";

/**
 * CompetitionIntelligence — how crowded the market for THIS product is.
 *
 * From same-product active listings seen in the window (sellers, listings, concentration,
 * duplicates, promoted share, price clustering, undercutting) and same-product sales (who is
 * winning them, and how many listings compete for each month's sales). Falls back to the
 * seller count of imported Product Research, labelled search-level.
 */

export interface CompetitionIntel {
  level: CompetitionLevel | null;
  gap: GapReason | null;
  scope: EvidenceScope | null;
  sellers: number | null;
  listings: number | null;
  /** Share (0–1) of observed listings held by the biggest seller. */
  topSellerShare: number | null;
  hhi: number | null;
  promotedShare: number | null;
  /** Sellers running more than one listing for this product. */
  multiListingSellers: number | null;
  priceCluster: { low: number; high: number } | null;
  /** Listings priced more than 10% below the median asking price. */
  undercutters: number | null;
  largeSellerDominance: boolean;
  smallSellerOpportunity: boolean;
  /** Active listings per sale per 30 days (saturation). */
  listingsPerMonthlySale: number | null;
  /** Share of observed sales won by the top seller. */
  soldTopShare: number | null;
  reasons: string[];
  summary: string;
}

const STEP: CompetitionLevel[] = ["LOW", "MODERATE", "HIGH", "VERY_HIGH"];
const shift = (l: CompetitionLevel, d: number): CompetitionLevel => STEP[Math.max(0, Math.min(STEP.length - 1, STEP.indexOf(l) + d))];
const pct = (x: number) => `${Math.round(x * 100)}%`;
const money = (n: number) => `£${n.toFixed(2)}`;

export function baseLevelForSellers(sellers: number): CompetitionLevel {
  if (sellers <= 5) return "LOW";
  if (sellers <= 15) return "MODERATE";
  if (sellers <= 40) return "HIGH";
  return "VERY_HIGH";
}

export function competitionIntelligence(activeAll: ActiveListing[], eventsAll: SoldEvent[], now: Date, days: number, opts: { salesPer30?: number | null; researchSellers?: { count: number; query: string } | null } = {}): CompetitionIntel {
  const to = now.getTime();
  // competition is about who is selling NOW: listings seen in the window (at least the last 30 days)
  const from = to - Math.max(days, 30) * DAY_MS;
  const active = activeAll.filter((a) => isSameProduct(a.matchClass) && Date.parse(a.lastSeenAt) >= from);
  const sold = eventsAll.filter((e) => isSameProduct(e.matchClass) && Date.parse(e.endedAt) >= to - days * DAY_MS);
  const empty: CompetitionIntel = { level: null, gap: "NEEDS_MARKET_DATA", scope: null, sellers: null, listings: null, topSellerShare: null, hhi: null, promotedShare: null, multiListingSellers: null, priceCluster: null, undercutters: null, largeSellerDominance: false, smallSellerOpportunity: false, listingsPerMonthlySale: null, soldTopShare: null, reasons: [], summary: "Capture this product's eBay search results to see who you'd compete with" };

  if (active.length < 3) {
    const r = opts.researchSellers;
    if (r) {
      const level = baseLevelForSellers(r.count);
      return { ...empty, level, gap: null, scope: "search", sellers: r.count, reasons: [`${r.count} sellers for the search “${r.query}” (eBay Product Research — may include similar items)`], summary: `${COMPETITION_LABELS[level]} — ${r.count} sellers for the search (Product Research)` };
    }
    return active.length ? { ...empty, gap: "NOT_MEASURED_YET", listings: active.length, summary: `Only ${active.length} matching listing${active.length === 1 ? "" : "s"} captured — capture the search results page to measure competition` } : empty;
  }

  const bySeller = new Map<string, number>();
  for (const a of active) {
    const k = (a.seller ?? `unknown:${a.key}`).toLowerCase();
    bySeller.set(k, (bySeller.get(k) ?? 0) + 1);
  }
  const counts = [...bySeller.values()].sort((a, b) => b - a);
  const sellers = bySeller.size;
  const topSellerShare = counts[0] / active.length;
  const hhi = Math.round(counts.reduce((s, c) => s + (c / active.length) ** 2, 0) * 1000) / 1000;
  const promotedShare = active.filter((a) => a.promoted).length / active.length;
  const multiListingSellers = counts.filter((c) => c > 1).length;
  const prices = active.map((a) => a.total ?? a.price).filter((p): p is number => p !== null).sort((a, b) => a - b);
  const med = quantile(prices, 0.5);
  const q1 = quantile(prices, 0.25);
  const q3 = quantile(prices, 0.75);
  const undercutters = med !== null ? prices.filter((p) => p < med * 0.9).length : null;
  const largeSellerDominance = topSellerShare >= 0.4 && active.length >= 4;
  const smallSellerOpportunity = !largeSellerDominance && counts.filter((c) => c === 1).length / sellers >= 0.5 && topSellerShare < 0.3;
  const listingsPerMonthlySale = opts.salesPer30 && opts.salesPer30 > 0 ? Math.round((active.length / opts.salesPer30) * 10) / 10 : null;
  const soldBySeller = new Map<string, number>();
  for (const e of sold) if (e.seller) soldBySeller.set(e.seller.toLowerCase(), (soldBySeller.get(e.seller.toLowerCase()) ?? 0) + 1);
  const soldWithSeller = [...soldBySeller.values()].reduce((a, b) => a + b, 0);
  const soldTopShare = soldWithSeller >= 5 ? Math.max(...soldBySeller.values()) / soldWithSeller : null;

  let level = baseLevelForSellers(sellers);
  const reasons: string[] = [`${sellers} visible seller${sellers === 1 ? "" : "s"} across ${active.length} matching listings`];
  reasons.push(`Top seller has ${pct(topSellerShare)} of the observed listings`);
  if (listingsPerMonthlySale !== null) {
    reasons.push(`${listingsPerMonthlySale} listings for every sale per 30 days`);
    if (listingsPerMonthlySale >= 3) level = shift(level, 1);
    else if (listingsPerMonthlySale <= 0.5) level = shift(level, -1);
  }
  if (largeSellerDominance) {
    level = shift(level, 1);
    reasons.push("One large seller dominates the listings");
  } else if (smallSellerOpportunity) reasons.push("Mostly small sellers with one listing each — room for a newcomer");
  if (soldTopShare !== null && soldTopShare >= 0.5) reasons.push(`The top seller won ${pct(soldTopShare)} of the observed sales`);
  if (q1 !== null && q3 !== null && prices.length >= 4) reasons.push(`Prices cluster around ${money(q1)}–${money(q3)}`);
  if (undercutters) reasons.push(`${undercutters} listing${undercutters === 1 ? " undercuts" : "s undercut"} the median by more than 10%`);
  if (promotedShare >= 0.3) reasons.push(`${pct(promotedShare)} of listings are promoted (sponsored)`);
  if (multiListingSellers) reasons.push(`${multiListingSellers} seller${multiListingSellers === 1 ? " runs" : "s run"} more than one listing`);
  return {
    level,
    gap: null,
    scope: "product",
    sellers,
    listings: active.length,
    topSellerShare: Math.round(topSellerShare * 100) / 100,
    hhi,
    promotedShare: Math.round(promotedShare * 100) / 100,
    multiListingSellers,
    priceCluster: q1 !== null && q3 !== null && prices.length >= 4 ? { low: q1, high: q3 } : null,
    undercutters,
    largeSellerDominance,
    smallSellerOpportunity,
    listingsPerMonthlySale,
    soldTopShare: soldTopShare === null ? null : Math.round(soldTopShare * 100) / 100,
    reasons,
    summary: `${COMPETITION_LABELS[level]} — ${sellers} sellers, ${active.length} listings`,
  };
}
