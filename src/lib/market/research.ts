import { DAY_MS } from "@/lib/intelligence/core";
import type { WindowStats } from "./history";
import { marketQuery } from "./search-links";
import { isSameProduct, type ActiveListing, type MarketRow, type MarketSnapshot, type Period, type SoldEvent } from "./types";

export type FreshnessLabel = "LIVE" | "FRESH" | "RECENT" | "STALE" | "NO DATA";
export interface EvidenceFreshness { label: FreshnessLabel; at: string | null }
export interface MarketResearchState {
  status: "RESEARCH_REQUIRED" | "PARTIAL" | "READY" | "STALE";
  query: string;
  nextAction: "GET_EBAY_MARKET_DATA" | "REFRESH_MARKET_DATA" | "CREATE_LISTING";
  freshness: EvidenceFreshness;
  active: { count: number; freshness: EvidenceFreshness };
  sold: { count: number; last30Days: number; freshness: EvidenceFreshness };
  coverage: {
    matchedActive: number; matchedSold: number; knownSellers: number | null; unknownSellerListings: number;
    pages: number; captureDays: number; exactRows: number; strongRows: number; possibleRows: number;
    sources: string[]; coveredDays30: number; description: string;
  };
  observedSellThrough: { label: "ARBITRA OBSERVED SELL-THROUGH"; percent: number | null; explanation: string };
  historyReady: { "6m": boolean; "1y": boolean };
  limitations: string[];
}

export function evidenceFreshness(at: string | null, now: Date, sessionStartedAt?: string): EvidenceFreshness {
  const stamp = at ? Date.parse(at) : NaN;
  if (!Number.isFinite(stamp) || stamp > now.getTime()) return { label: "NO DATA", at: null };
  const age = now.getTime() - stamp;
  const session = sessionStartedAt ? Date.parse(sessionStartedAt) : NaN;
  // LIVE requires an explicit, bounded research session and a capture made during it.
  if (Number.isFinite(session) && session <= stamp && session <= now.getTime() && now.getTime() - session <= 60 * 60_000) return { label: "LIVE", at };
  return { label: age <= DAY_MS ? "FRESH" : age <= 7 * DAY_MS ? "RECENT" : "STALE", at };
}

export interface ResearchStateInput {
  identity?: { title: string; brand?: string | null; model?: string | null };
  snapshots: MarketSnapshot[]; rows: MarketRow[]; active: ActiveListing[]; sold: SoldEvent[];
  windows: Record<Period, WindowStats>; now: Date; decision?: string; sessionStartedAt?: string;
}

/** Coverage of matched public observations, never a claim about the whole eBay market. */
export function deriveResearchState(i: ResearchStateInput): MarketResearchState {
  const rows = i.rows.filter((r) => isSameProduct(r.matchClass));
  const matchedIds = new Set(rows.map((r) => r.snapshotId));
  const snaps = i.snapshots.filter((s) => matchedIds.has(s.id));
  const active = i.active.filter((r) => isSameProduct(r.matchClass));
  const sold = i.sold.filter((r) => isSameProduct(r.matchClass));
  const latest = (status: "active" | "sold") => rows.filter((r) => r.status === status).map((r) => r.observedAt).sort().at(-1) ?? null;
  const activeFreshness = evidenceFreshness(latest("active"), i.now, i.sessionStartedAt);
  const soldFreshness = evidenceFreshness(latest("sold"), i.now, i.sessionStartedAt);
  const dates = [activeFreshness.at, soldFreshness.at].filter((x): x is string => !!x).sort();
  // A new active capture must not make an old sold capture look fresh (or vice versa).
  const freshness = evidenceFreshness(dates[0] ?? null, i.now, i.sessionStartedAt);
  const currentActive = active.filter((r) => i.now.getTime() - Date.parse(r.lastSeenAt) <= 7 * DAY_MS);
  const sellers = new Set(currentActive.map((r) => r.seller?.trim().toLowerCase()).filter(Boolean));
  const unknownSellers = currentActive.filter((r) => !r.seller?.trim()).length;
  const both = currentActive.length >= 3 && i.windows["30d"].soldCount >= 5;
  const stale = activeFreshness.label === "STALE" || soldFreshness.label === "STALE";
  const ready = both && !stale;
  const canRatio = ready && i.windows["30d"].coverageShare >= 0.5;
  const limitations = ["Public pages are a sample, not complete eBay market coverage."];
  if (unknownSellers) limitations.push(`${unknownSellers} active listings have no visible seller identity; they do not count as distinct sellers.`);
  if (!canRatio) limitations.push("Observed sell-through needs at least 5 matched sales, 3 current active listings, fresh evidence on both sides and coverage of at least half of 30 days.");
  if (stale) limitations.push("Refresh stale captures before treating them as current market conditions.");
  const coveredDays30 = Math.round(i.windows["30d"].coveredDays * 10) / 10;
  return {
    status: stale ? "STALE" : ready ? "READY" : rows.length ? "PARTIAL" : "RESEARCH_REQUIRED",
    query: marketQuery(i.identity ?? { title: "" }),
    nextAction: stale ? "REFRESH_MARKET_DATA" : ready && i.decision === "SELL" ? "CREATE_LISTING" : "GET_EBAY_MARKET_DATA",
    freshness,
    active: { count: currentActive.length, freshness: activeFreshness },
    sold: { count: sold.length, last30Days: i.windows["30d"].soldCount, freshness: soldFreshness },
    coverage: {
      matchedActive: currentActive.length, matchedSold: sold.length, knownSellers: sellers.size || null, unknownSellerListings: unknownSellers,
      pages: snaps.length, captureDays: new Set(snaps.map((s) => s.capturedAt.slice(0, 10))).size,
      exactRows: rows.filter((r) => r.matchClass === "EXACT").length, strongRows: rows.filter((r) => r.matchClass === "STRONG").length,
      possibleRows: i.rows.filter((r) => r.matchClass === "POSSIBLE").length,
      sources: [...new Set(snaps.map((s) => `eBay public ${s.kind} page`))], coveredDays30,
      description: `${sold.length} matched sales · ${currentActive.length} current active listings · ${sellers.size || "unknown"} visible sellers · ${snaps.length} captured pages · ${coveredDays30}/30 sold-search days covered`,
    },
    observedSellThrough: {
      label: "ARBITRA OBSERVED SELL-THROUGH",
      percent: canRatio ? Math.round(i.windows["30d"].soldCount / (i.windows["30d"].soldCount + currentActive.length) * 1000) / 10 : null,
      explanation: "Matched sales observed in 30 days ÷ (those sales + current matched active listings). A captured-sample ratio, not eBay's official sell-through rate.",
    },
    historyReady: { "6m": i.windows["6m"].coverageShare >= 0.8, "1y": i.windows["1y"].coverageShare >= 0.8 },
    limitations,
  };
}
