import type { BriefAction } from "@/lib/analyst/brief";
import type { Decision, EvidenceGap } from "@/lib/analyst/decision";
import type { ImportedEvidence } from "@/lib/intelligence/evidence";
import { buildMarketIntelligence, type MarketIntelligence, type MarketIntelligenceInput } from "./intelligence";
import { evidenceFreshness, type EvidenceFreshness, type MarketResearchState } from "./research";

/**
 * MarketResearchOrchestrator — the ONE place that decides what Arbitra knows about a product's
 * market, what is missing, and what the user should do next. Pure: it never fetches, scrapes or
 * calls a provider. Capturing stays user initiated (Browser Companion on public eBay pages);
 * Product Research and own-store data are optional extra sources, never prerequisites.
 *
 * The UI shows its output and never decides which subsystem to use:
 *   state       RESEARCH_REQUIRED · PARTIAL · READY · STALE
 *   evidence    one line per source (have / partial / missing / optional) with its freshness
 *   coverage    NONE · LIMITED · FAIR · GOOD — counts behind it, never a statistical claim
 *   nextAction  GET EBAY MARKET DATA · REFRESH MARKET DATA · CREATE LISTING · (a decision gap)
 */

export type ResearchEvidenceKey = "identity" | "supplier" | "sold" | "active" | "history" | "own_sales" | "product_research";
export interface ResearchEvidenceItem {
  key: ResearchEvidenceKey;
  label: string;
  status: "have" | "partial" | "missing" | "optional";
  detail: string;
  freshness: EvidenceFreshness | null;
}

export type CoverageLevel = "NONE" | "LIMITED" | "FAIR" | "GOOD";
export interface ResearchCoverage {
  level: CoverageLevel;
  lines: string[];
}

export type NextActionKind = "GET_EBAY_MARKET_DATA" | "REFRESH_MARKET_DATA" | "CREATE_LISTING" | "FIX_GAP";
export interface ResearchNextAction {
  kind: NextActionKind;
  label: string;
  href?: string;
  why: string;
}

export interface ResearchPlan {
  state: MarketResearchState["status"];
  query: string;
  freshness: EvidenceFreshness;
  evidence: ResearchEvidenceItem[];
  missing: string[];
  coverage: ResearchCoverage;
  nextAction: ResearchNextAction;
  /** Up to three follow-up actions after the primary one (never two data architectures). */
  followUps: BriefAction[];
  research: MarketResearchState;
}

export interface OrchestratorInput {
  productId: string;
  market: MarketIntelligence;
  evidence: ImportedEvidence | null;
  decision: Decision;
  /** Decision gaps (from the same case every surface uses), most important first. */
  gaps: EvidenceGap[];
  facts: { title: boolean; brand: boolean; model: boolean; identifier: boolean };
  supplierPrice: number | null;
  /** Settings → Product Research: only offered when the user actually has access. */
  productResearchAvailable: boolean;
  now: Date;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const RESEARCH_HREF = /^\/data\?tab=research/;

/** Coverage of what was captured — counts only; "GOOD" is a sample that's broad and current, not certainty. */
export function marketCoverage(r: MarketResearchState): ResearchCoverage {
  const c = r.coverage;
  const stale = r.status === "STALE";
  const level: CoverageLevel =
    c.matchedSold === 0 && c.matchedActive === 0 ? "NONE"
    : !stale && c.matchedSold >= 20 && c.matchedActive >= 10 && c.coveredDays30 >= 15 ? "GOOD"
    : !stale && c.matchedSold >= 5 && c.matchedActive >= 3 ? "FAIR"
    : "LIMITED";
  const lines: string[] = [];
  if (level !== "NONE") {
    lines.push(`${plural(c.matchedSold, "matched sale")}${c.possibleRows ? ` (${c.possibleRows} similar items not counted)` : ""}`);
    lines.push(`${plural(c.matchedActive, "current matched listing")}`);
    if (c.knownSellers !== null) lines.push(`${c.unknownSellerListings ? "at least " : ""}${plural(c.knownSellers, "visible seller")}`);
    lines.push(`${c.coveredDays30}/30 days of sold results covered · ${plural(c.pages, "page")} on ${plural(c.captureDays, "day")}`);
  }
  return { level, lines };
}

export function orchestrateResearch(i: OrchestratorInput): ResearchPlan {
  const r = i.market.research;
  const ev = i.evidence;
  const items: ResearchEvidenceItem[] = [];

  const idFacts = [i.facts.brand, i.facts.model, i.facts.identifier].filter(Boolean).length;
  items.push({ key: "identity", label: "Product identity", status: i.facts.title && idFacts >= 1 ? "have" : i.facts.title ? "partial" : "missing", detail: i.facts.title ? `Title${i.facts.brand ? " · brand" : ""}${i.facts.model ? " · model" : ""}${i.facts.identifier ? " · barcode/ASIN" : ""}` : "Capture the product page", freshness: null });

  const sup = ev?.supplier ?? null;
  items.push({
    key: "supplier",
    label: "Source cost",
    status: i.supplierPrice !== null && sup ? "have" : i.supplierPrice !== null ? "partial" : "missing",
    detail: i.supplierPrice === null ? "No source price yet — capture the supplier page" : sup ? `Captured from ${sup.supplier}${sup.stockStatus !== "unknown" ? ` · ${sup.stockStatus.replace("_", " ")}` : ""}` : "Price known — capture the supplier page for stock and delivery",
    freshness: sup ? evidenceFreshness(sup.observedAt, i.now) : null,
  });

  items.push({
    key: "sold",
    label: "eBay sold market",
    status: r.sold.count >= 5 ? "have" : r.sold.count > 0 ? "partial" : "missing",
    detail: r.sold.count ? `${plural(r.sold.count, "matched sale")} · ${r.sold.last30Days} in the last 30 days` : "No matched sold results captured yet",
    freshness: r.sold.freshness.at ? r.sold.freshness : null,
  });
  items.push({
    key: "active",
    label: "eBay active market",
    status: r.active.count >= 3 ? "have" : r.active.count > 0 ? "partial" : "missing",
    detail: r.active.count ? `${plural(r.active.count, "current matched listing")}${r.coverage.knownSellers !== null ? ` · ${plural(r.coverage.knownSellers, "visible seller")}` : ""}` : r.active.freshness.label === "STALE" ? "Only old active listings — refresh to see current competition" : "No current active listings captured yet",
    freshness: r.active.freshness.at ? r.active.freshness : null,
  });
  items.push({
    key: "history",
    label: "Market history",
    status: r.historyReady["6m"] ? "have" : r.coverage.captureDays >= 2 ? "partial" : "missing",
    detail: r.coverage.captureDays ? `${plural(r.coverage.captureDays, "capture day")} kept as history${r.historyReady["6m"] ? "" : " · 6M and 1Y build up over time"}` : "Builds automatically each time you capture",
    freshness: null,
  });
  items.push({ key: "own_sales", label: "Your own sales", status: ev?.ownSales ? "have" : "optional", detail: ev?.ownSales ? `${ev.ownSales.unitsTotal} sold in your Seller Hub orders` : "Optional — import your Seller Hub orders once you've sold it", freshness: ev?.ownSales ? evidenceFreshness(ev.ownSales.lastSaleAt, i.now) : null });
  items.push({
    key: "product_research",
    label: "eBay Product Research",
    status: ev?.research ? "have" : "optional",
    detail: ev?.research ? `“${ev.research.query}” — a search (may include similar items), kept separate from your captures` : i.productResearchAvailable ? "Optional — import it under Advanced data for longer sold history" : "Not available on your account — not needed",
    freshness: ev?.research ? evidenceFreshness(ev.research.observedAt, i.now) : null,
  });

  const missing = items.filter((x) => x.status === "missing").map((x) => x.label);
  const coverage = marketCoverage(r);

  // ---------------- the ONE next action ----------------
  const marketHref = `/companion?product=${i.productId}&market=1`;
  const blocking = i.gaps.filter((g) => g.blocking);
  const nonMarketGap = i.gaps.find((g) => g.key !== "demand" && g.key !== "competition" && g.key !== "stale_demand");
  let nextAction: ResearchNextAction;
  if (r.status === "STALE") nextAction = { kind: "REFRESH_MARKET_DATA", label: "REFRESH MARKET DATA", href: marketHref, why: "Your eBay captures are more than a week old — capture them again to see today's market. Old captures stay as history." };
  else if (r.status !== "READY") nextAction = { kind: "GET_EBAY_MARKET_DATA", label: "GET EBAY MARKET DATA", href: marketHref, why: r.sold.count === 0 ? "Recent matched eBay sales are needed before Arbitra can judge demand, price and profit." : r.active.count < 3 ? "Capture the active listings so competition can be measured." : "Capture more matched sold results for this product." };
  else if (i.decision === "SELL") nextAction = { kind: "CREATE_LISTING", label: "CREATE LISTING", href: `/studio/listing?product=${i.productId}`, why: "The evidence supports selling it — draft the listing from the captured facts." };
  else if (nonMarketGap && nonMarketGap.actions[0]) nextAction = { kind: "FIX_GAP", label: nonMarketGap.actions[0].label, href: nonMarketGap.actions[0].href, why: `${nonMarketGap.label}: ${nonMarketGap.why}` };
  else nextAction = { kind: "REFRESH_MARKET_DATA", label: "REFRESH MARKET DATA", href: marketHref, why: "Capture again in a few days — each capture adds history and shows the trend." };

  // follow-ups: the decision's other gaps, without Product Research unless the user has it
  const followUps: BriefAction[] = [];
  for (const g of [...blocking, ...i.gaps.filter((g) => !g.blocking)]) {
    const a = g.actions.find((x) => (i.productResearchAvailable || !RESEARCH_HREF.test(x.href)) && x.href !== marketHref && x.href !== nextAction.href);
    if (!a || followUps.some((f) => f.label === a.label) || a.label === nextAction.label) continue;
    if (g.key === "demand" || g.key === "competition" || g.key === "stale_demand") continue; // the primary action already covers market evidence
    if (g.key === "sale_price" && nextAction.kind === "GET_EBAY_MARKET_DATA") continue; // matched sold results give the selling price
    followUps.push({ label: a.label, href: a.href, why: g.why });
    if (followUps.length >= 2) break;
  }

  return { state: r.status, query: r.query, freshness: r.freshness, evidence: items, missing, coverage, nextAction, followUps, research: r };
}

/** Backwards-compatible entry point: build market intelligence (with its research state) for stored captures. */
export function MarketResearchOrchestrator(input: MarketIntelligenceInput) {
  const intelligence = buildMarketIntelligence(input);
  return { intelligence, research: intelligence.research };
}
