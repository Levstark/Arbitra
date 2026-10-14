import { atLeast, CONFIDENCE_ORDER, computeConfidence, daysBetween, insufficient, type Confidence, type ConfidenceLevel } from "./core";
import { formatDay } from "@/lib/domain/format";
import type { PulseItem } from "./market-pulse";
import type { ProductObservation, Signal } from "./observations";
import { seasonalWindows, type SeasonalWindow } from "./seasonal";

/**
 * Structured retrieval for a FUTURE Arbitra AI Analyst (section 18).
 *
 * These functions answer analyst-style questions with structured data and evidence drawn
 * from Arbitra's own stored analyses, observations, signals and the seasonal calendar.
 * They never generate prose answers or call an LLM — a future model can turn this data
 * into an explanation, citing the evidence entries.
 */

export interface AnalystEvidence {
  kind: "observation" | "analysis" | "signal" | "calendar" | "seller_observation" | "import";
  ref: string;
  observedAt: string | null;
  note: string;
}

export interface AnalystResult<T> {
  tool: string;
  generatedAt: string;
  data: T;
  evidence: AnalystEvidence[];
  confidence: Confidence;
  /** Caveats the explanation must keep (e.g. "historical sales data unavailable"). */
  notes: string[];
}

// ---------------------------------------------------------------------------
// "Why did this score change?"
// ---------------------------------------------------------------------------

const SCORE_FIELDS: Array<{ key: keyof ProductObservation; label: string; kind: "score" | "money" | "pct" | "count" }> = [
  { key: "opportunityScore", label: "Opportunity", kind: "score" },
  { key: "demandScore", label: "Demand", kind: "score" },
  { key: "competitionScore", label: "Competition", kind: "score" },
  { key: "profitabilityScore", label: "Profitability", kind: "score" },
  { key: "riskScore", label: "Risk", kind: "score" },
  { key: "momentumScore", label: "Momentum", kind: "score" },
  { key: "dataConfidence", label: "Data confidence", kind: "score" },
  { key: "supplierPrice", label: "Supplier price", kind: "money" },
  { key: "marketMedianPrice", label: "Market median price", kind: "money" },
  { key: "marketLowestPrice", label: "Market lowest price", kind: "money" },
  { key: "marginPct", label: "Estimated margin", kind: "pct" },
  { key: "netProfit", label: "Estimated net profit", kind: "money" },
  { key: "uniqueSellers", label: "Competing sellers", kind: "count" },
  { key: "competitorCount", label: "Matched competitor listings", kind: "count" },
  { key: "matchConfidence", label: "Match confidence", kind: "score" },
  { key: "sellThroughPct", label: "Sell-through (eBay Product Research)", kind: "pct" },
  { key: "researchSellerCount", label: "Sellers (eBay Product Research)", kind: "count" },
  { key: "searchInterest", label: "Search interest (Google Trends — not sales)", kind: "score" },
];

export interface ScoreChange {
  field: string;
  label: string;
  before: number | null;
  after: number | null;
  change: number | null;
  kind: "score" | "money" | "pct" | "count";
}

export function explainScoreChange(observations: ProductObservation[], signals: Signal[], now: Date): AnalystResult<{ from: string | null; to: string | null; changes: ScoreChange[]; classificationChange: { before: string | null; after: string | null } | null; listingsAdded: string[]; listingsRemoved: string[]; signals: Signal[] }> {
  const sorted = [...observations].sort((a, b) => a.observedAt.localeCompare(b.observedAt));
  const curr = sorted.at(-1) ?? null;
  const prev = sorted.filter((o) => curr && o.isDemo === curr.isDemo).at(-2) ?? null;
  const base = { tool: "explainScoreChange", generatedAt: now.toISOString() };
  if (!curr || !prev) {
    return {
      ...base,
      data: { from: prev?.observedAt ?? null, to: curr?.observedAt ?? null, changes: [], classificationChange: null, listingsAdded: [], listingsRemoved: [], signals: [] },
      evidence: curr ? [{ kind: "observation", ref: curr.id ?? curr.observedAt, observedAt: curr.observedAt, note: "Only one observation recorded" }] : [],
      confidence: insufficient("At least two observations are needed to explain a change — history starts from Arbitra's first recorded observation"),
      notes: ["No earlier observation to compare with."],
    };
  }
  const changes: ScoreChange[] = [];
  for (const f of SCORE_FIELDS) {
    const b = prev[f.key] as number | null;
    const a = curr[f.key] as number | null;
    if (b === a) continue;
    changes.push({ field: String(f.key), label: f.label, before: b, after: a, change: a !== null && b !== null ? Math.round((a - b) * 100) / 100 : null, kind: f.kind });
  }
  const prevIds = new Set(prev.competitorListingIds);
  const currIds = new Set(curr.competitorListingIds);
  const between = signals.filter((s) => s.productId === curr.productId && s.toObservedAt > prev.observedAt && s.toObservedAt <= curr.observedAt);
  const notes: string[] = [];
  if (curr.salesEvidence === "none") notes.push("Historical sales data unavailable — demand is not part of this comparison.");
  if (curr.isDemo) notes.push("Demo data — not real marketplace data.");
  return {
    ...base,
    data: {
      from: prev.observedAt,
      to: curr.observedAt,
      changes,
      classificationChange: prev.classification !== curr.classification ? { before: prev.classification, after: curr.classification } : null,
      listingsAdded: [...currIds].filter((x) => !prevIds.has(x)),
      listingsRemoved: [...prevIds].filter((x) => !currIds.has(x)),
      signals: between,
    },
    evidence: [
      { kind: "observation", ref: prev.id ?? prev.observedAt, observedAt: prev.observedAt, note: "Earlier observation" },
      { kind: "observation", ref: curr.id ?? curr.observedAt, observedAt: curr.observedAt, note: "Latest observation" },
      ...between.map((s) => ({ kind: "signal" as const, ref: s.key, observedAt: s.detectedAt, note: s.title })),
    ],
    confidence: computeConfidence({ freshnessHours: Math.max(0, daysBetween(curr.observedAt, now) * 24), supportingPoints: 2, pointsForFullSupport: 2, observations: sorted.length, providerReliability: curr.isDemo ? 0.3 : 0.9 }),
    notes,
  };
}

// ---------------------------------------------------------------------------
// "What should I research this month?"
// ---------------------------------------------------------------------------

export function researchThisMonth(items: PulseItem[], now: Date): AnalystResult<{ windows: Array<Pick<SeasonalWindow, "eventId" | "name" | "phase" | "researchStart" | "sellingStart" | "sellingEnd" | "daysRemaining" | "lateEntryRisk"> & { relevantProducts: Array<{ productId: string; title: string; opportunity: number | null }> }>; topOpportunities: Array<{ productId: string; title: string; opportunity: number | null; classification: string | null; confidence: ConfidenceLevel }> }> {
  const windows = [...seasonalWindows(now, "NOW"), ...seasonalWindows(now, "NEXT_30")]
    .filter((w, i, arr) => arr.findIndex((x) => x.eventId === w.eventId && x.peak === w.peak) === i)
    .filter((w) => w.lateEntryRisk !== "TOO_LATE");
  const out = windows.map((w) => ({
    eventId: w.eventId,
    name: w.name,
    phase: w.phase,
    researchStart: w.researchStart,
    sellingStart: w.sellingStart,
    sellingEnd: w.sellingEnd,
    daysRemaining: w.daysRemaining,
    lateEntryRisk: w.lateEntryRisk,
    relevantProducts: items.filter((i) => i.seasonalEventIds.includes(w.eventId)).map((i) => ({ productId: i.productId, title: i.title, opportunity: i.opportunity })),
  }));
  const top = items
    .filter((i) => i.classification !== "AVOID" && i.classification !== "HIGH_RISK" && i.opportunity !== null && atLeast(i.confidenceLevel, "MEDIUM"))
    .sort((a, b) => (b.opportunity ?? 0) - (a.opportunity ?? 0))
    .slice(0, 10)
    .map((i) => ({ productId: i.productId, title: i.title, opportunity: i.opportunity, classification: i.classification, confidence: i.confidenceLevel }));
  const notes = ["Seasonal windows are calendar-based timing guidance, not demand figures."];
  if (items.some((i) => i.historicalSalesUnavailable)) notes.push("Some products have no historical sales data — their opportunity scores are capped.");
  return {
    tool: "researchThisMonth",
    generatedAt: now.toISOString(),
    data: { windows: out, topOpportunities: top },
    evidence: [...out.map((w) => ({ kind: "calendar" as const, ref: w.eventId, observedAt: null, note: `${w.name}: research from ${formatDay(w.researchStart)}, selling ${formatDay(w.sellingStart)} → ${formatDay(w.sellingEnd)}` })), ...top.map((t) => ({ kind: "analysis" as const, ref: t.productId, observedAt: items.find((i) => i.productId === t.productId)?.observedAt ?? null, note: `Opportunity ${t.opportunity}` }))],
    confidence: computeConfidence({ freshnessHours: 0, supportingPoints: out.length + top.length, providerReliability: items.length && items.every((i) => i.isDemo) ? 0.3 : 0.85 }),
    notes,
  };
}

// ---------------------------------------------------------------------------
// "Compare these products." / "Find products under £15 …"
// ---------------------------------------------------------------------------

export function compareProducts(items: PulseItem[], productIds: string[], now: Date): AnalystResult<{ rows: Array<Pick<PulseItem, "productId" | "title" | "opportunity" | "classification" | "supplierPrice" | "marginPct" | "uniqueSellers" | "momentum" | "confidenceLevel" | "historicalSalesUnavailable" | "isDemo" | "observedAt">>; best: string | null }> {
  const rows = productIds.map((id) => items.find((i) => i.productId === id)).filter((x): x is PulseItem => Boolean(x));
  const ranked = rows.filter((r) => r.opportunity !== null && r.classification !== "AVOID" && r.classification !== "HIGH_RISK").sort((a, b) => (b.opportunity ?? 0) - (a.opportunity ?? 0));
  return {
    tool: "compareProducts",
    generatedAt: now.toISOString(),
    data: {
      rows: rows.map((r) => ({ productId: r.productId, title: r.title, opportunity: r.opportunity, classification: r.classification, supplierPrice: r.supplierPrice, marginPct: r.marginPct, uniqueSellers: r.uniqueSellers, momentum: r.momentum, confidenceLevel: r.confidenceLevel, historicalSalesUnavailable: r.historicalSalesUnavailable, isDemo: r.isDemo, observedAt: r.observedAt })),
      best: ranked[0]?.productId ?? null,
    },
    evidence: rows.map((r) => ({ kind: "analysis" as const, ref: r.productId, observedAt: r.observedAt, note: `Opportunity ${r.opportunity ?? "—"}, ${r.classification ?? "unclassified"}` })),
    confidence: rows.length < 2 ? insufficient("Need at least two of your analysed products to compare") : computeConfidence({ freshnessHours: 0, supportingPoints: rows.length, pointsForFullSupport: 2, providerReliability: rows.every((r) => r.isDemo) ? 0.3 : 0.85 }),
    notes: rows.length < productIds.length ? [`${productIds.length - rows.length} product(s) weren't found in your research.`] : [],
  };
}

export interface ProductQuery {
  maxSupplierCost?: number;
  minSupplierCost?: number;
  minMarginPct?: number;
  minOpportunity?: number;
  maxCompetitors?: number;
  classification?: string;
  category?: string;
  minConfidence?: ConfidenceLevel;
}

export function findProducts(items: PulseItem[], q: ProductQuery, now: Date): AnalystResult<{ matches: Array<Pick<PulseItem, "productId" | "title" | "supplierPrice" | "marginPct" | "opportunity" | "classification" | "uniqueSellers" | "confidenceLevel" | "isDemo">>; excludedForMissingData: number }> {
  let missing = 0;
  const matches = items.filter((i) => {
    const need = (v: number | null, ok: (x: number) => boolean) => {
      if (v === null) {
        missing++;
        return false;
      }
      return ok(v);
    };
    if (q.maxSupplierCost !== undefined && !need(i.supplierPrice, (x) => x <= q.maxSupplierCost!)) return false;
    if (q.minSupplierCost !== undefined && !need(i.supplierPrice, (x) => x >= q.minSupplierCost!)) return false;
    if (q.minMarginPct !== undefined && !need(i.marginPct, (x) => x >= q.minMarginPct!)) return false;
    if (q.minOpportunity !== undefined && !need(i.opportunity, (x) => x >= q.minOpportunity!)) return false;
    if (q.maxCompetitors !== undefined && !need(i.uniqueSellers, (x) => x <= q.maxCompetitors!)) return false;
    if (q.classification && i.classification !== q.classification) return false;
    if (q.category && (i.category ?? "").toLowerCase() !== q.category.toLowerCase()) return false;
    if (q.minConfidence && CONFIDENCE_ORDER.indexOf(i.confidenceLevel) < CONFIDENCE_ORDER.indexOf(q.minConfidence)) return false;
    return true;
  });
  matches.sort((a, b) => (b.marginPct ?? -1) - (a.marginPct ?? -1));
  return {
    tool: "findProducts",
    generatedAt: now.toISOString(),
    data: { matches: matches.map((i) => ({ productId: i.productId, title: i.title, supplierPrice: i.supplierPrice, marginPct: i.marginPct, opportunity: i.opportunity, classification: i.classification, uniqueSellers: i.uniqueSellers, confidenceLevel: i.confidenceLevel, isDemo: i.isDemo })), excludedForMissingData: missing },
    evidence: matches.map((i) => ({ kind: "analysis" as const, ref: i.productId, observedAt: i.observedAt, note: `Supplier ${i.supplierPrice ?? "—"}, margin ${i.marginPct ?? "—"}%` })),
    confidence: computeConfidence({ freshnessHours: 0, supportingPoints: items.length, minimumPoints: 1, providerReliability: items.length && items.every((i) => i.isDemo) ? 0.3 : 0.85 }),
    notes: missing ? [`${missing} product(s) were left out because they have no data for a filter you set (missing data is never treated as zero).`] : [],
  };
}

// ---------------------------------------------------------------------------
// "Which products need attention?"
// ---------------------------------------------------------------------------

export function productsNeedingAttention(items: PulseItem[], now: Date, staleDays = 14): AnalystResult<{ items: Array<{ productId: string; title: string; reasons: string[]; urgency: number }> }> {
  const out: Array<{ productId: string; title: string; reasons: string[]; urgency: number }> = [];
  for (const i of items) {
    const reasons: string[] = [];
    let urgency = 0;
    for (const s of i.signals) {
      if (s.severity === "critical" || s.severity === "warning") {
        reasons.push(`${s.title} (${s.detectedAt.slice(0, 10)})`);
        urgency += s.severity === "critical" ? 3 : 2;
      }
    }
    if (i.watched && (i.classification === "AVOID" || i.classification === "HIGH_RISK")) {
      reasons.push(`On your watchlist but now classified ${i.classification}`);
      urgency += 3;
    }
    const age = daysBetween(i.observedAt, now);
    if (age > staleDays) {
      reasons.push(`Data is ${Math.round(age)} days old — refresh it`);
      urgency += 1;
    }
    if (reasons.length) out.push({ productId: i.productId, title: i.title, reasons, urgency });
  }
  out.sort((a, b) => b.urgency - a.urgency);
  return {
    tool: "productsNeedingAttention",
    generatedAt: now.toISOString(),
    data: { items: out },
    evidence: items.flatMap((i) => i.signals.filter((s) => s.severity === "critical" || s.severity === "warning").map((s) => ({ kind: "signal" as const, ref: s.key, observedAt: s.detectedAt, note: s.title }))),
    confidence: computeConfidence({ freshnessHours: 0, supportingPoints: items.length, providerReliability: items.length && items.every((i) => i.isDemo) ? 0.3 : 0.85 }),
    notes: [],
  };
}

// ---------------------------------------------------------------------------
// "Which sellers are becoming stronger?"
// ---------------------------------------------------------------------------

export interface SellerSeries {
  sellerKey: string;
  username: string;
  isDemo: boolean;
  /** The user's seller-research observations, oldest → newest. */
  observations: Array<{ observedAt: string; feedbackScore: number | null; activeListingsSeen: number }>;
  /** How many of the user's products this seller competed on, per product observation time (oldest → newest). */
  competitorAppearances: Array<{ observedAt: string; products: number }>;
}

export function sellersBecomingStronger(series: SellerSeries[], now: Date): AnalystResult<{ sellers: Array<{ sellerKey: string; username: string; feedbackGrowth: number | null; listingsGrowth: number | null; overlapGrowth: number | null; since: string | null; signals: string[] }>; insufficient: number }> {
  const rows: Array<{ sellerKey: string; username: string; feedbackGrowth: number | null; listingsGrowth: number | null; overlapGrowth: number | null; since: string | null; signals: string[] }> = [];
  let insufficientCount = 0;
  for (const s of series) {
    const o = s.observations;
    const first = o[0];
    const last = o.at(-1);
    const fb = first && last && o.length >= 2 && first.feedbackScore !== null && last.feedbackScore !== null ? last.feedbackScore - first.feedbackScore : null;
    const ls = first && last && o.length >= 2 ? last.activeListingsSeen - first.activeListingsSeen : null;
    const a = s.competitorAppearances;
    const ov = a.length >= 2 ? a[a.length - 1].products - a[0].products : null;
    if (fb === null && ls === null && ov === null) {
      insufficientCount++;
      continue;
    }
    const signals: string[] = [];
    if (fb !== null && fb > 0) signals.push(`Feedback +${fb}`);
    if (ls !== null && ls > 0) signals.push(`+${ls} listings seen`);
    if (ov !== null && ov > 0) signals.push(`Now competes on ${ov} more of your products`);
    if (signals.length) rows.push({ sellerKey: s.sellerKey, username: s.username, feedbackGrowth: fb, listingsGrowth: ls, overlapGrowth: ov, since: (o.length >= 2 ? first?.observedAt : a[0]?.observedAt) ?? null, signals });
  }
  rows.sort((x, y) => (y.overlapGrowth ?? 0) - (x.overlapGrowth ?? 0) || (y.listingsGrowth ?? 0) - (x.listingsGrowth ?? 0) || (y.feedbackGrowth ?? 0) - (x.feedbackGrowth ?? 0));
  return {
    tool: "sellersBecomingStronger",
    generatedAt: now.toISOString(),
    data: { sellers: rows, insufficient: insufficientCount },
    evidence: series.flatMap((s) => s.observations.map((x) => ({ kind: "seller_observation" as const, ref: s.sellerKey, observedAt: x.observedAt, note: `${x.activeListingsSeen} listings seen` }))),
    confidence: rows.length ? computeConfidence({ freshnessHours: 0, supportingPoints: rows.length, observations: Math.max(...series.map((s) => s.observations.length)), providerReliability: series.every((s) => s.isDemo) ? 0.3 : 0.8 }) : insufficient("Sellers need at least two observations in your research to show a trend"),
    notes: insufficientCount ? [`${insufficientCount} seller(s) have only one observation so far — trends start from Arbitra's own observations.`] : [],
  };
}
