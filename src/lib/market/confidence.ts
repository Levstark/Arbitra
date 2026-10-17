import { DAY_MS } from "@/lib/intelligence/core";
import { isSameProduct, type ActiveListing, type EvidenceLevel, type MarketRow, type MarketSnapshot, type SoldEvent } from "./types";

/**
 * EvidenceConfidence — how much the market conclusions can be trusted.
 *
 * Counts INDEPENDENT observations (captures on different days — re-captures and copies of the
 * same page never count twice), same-product sales, match strength, history depth, freshness,
 * source quality and consistency. One capture can reach MODERATE at most; STRONG needs repeated,
 * fresh, well-matched evidence. A contradiction drops a level.
 */

export interface MarketConfidence {
  level: EvidenceLevel;
  /** 0–100, never above the level's cap (STRONG 100 · MODERATE 69 · WEAK 49 · RESEARCH REQUIRED 29). */
  score: number;
  independentCaptures: number;
  sameProductSales: number;
  sameProductListings: number;
  exactShare: number | null;
  freshnessDays: number | null;
  historyDays: number;
  reasons: string[];
}

const CAP: Record<EvidenceLevel, number> = { STRONG: 100, MODERATE: 69, WEAK: 49, RESEARCH_REQUIRED: 29 };
const DOWN: Record<EvidenceLevel, EvidenceLevel> = { STRONG: "MODERATE", MODERATE: "WEAK", WEAK: "WEAK", RESEARCH_REQUIRED: "RESEARCH_REQUIRED" };

export function marketConfidence(i: {
  snapshots: MarketSnapshot[];
  rows: MarketRow[];
  soldEvents: SoldEvent[];
  active: ActiveListing[];
  now: Date;
  historyDays: number;
  hasResearch?: boolean;
  contradiction?: string | null;
}): MarketConfidence {
  const sameRows = new Set(i.rows.filter((r) => isSameProduct(r.matchClass)).map((r) => r.snapshotId));
  const days = new Set(i.snapshots.filter((s) => sameRows.has(s.id)).map((s) => s.capturedAt.slice(0, 10)));
  const independentCaptures = days.size;
  const sales = i.soldEvents.filter((e) => isSameProduct(e.matchClass));
  const listings = i.active.filter((a) => isSameProduct(a.matchClass));
  const same = [...sales.map((e) => e.matchClass), ...listings.map((a) => a.matchClass)];
  const exactShare = same.length ? Math.round((same.filter((c) => c === "EXACT").length / same.length) * 100) / 100 : null;
  const latest = i.snapshots.filter((s) => sameRows.has(s.id)).map((s) => Date.parse(s.capturedAt));
  const freshnessDays = latest.length ? Math.round(((i.now.getTime() - Math.max(...latest)) / DAY_MS) * 10) / 10 : null;
  const reasons: string[] = [];

  let level: EvidenceLevel;
  if (independentCaptures >= 2 && sales.length >= 10 && freshnessDays !== null && freshnessDays <= 14 && i.historyDays >= 14) level = "STRONG";
  else if ((sales.length >= 5 && freshnessDays !== null && freshnessDays <= 30) || (independentCaptures >= 2 && sales.length >= 3)) level = "MODERATE";
  else if (sales.length >= 1 || listings.length >= 3 || i.hasResearch) level = "WEAK";
  else level = "RESEARCH_REQUIRED";

  reasons.push(`${sales.length} matched sale${sales.length === 1 ? "" : "s"} and ${listings.length} matched listing${listings.length === 1 ? "" : "s"} from ${independentCaptures} capture day${independentCaptures === 1 ? "" : "s"}`);
  if (exactShare !== null) reasons.push(`${Math.round(exactShare * 100)}% of matches are exact (identifier-confirmed); the rest are strong title/attribute matches`);
  if (i.historyDays) reasons.push(`${Math.round(i.historyDays)} day${Math.round(i.historyDays) === 1 ? "" : "s"} of sold history covered in the last year`);
  if (freshnessDays !== null && freshnessDays > 30) {
    if (level === "STRONG" || level === "MODERATE") level = "WEAK";
    reasons.push(`Latest market capture is ${Math.round(freshnessDays)} days old — recapture to refresh`);
  }
  if (independentCaptures === 1 && level === "STRONG") level = "MODERATE";
  if (i.contradiction) {
    level = DOWN[level];
    reasons.push(`Evidence disagrees: ${i.contradiction}`);
  }
  if (level === "RESEARCH_REQUIRED" && !sales.length && !listings.length) reasons.push("No eBay market captures matched to this product yet");

  const base = { STRONG: 80, MODERATE: 55, WEAK: 35, RESEARCH_REQUIRED: 10 }[level];
  const bonus = Math.min(15, Math.round(Math.log1p(sales.length) * 3 + independentCaptures * 2));
  return { level, score: Math.min(CAP[level], base + bonus), independentCaptures, sameProductSales: sales.length, sameProductListings: listings.length, exactShare, freshnessDays, historyDays: i.historyDays, reasons };
}
