import { competitionIntelligence } from "./competition";
import { allWindows, historyDepthDays } from "./history";
import { identifyMatch, rowSubject, type IdentitySubject } from "./identity";
import { cleanObservations, soldCoverage } from "./observations";
import { priceIntelligence, type PriceIntel } from "./price";
import { DEMAND_ORDER, type CompetitionLevel, type DemandLevel, type MarketRow, type MarketSnapshot } from "./types";
import { salesVelocity } from "./velocity";

/**
 * SellerProducts — a seller's items on their PUBLIC eBay pages, grouped into products.
 *
 * eBay's seller search (`_ssn`) lists one seller's active and sold results. This groups those
 * rows into product identities (the same matching engine the market uses), then re-uses the one
 * market engine per group to describe demand, sold price and competition. It answers "what does
 * this seller actually sell, and what moves?" without the official API.
 *
 * Honesty rules kept from the market engine: only EXACT/STRONG matches count; a listing's "N
 * sold" lifetime counter is never a dated sale; coverage on thin captures is a MINIMUM; the
 * seller's revenue, profit and conversion are never estimated. Products are ranked by evidence
 * and demand — never by price.
 */

/** A market row plus the identifiers (if any) we captured for it. */
export interface SellerEvidenceRow extends MarketRow {
  identifiers?: { brand?: string | null; model?: string | null; mpn?: string | null; gtin?: string | null } | null;
}

export type SellerProductEvidence = "OBSERVED_SOLD" | "OBSERVED_ACTIVE";

export interface SellerProduct {
  id: string;
  title: string;
  itemId: string | null;
  evidence: SellerProductEvidence;
  /** Recent-weighted demand ("is it selling now"), or 30D demand when 7D/3M aren't measured. */
  demandLevel: DemandLevel | null;
  demandAtLeast: boolean;
  /** Dated same-product sales seen in the last 30 days. */
  soldIn30: number;
  /** All deduplicated dated same-product sales observed on the captured pages. */
  soldObserved: number;
  activeListings: number;
  /** Share of the seller's observed sales that are this product (0–100). */
  soldSharePct: number | null;
  /** Share of the seller's observed sales in the last 30 days that are this product (0–100). */
  recentSharePct: number | null;
  /** Buyer-paid median when enough rows showed postage, otherwise the item-price median. */
  typicalSoldPrice: number | null;
  /** Asking median — only when there are no sold prices yet. */
  typicalAskingPrice: number | null;
  priceBasis: PriceIntel["basis"];
  priceTrend: PriceIntel["trend"];
  competitionLevel: CompetitionLevel | null;
  competitionSummary: string;
  lastSoldAt: string | null;
  limitations: string[];
}

export interface BuildSellerProductsInput {
  seller: string;
  snapshots: MarketSnapshot[];
  rows: SellerEvidenceRow[];
  now: Date;
  /** Your "strong sales" setting (sales per 30 days that count as strong). */
  strongSales30?: number;
  currency?: string;
  /** How many top products to return in `strongest` (default 5). */
  limit?: number;
}

export interface SellerProductsResult {
  seller: string;
  products: SellerProduct[];
  strongest: SellerProduct[];
  capturedPages: number;
  captureDays: number;
  soldRows: number;
  activeRows: number;
  /** Deduplicated dated sales observed across every product on these pages. */
  totalSoldEvents: number;
  limitations: string[];
}

const titleKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const tokens = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
const share = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 100) : null);

const EVIDENCE_RANK: Record<SellerProductEvidence, number> = { OBSERVED_SOLD: 2, OBSERVED_ACTIVE: 1 };
const demandRank = (l: DemandLevel | null) => (l ? DEMAND_ORDER.indexOf(l) : -1);

function subjectFor(r: SellerEvidenceRow): IdentitySubject {
  return rowSubject({
    title: r.title,
    condition: r.condition,
    brand: r.identifiers?.brand ?? null,
    gtin: r.identifiers?.gtin ?? null,
    mpn: r.identifiers?.mpn ?? null,
    model: r.identifiers?.model ?? null,
  });
}

interface Cluster {
  rows: SellerEvidenceRow[];
  rep: IdentitySubject;
}

/** Group a seller's rows into products. An itemId never splits; otherwise EXACT/STRONG only. */
function cluster(rows: SellerEvidenceRow[]): Cluster[] {
  const clusters: Cluster[] = [];
  for (const r of rows) {
    const subj = subjectFor(r);
    let target = r.itemId ? clusters.find((c) => c.rows.some((x) => x.itemId === r.itemId)) : undefined;
    if (!target) {
      target = clusters.find((c) => {
        const m = identifyMatch(c.rep, subj);
        return (m.matchClass === "EXACT" || m.matchClass === "STRONG") && !m.variationConflict && !m.isAccessory;
      });
    }
    if (!target) {
      target = { rows: [], rep: subj };
      clusters.push(target);
    }
    target.rows.push(r);
    if (tokens(subj.title) > tokens(target.rep.title)) target.rep = subj;
  }
  return clusters;
}

function metricsFor(cluster: Cluster, snapshots: MarketSnapshot[], now: Date, opts: { strongSales30?: number; currency?: string }): SellerProduct {
  const byId = new Map(snapshots.map((s) => [s.id, s]));
  const snaps = [...new Set(cluster.rows.map((r) => r.snapshotId))].map((id) => byId.get(id)).filter((s): s is MarketSnapshot => !!s);
  // The rows were grouped into one product identity, so within the group they ARE the same product.
  const tagged: MarketRow[] = cluster.rows.map((r) => ({ ...r, matchClass: "STRONG", matchScore: 100 }));
  const clean = cleanObservations(snaps, tagged, { now, currency: opts.currency });
  const coverage = soldCoverage(snaps, tagged);
  const windows = allWindows(clean.soldEvents, coverage, now);
  const vel = salesVelocity(windows, { strongSales30: opts.strongSales30, historyDays: historyDepthDays(coverage, now) });
  const price = priceIntelligence(clean.soldEvents, clean.active, now, 30);
  const comp = competitionIntelligence(clean.active, clean.soldEvents, now, 30, { salesPer30: vel.sellingNowPer30 });
  const d30 = windows["30d"];
  const view30 = vel.windows["30d"];
  const demandLevel = vel.sellingNowLevel ?? view30.level;
  const demandAtLeast = vel.sellingNowLevel !== null ? vel.sellingNowAtLeast : view30.atLeast;
  const soldObserved = clean.soldEvents.length;
  const evidence: SellerProductEvidence = soldObserved > 0 ? "OBSERVED_SOLD" : "OBSERVED_ACTIVE";
  const itemId = cluster.rows.find((r) => r.itemId)?.itemId ?? null;
  return {
    id: itemId ?? titleKey(cluster.rep.title),
    title: cluster.rep.title,
    itemId,
    evidence,
    demandLevel,
    demandAtLeast,
    soldIn30: d30.soldCount,
    soldObserved,
    activeListings: comp.listings ?? clean.active.length,
    soldSharePct: null,
    recentSharePct: null,
    typicalSoldPrice: price.basis === "sold" ? (price.medianTotal ?? price.median) : null,
    typicalAskingPrice: price.basis === "asking" ? price.median : null,
    priceBasis: price.basis,
    priceTrend: price.trend,
    competitionLevel: comp.level,
    competitionSummary: comp.summary,
    lastSoldAt: clean.soldEvents[0]?.endedAt ?? null,
    limitations: evidence === "OBSERVED_ACTIVE" ? ["No dated sales captured for this item yet — only active listings."] : [],
  };
}

/** Evidence first, then demand — never price. Ties fall to sales volume and finally the title. */
function compare(a: SellerProduct, b: SellerProduct): number {
  return (
    EVIDENCE_RANK[b.evidence] - EVIDENCE_RANK[a.evidence] ||
    demandRank(b.demandLevel) - demandRank(a.demandLevel) ||
    b.soldIn30 - a.soldIn30 ||
    b.soldObserved - a.soldObserved ||
    b.activeListings - a.activeListings ||
    a.title.localeCompare(b.title)
  );
}

export function buildSellerProducts(input: BuildSellerProductsInput): SellerProductsResult {
  const sellerKey = input.seller.trim().toLowerCase();
  // Keep the seller's own rows; a row with no visible seller name still belongs to the page we captured.
  const scoped = input.rows.filter((r) => !r.seller || r.seller.trim().toLowerCase() === sellerKey);
  const clusters = cluster(scoped);

  const products = clusters.map((c) => metricsFor(c, input.snapshots, input.now, { strongSales30: input.strongSales30, currency: input.currency }));

  const totalSold = products.reduce((s, p) => s + p.soldObserved, 0);
  const totalRecent = products.reduce((s, p) => s + p.soldIn30, 0);
  for (const p of products) {
    p.soldSharePct = share(p.soldObserved, totalSold);
    p.recentSharePct = share(p.soldIn30, totalRecent);
  }
  products.sort(compare);

  const captureDays = new Set(input.snapshots.map((s) => s.capturedAt.slice(0, 10))).size;
  const soldRows = scoped.filter((r) => r.status === "sold").length;
  const activeRows = scoped.filter((r) => r.status === "active").length;

  const limitations = [
    "These are the seller's items on the public pages you captured — a sample of the catalogue, not the seller's whole inventory.",
    "eBay shows about 90 days of sold results, and a listing's “N sold” is a lifetime counter, not a dated sale.",
    "Arbitra never estimates the seller's revenue, profit or conversion.",
  ];
  if (soldRows === 0) limitations.push("No sold results captured yet — demand and sold prices need the seller's sold search page.");

  const limit = input.limit ?? 5;
  return {
    seller: input.seller.trim(),
    products,
    strongest: products.slice(0, limit),
    capturedPages: input.snapshots.length,
    captureDays,
    soldRows,
    activeRows,
    totalSoldEvents: totalSold,
    limitations,
  };
}
