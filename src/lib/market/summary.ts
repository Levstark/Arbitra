import type { BriefAction, ProductBrief } from "@/lib/analyst/brief";
import { CERTAINTY_LABELS } from "@/lib/analyst/brief";
import type { ImportedEvidence } from "@/lib/intelligence/evidence";
import type { MarketIntelligence } from "./intelligence";
import type { MarketRank } from "./ranking";
import { COMPETITION_LABELS, DEMAND_LABELS, EVIDENCE_LABELS, GAP_LABELS, PERIOD_LABELS, PERIOD_LONG, SCOPE_LABELS, TREND_ARROWS, type Period } from "./types";
import { demandText, trendText } from "./velocity";

/**
 * The product page's first screen, ADHD-first: the ONE decision, eight tiles, WHY (≤ 4 lines),
 * WHAT TO DO NEXT (≤ 3 actions) and evidence progress — built from the same case (decision,
 * profit) and the same market engine (velocity, rank, competition, price) every other screen
 * uses. Pure: the period only changes which market window the tiles show; the decision never
 * changes with it. Missing evidence is always named ("NEEDS MARKET DATA", "NOT MEASURED YET"…),
 * never shown as "unknown" or as zero.
 */

export type TileTone = "good" | "info" | "warn" | "bad" | "muted";
export type TileKey = "source" | "rank" | "demand" | "trend" | "competition" | "price" | "profit" | "confidence";

export interface SummaryTile {
  key: TileKey;
  label: string;
  value: string;
  /** One short line: where the figure came from, or what fills the gap. */
  detail: string;
  tone: TileTone;
  /** measured = a real figure; minimum = a floor ("AT LEAST"); gap = not available yet. */
  state: "measured" | "minimum" | "gap";
}

export type ProgressKey = "facts" | "supplier" | "market" | "history" | "own";
export interface ProgressStep {
  key: ProgressKey;
  label: string;
  status: "done" | "partial" | "missing";
  detail: string;
}

export interface ProductSummary {
  period: Period;
  periodLabel: string;
  tiles: SummaryTile[];
  why: string[];
  next: BriefAction[];
  progress: ProgressStep[];
  /** Plain sentence under the period selector. */
  periodNote: string;
}

export interface SummaryInput {
  productId: string;
  period: Period;
  currency: string;
  brief: Pick<ProductBrief, "decision" | "strength" | "strengthReasons" | "thinks" | "next" | "missing" | "profit">;
  market: MarketIntelligence;
  rank: Record<Period, MarketRank>;
  evidence: ImportedEvidence | null;
  /** Which identity facts the product record holds. */
  facts: { title: boolean; brand: boolean; model: boolean; identifier: boolean; category: boolean };
  /** Stored supplier price points (price history of the source). */
  supplierPricePoints: number;
}

const money = (n: number, cur: string) => (n < 0 ? "−" : "") + (cur === "GBP" ? "£" : `${cur} `) + Math.abs(n).toFixed(2);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const marketHref = (id: string) => `/companion?product=${id}&market=1`;

export function productSummary(i: SummaryInput): ProductSummary {
  const { brief, market: m, currency: cur, period } = i;
  const pv = m.periods[period];
  const v = pv.velocity;
  const long = PERIOD_LONG[period];
  const tiles: SummaryTile[] = [];

  // 1. source cost
  const supplierLine = brief.profit.lines.find((l) => l.label === "Supplier price");
  const supplierPrice = brief.profit.inputs.supplierPrice;
  if (supplierPrice !== null && supplierLine) {
    const delivery = brief.profit.inputs.supplierShipping;
    tiles.push({
      key: "source",
      label: "Source cost",
      value: money(supplierPrice, cur),
      detail: `${CERTAINTY_LABELS[supplierLine.certainty]} · ${delivery === 0 ? "free delivery" : delivery !== null ? `+ ${money(delivery, cur)} delivery` : "delivery not shown yet"}`,
      tone: supplierLine.certainty === "KNOWN" ? "good" : "info",
      state: "measured",
    });
  } else {
    tiles.push({ key: "source", label: "Source cost", value: "NEEDS EVIDENCE", detail: "Capture the supplier page or enter the price", tone: "muted", state: "gap" });
  }

  // 2. market rank (relative to products Arbitra has observed — never "#1 on eBay")
  const rk = i.rank[period];
  if (rk.status === "RANKED" && rk.topPct !== null) {
    const value = rk.bucket === "MIDDLE_50" ? "MIDDLE 50%" : rk.bucket === "BOTTOM_25" ? "BOTTOM 25%" : `TOP ${rk.topPct}%`;
    tiles.push({ key: "rank", label: "Market rank", value, detail: rk.text, tone: rk.topPct <= 10 ? "good" : rk.topPct <= 25 ? "info" : rk.bucket === "BOTTOM_25" ? "warn" : "muted", state: "measured" });
  } else if (rk.status === "NOT_ENOUGH_COMPARABLES") {
    tiles.push({ key: "rank", label: "Market rank", value: GAP_LABELS.NOT_ENOUGH_COMPARABLES, detail: rk.text, tone: "muted", state: "gap" });
  } else {
    tiles.push({ key: "rank", label: "Market rank", value: GAP_LABELS.NEEDS_MARKET_DATA, detail: `Ranks once this product has measured sales for the ${long}`, tone: "muted", state: "gap" });
  }

  // 3. demand
  const dText = demandText(v);
  if (v.level && v.ratePer30 !== null) {
    const where = v.scope ? SCOPE_LABELS[v.scope] : "";
    tiles.push({
      key: "demand",
      label: "Demand",
      value: dText,
      detail: v.atLeast ? `At least ${plural(v.soldCount, "sale")} in the ${long} · ${where}` : `≈ ${v.ratePer30} sold / 30 days · ${where}`,
      tone: v.scope === "search" ? "info" : v.level === "VERY_HIGH" || v.level === "HIGH" ? "good" : v.level === "MODERATE" ? "info" : "warn",
      state: v.atLeast ? "minimum" : "measured",
    });
  } else {
    tiles.push({ key: "demand", label: "Demand", value: dText, detail: v.summary, tone: "muted", state: "gap" });
  }

  // 4. trend
  tiles.push(
    v.trend
      ? { key: "trend", label: "Trend", value: `${TREND_ARROWS[v.trend]} ${trendText(v)}`, detail: v.trendDetail, tone: v.trend === "RISING" || v.trend === "RISING_FAST" ? "good" : v.trend === "STABLE" ? "info" : "warn", state: "measured" }
      : { key: "trend", label: "Trend", value: trendText(v), detail: v.trendDetail, tone: "muted", state: "gap" },
  );

  // 5. competition
  const c = pv.competition;
  if (c.level) {
    const who = c.sellers !== null ? `${plural(c.sellers, "seller")}${c.listings !== null ? ` · ${plural(c.listings, "listing")}` : ""}` : "";
    tiles.push({ key: "competition", label: "Competition", value: COMPETITION_LABELS[c.level], detail: [who, c.scope ? SCOPE_LABELS[c.scope] : ""].filter(Boolean).join(" · ") || c.summary, tone: c.level === "LOW" ? "good" : c.level === "MODERATE" ? "info" : "warn", state: "measured" });
  } else {
    tiles.push({ key: "competition", label: "Competition", value: GAP_LABELS[c.gap ?? "NEEDS_MARKET_DATA"], detail: c.summary || "Capture this product's eBay search results to count sellers", tone: "muted", state: "gap" });
  }

  // 6. typical sold price for the period
  const pr = pv.price;
  if (pr.basis === "sold" && pr.medianTotal !== null) {
    tiles.push({ key: "price", label: "Typical sold price", value: money(pr.medianTotal, cur), detail: `Median buyer-paid total of ${plural(pr.n, "matched sale")}${pr.stability ? ` · ${pr.stability.toLowerCase()}` : ""}`, tone: "info", state: "measured" });
  } else if (pr.basis === "asking" && pr.medianTotal !== null) {
    tiles.push({ key: "price", label: "Typical price", value: money(pr.medianTotal, cur), detail: `ASKING prices of ${plural(pr.n, "listing")} — not sold prices`, tone: "warn", state: "minimum" });
  } else {
    tiles.push({ key: "price", label: "Typical sold price", value: GAP_LABELS.NEEDS_MARKET_DATA, detail: `No matched sales with a price in the ${long}`, tone: "muted", state: "gap" });
  }

  // 7. estimated profit per sale (from the case — the same figure the decision uses)
  const p = brief.profit;
  if (p.net !== null) {
    tiles.push({
      key: "profit",
      label: "Est. profit / sale",
      value: money(p.net, cur),
      detail: `${CERTAINTY_LABELS[p.certainty]}${p.marginPct !== null ? ` · ${Math.round(p.marginPct)}% margin` : ""}${p.excludesPostage ? " · before your postage" : ""}${p.meetsMinimums === false ? " · below your minimums" : ""}`,
      tone: p.net <= 0 ? "bad" : p.excludesPostage || p.meetsMinimums === false ? "warn" : "good",
      state: p.excludesPostage ? "minimum" : "measured",
    });
  } else {
    tiles.push({ key: "profit", label: "Est. profit / sale", value: CERTAINTY_LABELS.UNKNOWN, detail: p.note, tone: "muted", state: "gap" });
  }

  // 8. confidence: the decision's evidence strength (market evidence quality in the detail)
  const mc = m.confidence;
  tiles.push({
    key: "confidence",
    label: "Confidence",
    value: EVIDENCE_LABELS[brief.strength],
    detail: m.hasMarketData ? `Market evidence ${EVIDENCE_LABELS[mc.level].toLowerCase()} (${mc.score}/100) · ${plural(mc.independentCaptures, "capture day")} · ${plural(mc.sameProductSales, "matched sale")}` : (brief.strengthReasons[0] ?? "No eBay market evidence captured yet"),
    tone: brief.strength === "STRONG" ? "good" : brief.strength === "MODERATE" ? "info" : brief.strength === "WEAK" ? "warn" : "muted",
    state: brief.strength === "RESEARCH_REQUIRED" ? "gap" : "measured",
  });

  // ---------------- WHY (≤ 3 short lines, decision-relevant only) ----------------
  // No category/safety speculation here: product checks live in Advanced details. Only a serious
  // concern that actually drives an AVOID is shown up front.
  const why: string[] = [];
  const push = (t: string | null | undefined) => {
    if (t && why.length < 3 && !why.some((w) => w.slice(0, 40) === t.slice(0, 40))) why.push(t);
  };
  if (!m.hasMarketData && v.scope !== "search") {
    push("We don't yet have enough closely matched eBay sales evidence.");
  } else {
    if (brief.decision === "AVOID") for (const t of brief.thinks.filter((t) => /^Concern:/.test(t)).slice(0, 1)) push(t.replace(/^Concern:\s*/, "").replace(/ — .*$/, ""));
    const lvl = v.level ? DEMAND_LABELS[v.level].toLowerCase() : null;
    if (v.scope === "product" && v.ratePer30 !== null) push(v.atLeast ? `At least ${v.soldCount} matched sales in the ${long} (captures don't cover every day)` : `${lvl ? `${lvl.charAt(0).toUpperCase()}${lvl.slice(1)} recent demand` : "Recent demand"} — about ${v.ratePer30} matched sales per 30 days`);
    else if (v.scope === "search") push("Demand is for a whole search (Product Research) — it may include similar items");
    else push(v.summary);
    if (c.level) push(`${COMPETITION_LABELS[c.level].charAt(0)}${COMPETITION_LABELS[c.level].slice(1).toLowerCase()} competition — ${c.sellers !== null ? `${c.unknownSellerListings ? "at least " : ""}${c.sellers} seller${c.sellers === 1 ? "" : "s"}, ` : ""}${c.listings} current listing${c.listings === 1 ? "" : "s"}`);
    else if (c.gap === "STALE_MARKET_DATA") push("Competition needs a fresh active-listings capture");
    if (m.contradiction) push(`Evidence disagrees: ${m.contradiction}`);
    const p = brief.profit;
    if (p.net !== null) push(`Estimated profit ${money(p.net, cur)} per sale${p.marginPct !== null ? ` (${Math.round(p.marginPct)}% margin)` : ""}${p.excludesPostage ? " before your postage" : ""}${p.meetsMinimums === false ? " — below your minimums" : ""}`);
    else push("Profit needs a sold price for this product");
  }

  // ---------------- WHAT TO DO NEXT (≤ 3) ----------------
  const next: BriefAction[] = [];
  const addNext = (a: BriefAction) => {
    if (next.length < 3 && !next.some((n) => n.label === a.label || (a.href && n.href === a.href))) next.push(a);
  };
  for (const a of brief.next) addNext(a);
  if (!m.hasMarketData) addNext({ label: "Capture eBay sold results", href: marketHref(i.productId), why: "Open the eBay sold search for this product and capture it with the Companion — demand, price and competition are measured from it." });
  else if (m.counts.captureDays < 2) addNext({ label: "Capture the sold results again in a few days", href: marketHref(i.productId), why: "A second capture day makes the evidence independent and starts a trend." });

  // ---------------- evidence progress ----------------
  const f = i.facts;
  const factCount = [f.brand, f.model, f.identifier, f.category].filter(Boolean).length;
  const ev = i.evidence;
  const progress: ProgressStep[] = [
    { key: "facts", label: "Product facts", status: f.title && factCount >= 2 ? "done" : f.title ? "partial" : "missing", detail: f.title ? `${factCount} of 4 identity facts (brand, model, barcode/ASIN, category)` : "Capture the product page" },
    {
      key: "supplier",
      label: "Supplier data",
      status: supplierPrice !== null && supplierLine?.certainty === "KNOWN" && ev?.supplier ? "done" : supplierPrice !== null ? "partial" : "missing",
      detail: supplierPrice === null ? "No supplier price yet" : ev?.supplier ? "Price and stock captured from the supplier page" : supplierLine?.certainty === "USER_ASSUMPTION" ? "Price entered by you" : "Price from the analysis — capture the supplier page for stock",
    },
    {
      key: "market",
      label: "eBay market data",
      status: m.hasMarketData && (mc.level === "STRONG" || mc.level === "MODERATE") ? "done" : m.hasMarketData || ev?.research ? "partial" : "missing",
      detail: m.hasMarketData ? `${plural(m.counts.sameProductRows, "matched row")} from ${plural(m.counts.captures, "capture")} on ${plural(m.counts.captureDays, "day")}` : ev?.research ? "Product Research for a search only — capture sold results for this product" : GAP_LABELS.WAITING_FOR_MARKET_DATA,
    },
    {
      key: "history",
      label: "Price history",
      status: m.historyDays >= 30 || i.supplierPricePoints >= 3 ? "done" : m.counts.captureDays >= 2 || i.supplierPricePoints >= 2 ? "partial" : "missing",
      detail: m.historyDays > 0 ? `${Math.round(m.historyDays)} days of eBay sold history · ${plural(i.supplierPricePoints, "supplier price point")}` : i.supplierPricePoints ? `${plural(i.supplierPricePoints, "supplier price point")} · ${GAP_LABELS.NO_HISTORY_YET.toLowerCase()} on eBay` : GAP_LABELS.NO_HISTORY_YET,
    },
    { key: "own", label: "Own sales", status: ev?.ownSales ? "done" : "missing", detail: ev?.ownSales ? `${ev.ownSales.unitsTotal} sold in your Seller Hub orders` : "Optional — import your Seller Hub orders once you've sold it" },
  ];

  return {
    period,
    periodLabel: PERIOD_LABELS[period],
    tiles,
    why,
    next,
    progress,
    periodNote: `Market figures for the ${long}. The decision weighs every period together, so it doesn't change with this selector.`,
  };
}
