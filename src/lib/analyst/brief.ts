import { formatDay, formatMoney } from "@/lib/domain/format";
import { MARKETPLACE_POLICY_RETAILER } from "@/lib/domain/marketplace-policy";
import { calculateFees } from "@/lib/domain/profit";
import type { FeeSettings } from "@/lib/domain/settings";
import type { SourceProduct } from "@/lib/domain/types";
import { ageDays, researchSold30 } from "@/lib/intelligence/evidence";
import type { ProductCase } from "./case";
import { reasonSubstance } from "./types";
import { DECISION_LABELS, DECISION_MEANING, decisionFromVerdict, STRENGTH_LABELS, type Decision, type EvidenceGap, type EvidenceStrength } from "./decision";

/**
 * Product decision brief (pure) — the product page's first screen, built from the SAME analyst
 * case the Command Center, AI Analyst and agents use, so every screen tells one story:
 *   WHAT ARBITRA KNOWS · WHAT IT THINKS · WHAT IS MISSING · WHAT TO DO NEXT
 * plus ten plain questions a reseller asks before buying stock. Nothing here is invented:
 * every figure is from the case, and unknowns say so.
 */

export type Certainty = "KNOWN" | "USER_ASSUMPTION" | "ESTIMATE" | "UNKNOWN";
/** How sure each profit input is — shown as CONFIRMED / USER SET / ESTIMATED / NEEDS EVIDENCE (never "unknown"). */
export const CERTAINTY_LABELS: Record<Certainty, string> = { KNOWN: "CONFIRMED", USER_ASSUMPTION: "USER SET", ESTIMATE: "ESTIMATED", UNKNOWN: "NEEDS EVIDENCE" };

export interface BriefFact {
  label: string;
  value: string;
  /** Provenance in words, e.g. "Directly observed on amazon.co.uk · today". */
  source: string;
  /** Context only — never evidence of sales (indicators, ratings, trends). */
  contextOnly?: boolean;
}

export interface ProfitLine {
  label: string;
  amount: number | null;
  certainty: Certainty;
  note: string;
}

export interface BriefQuestion {
  id: string;
  question: string;
  answer: string;
  status: "answered" | "partial" | "unknown";
  detail?: string;
}

export interface BriefAction {
  label: string;
  href?: string;
  why?: string;
}

export interface ProductBrief {
  decision: Decision;
  decisionLabel: string;
  decisionMeaning: string;
  strength: EvidenceStrength;
  strengthLabel: string;
  strengthReasons: string[];
  /** The opportunity score (0–100) behind the decision; null when there's nothing to score. */
  opportunityScore: number | null;
  headline: string;
  knows: BriefFact[];
  thinks: string[];
  missing: EvidenceGap[];
  next: BriefAction[];
  profit: {
    lines: ProfitLine[];
    net: number | null;
    marginPct: number | null;
    certainty: Certainty;
    excludesPostage: boolean;
    /** False when the estimate is below your minimum profit or margin (Settings); null when unknown. */
    meetsMinimums: boolean | null;
    note: string;
    /** The inputs behind the estimate — prefill for the calculators so every screen starts from the same numbers. */
    inputs: { supplierPrice: number | null; supplierShipping: number | null; salePrice: number | null; salePriceNote: string; ownPostage: number | null };
  };
  questions: BriefQuestion[];
  /** Product-specific listing checks (e.g. a VeRO brand). Shown once, in the risk answer. */
  compliance: string[];
  /**
   * The marketplace sourcing rule that applies to this supplier (e.g. eBay's rule on retailer
   * drop-shipping). Shown ONCE as a small "Marketplace policy" info control, never as a banner.
   */
  policyNote: string | null;
}

const when = (iso: string | null | undefined, now: Date) => {
  if (!iso) return "date not shown";
  const d = ageDays(iso, now);
  return d < 1 ? "today" : d < 2 ? "yesterday" : `${Math.round(d)} days ago`;
};
const RETAILER = /amazon|argos|currys|tesco|asda|sainsbury|john lewis|ebay|walmart|very\.co|b&q|wilko|the range|temu|aliexpress/i;

export function productBrief(c: ProductCase, product: SourceProduct, fees: FeeSettings, now: Date): ProductBrief {
  const d = c.d;
  const cur = d.currency;
  const m = (n: number | null | undefined) => formatMoney(n ?? null, cur);
  const ev = d.evidence;
  const s = c.strength;
  const decision = decisionFromVerdict(c.verdict.code);
  const p = d.profit;

  // ---------------- what Arbitra knows ----------------
  const knows: BriefFact[] = [];
  const supplierName = ev?.supplier?.supplier ?? (product.url ? new URL(product.url).hostname.replace(/^www\./, "") : "supplier");
  if (p.supplierPrice !== null) {
    const src = p.supplierPriceSource === "supplier_observation" ? `${ev?.supplier?.viaCompanion ? "Directly observed" : "Supplier capture"} · ${supplierName} · ${when(ev?.supplier?.observedAt, now)}` : p.supplierPriceSource === "user" ? `Entered by you · ${when(d.analysedAt, now)}` : `${supplierName} · ${when(d.analysedAt, now)}`;
    knows.push({ label: "Supplier price", value: `${m(p.supplierPrice)}${ev?.supplier?.postage === 0 || product.shipping.value === 0 ? " · free delivery" : ev?.supplier?.postage ? ` + ${m(ev.supplier.postage)} delivery` : ""}`, source: src });
  }
  const stock = ev?.supplier?.stockStatus ?? (product.availability.value === "limited" ? "low_stock" : product.availability.value);
  if (stock && stock !== "unknown") knows.push({ label: "Supplier stock", value: stock === "in_stock" ? "In stock" : stock === "low_stock" ? "Low stock" : "Out of stock", source: `${supplierName} · ${when(ev?.supplier?.observedAt ?? d.analysedAt, now)}` });
  if (p.salePrice !== null) {
    const src = p.salePriceBasis === "observed_sold" ? `Median SOLD price · eBay sales matched to this product (pages you captured) · ${when(ev?.market?.latestObservedAt, now)}` : p.salePriceBasis === "research_sold" ? `Average SOLD price · eBay Product Research · ${when(ev?.research?.observedAt, now)}` : p.salePriceBasis === "target" ? "Your own target price" : p.salePriceBasis === "listing_asking" ? "Median ASKING price of listings you viewed (not sold prices)" : "Median ASKING price of matched listings (not sold prices)";
    knows.push({ label: "Selling price reference", value: m(p.salePrice), source: src });
  }
  if (d.salesEvidence === "research" && ev?.research) {
    const sold30 = researchSold30(ev.research);
    knows.push({ label: "Demand (search-level)", value: sold30 !== null ? `≈ ${Math.round(sold30)} sold / 30 days${ev.research.sellThroughPct !== null ? ` · ${Math.round(ev.research.sellThroughPct)}% sell-through` : ""}` : `${Math.round(ev.research.sellThroughPct ?? 0)}% sell-through`, source: `eBay Product Research for “${ev.research.query}” · may include similar items · ${when(ev.research.observedAt, now)}` });
  } else if (d.salesEvidence === "own_sales" && ev?.ownSales) {
    knows.push({ label: "Your sales", value: `${ev.ownSales.units30 ?? ev.ownSales.unitsTotal} sold${ev.ownSales.units30 !== null ? " in the last 30 days" : ""}`, source: `Your Seller Hub orders · last sale ${when(ev.ownSales.lastSaleAt, now)}` });
  } else if (d.salesEvidence === "observed" && ev?.market?.demandScope === "product" && ev.market.sellingNowPer30 !== null) {
    const mk = ev.market;
    knows.push({ label: "Demand (this product)", value: `${mk.sellingNowAtLeast ? "at least " : "≈ "}${Math.round(mk.sellingNowPer30!)} sold / 30 days`, source: `eBay sold results you captured · matched to this exact product · ${mk.independentCaptures} capture day${mk.independentCaptures === 1 ? "" : "s"} · latest ${when(mk.latestObservedAt, now)}` });
  } else if (d.salesEvidence === "real" || d.salesEvidence === "observed") {
    knows.push({ label: "Demand", value: d.scores.demand.summary, source: "Reported sold data on matched listings" });
  }
  // one figure, labelled with where it came from: matched API listings > your captured listings (this product) > Product Research (a search)
  const marketSellers = ev?.market?.competition.scope === "product" ? ev.market.competition.sellers : null;
  const sellerFact: [number, string] | null =
    d.market.uniqueSellers !== null && d.market.source ? [d.market.uniqueSellers, "Matched marketplace listings"]
    : marketSellers !== null ? [marketSellers, "eBay listings you captured · matched to this product"]
    : (d.market.uniqueSellers ?? ev?.research?.sellerCount ?? null) !== null ? [(d.market.uniqueSellers ?? ev?.research?.sellerCount)!, `eBay Product Research for “${ev?.research?.query ?? "your search"}” · may include similar items`]
    : null;
  if (sellerFact) knows.push({ label: "Competing sellers", value: String(sellerFact[0]), source: sellerFact[1] });
  const rating = ev?.reviews?.averageRating ?? product.rating.value;
  const reviews = ev?.reviews?.reviewCount ?? product.reviewCount.value;
  if (rating !== null) knows.push({ label: "Rating", value: `${rating.toFixed(1)}★${reviews !== null ? ` from ${reviews.toLocaleString("en-GB")} ratings` : ""}`, source: `${ev?.reviews?.sourceDomain ?? supplierName} — buyer satisfaction, not a sales figure`, contextOnly: true });
  for (const i of (ev?.indicators ?? []).slice(0, 1)) knows.push({ label: "Page indicator", value: `“${i.text}”`, source: `${i.sourceDomain} · shown as context — never converted into sales`, contextOnly: true });

  // ---------------- profit with certainty classes ----------------
  const fee = p.salePrice !== null ? calculateFees(p.salePrice, fees) : null;
  const supplierCertainty: Certainty = p.supplierPrice === null ? "UNKNOWN" : p.supplierPriceSource === "user" ? "USER_ASSUMPTION" : "KNOWN";
  const deliveryKnown = !p.missing.includes("Supplier delivery");
  const supplierDelivery = p.supplierPriceSource === "supplier_observation" ? (ev?.supplier?.postage ?? null) : product.shipping.value;
  const postage = p.ownPostage === undefined ? null : p.ownPostage;
  const lines: ProfitLine[] = [
    { label: "Selling price", amount: p.salePrice, certainty: p.salePrice === null ? "UNKNOWN" : p.salePriceBasis === "target" ? "USER_ASSUMPTION" : "ESTIMATE", note: p.salePrice === null ? "No sold price or target yet" : p.salePriceBasis === "observed_sold" ? "Median sold price of matched eBay sales" : p.salePriceBasis === "research_sold" ? "Average sold price for a search" : p.salePriceBasis === "target" ? "Your target" : "Asking prices — not sold prices" },
    { label: "Supplier price", amount: p.supplierPrice === null ? null : -p.supplierPrice, certainty: supplierCertainty, note: supplierCertainty === "KNOWN" ? "Seen on the supplier page" : supplierCertainty === "USER_ASSUMPTION" ? "Entered by you" : "Not captured" },
    { label: "Supplier delivery", amount: deliveryKnown && supplierDelivery !== null ? -supplierDelivery : null, certainty: deliveryKnown && supplierDelivery !== null ? "KNOWN" : "UNKNOWN", note: deliveryKnown && supplierDelivery !== null ? (supplierDelivery === 0 ? "Free delivery shown" : "Shown on the supplier page") : "Not shown" },
    { label: "eBay fees", amount: fee ? -fee.total : null, certainty: fee ? "ESTIMATE" : "UNKNOWN", note: `${fees.finalValueFeePct}% final value + ${fees.regulatoryFeePct}% regulatory + per-order fee${fees.applyVatToFees && !fees.vatRegistered ? " + VAT" : ""} (your fee settings)` },
    { label: "Your postage", amount: postage === null ? null : -postage, certainty: postage === null ? "UNKNOWN" : "USER_ASSUMPTION", note: postage === null ? "Not set — excluded from the profit below" : "From your Settings" },
    { label: "Other costs", amount: -fees.otherCostsPerOrder, certainty: "USER_ASSUMPTION", note: "Per order, from your Settings" },
  ];
  const excludesPostage = postage === null && p.netProfit !== null;
  const profitCertainty: Certainty = p.netProfit === null ? "UNKNOWN" : "ESTIMATE";
  const profitNote = p.netProfit === null ? `Profit needs evidence — missing ${[p.supplierPrice === null ? "supplier price" : null, p.salePrice === null ? "selling price" : null, !deliveryKnown ? "supplier delivery" : null].filter(Boolean).join(", ")}.` : `Estimate only, never guaranteed${excludesPostage ? " — EXCLUDES your postage (not set)" : ""}.`;

  // ---------------- what Arbitra thinks ----------------
  const thinks: string[] = [];
  const clean = (t: string) => reasonSubstance(t);
  // supporting signals (score-based), never the classification's own "do your final checks" wording
  for (const sup of (d.classification?.supports ?? []).slice(0, 2)) thinks.push(sup);
  if (!thinks.length && decision === "AVOID") for (const r of c.verdict.reasons.slice(0, 1)) thinks.push(clean(r.text));
  if (p.netProfit !== null && p.marginPct !== null) thinks.push(`Estimated profit ${m(p.netProfit)} per sale (${Math.round(p.marginPct)}% margin)${excludesPostage ? " before your postage" : ""} — ${p.meetsMinMargin === false || p.meetsMinProfit === false ? "below your minimums" : "meets your minimums"}.`);
  for (const k of (d.classification?.concerns ?? []).slice(0, 2)) thinks.push(`Concern: ${k.title} — ${k.detail}`);
  for (const b of c.verdict.blockers.slice(0, 2)) if (!thinks.some((t) => t.includes(b.text.slice(0, 40)))) thinks.push(b.text);

  // ---------------- compliance ----------------
  const compliance: string[] = [];
  const policyNote = RETAILER.test(supplierName) || /amazon\./i.test(product.url ?? "") ? MARKETPLACE_POLICY_RETAILER : null;
  if (d.classification?.concerns.some((k) => k.code === "IP_VERO") || d.productRisks.some((r) => r.code === "IP_VERO")) compliance.push("Branded item: check the brand's VeRO / reseller rules before listing.");

  // ---------------- what to do next ----------------
  const next: BriefAction[] = [];
  for (const g of s.gaps.filter((g) => g.blocking)) next.push({ label: g.actions[0]?.label ?? `Add ${g.label.toLowerCase()}`, href: g.actions[0]?.href, why: `${g.label}: ${g.why}` });
  if (!next.length) {
    if (decision === "SELL") {
      next.push({ label: "Order one unit to check quality, delivery time and condition", why: "Confirms the supplier before you list in volume." });
      next.push({ label: "Prepare the listing", href: `/studio/listing?product=${d.productId}`, why: "Titles and specifics from the product's own facts." });
    } else if (decision === "AVOID") {
      next.push({ label: "Don't buy stock on this evidence", why: c.verdict.reasons[0] ? clean(c.verdict.reasons[0].text) : undefined });
      next.push({ label: "Look for a cheaper supplier or a differentiated variant", href: "/supplier-match" });
    } else {
      for (const g of s.gaps.filter((x) => !x.blocking).slice(0, 2)) next.push({ label: g.actions[0]?.label ?? g.label, href: g.actions[0]?.href, why: g.why });
      if (s.demandScope === "query") next.push({ label: "Confirm the research covers this exact item", why: "Check eBay sold listings for the same brand, size and colour — Product Research for a search can include similar items." });
      if (stock === "low_stock") next.push({ label: "Re-check supplier stock before buying", why: "The supplier showed low stock when it was captured." });
      const hasGap = (k: string) => s.gaps.some((g) => g.key === k);
      for (const u of c.verdict.upgradeIf) {
        if (next.length >= 3) break;
        if ((hasGap("postage") && /postage/i.test(u)) || (s.demandScope === "query" && /sold-data evidence/i.test(u))) continue;
        const short = u.split(/(?<=\.)\s|\s—\s/)[0].replace(/:$/, "");
        if (short.length <= 110 && !next.some((x) => x.label === short)) next.push({ label: short });
      }
      if (!d.watched && next.length < 3) next.push({ label: "Save it to your watchlist and re-check in a week" });
    }
  }

  // ---------------- headline ----------------
  const headline =
    decision === "RESEARCH_REQUIRED"
      ? s.gaps.some((g) => g.blocking)
        ? `Missing ${s.gaps.filter((g) => g.blocking).map((g) => g.label.toLowerCase()).join(", ")} — Arbitra won't guess, so it can't judge this product yet.`
        : "The evidence is too weak or old to judge — refresh it first."
      : decision === "SELL"
        ? `The evidence supports selling it (${STRENGTH_LABELS[s.strength].toLowerCase()}). Final checks before buying stock.`
        : decision === "AVOID"
          ? `Independent concerns outweigh the opportunity: ${(d.classification?.concerns ?? []).slice(0, 2).map((k) => k.title.toLowerCase()).join(", ") || "see below"}.`
          : `Promising but not proven (${STRENGTH_LABELS[s.strength].toLowerCase()}) — ${c.verdict.blockers[0]?.text.replace(/\.$/, "") ?? "confirm it with more evidence before committing money"}.`;

  // ---------------- ten questions ----------------
  const has = (b: boolean, partial = false): BriefQuestion["status"] => (b ? (partial ? "partial" : "answered") : "unknown");
  const factsKnown = product.source !== "unavailable";
  const best = d.seasonal?.best ?? null;
  const risks = [...(d.classification?.concerns ?? []).map((k) => k.title), ...d.productRisks.map((r) => r.label)].filter((v, i, a) => a.indexOf(v) === i);
  const questions: BriefQuestion[] = [
    { id: "what", question: "What exactly is it?", status: has(factsKnown, !product.brand), answer: factsKnown ? `${product.title}${product.brand ? ` · ${product.brand}` : ""}${product.asin ? ` · ASIN ${product.asin}` : ""}` : "Only the link is known — capture the product page to see its title, price and features." },
    { id: "cost", question: "What does it cost me to source?", status: has(p.supplierPrice !== null, !deliveryKnown), answer: p.supplierPrice !== null ? `${m(p.supplierPrice)}${deliveryKnown ? (supplierDelivery === 0 ? ", free delivery" : supplierDelivery ? ` + ${m(supplierDelivery)} delivery` : "") : " — delivery cost not shown yet"} (${CERTAINTY_LABELS[supplierCertainty]})` : "NEEDS EVIDENCE — capture the supplier page or enter the price." },
    { id: "price", question: "What could it sell for on eBay UK?", status: has(p.salePrice !== null, p.salePriceBasis !== "research_sold" && p.salePriceBasis !== "observed_sold"), answer: p.salePrice !== null ? `${m(p.salePrice)} — ${lines[0].note.toLowerCase()}` : "NEEDS EVIDENCE — import eBay Product Research (average sold price) or set your own target." },
    { id: "demand", question: "Is there real demand?", status: has(s.demandScope !== "none", s.demandScope !== "product"), answer: s.demandScope === "none" ? "No sold-data evidence yet. Page indicators, ratings and search interest are context, not sales." : s.reasons.find((r) => /Demand/.test(r)) ?? d.scores.demand.summary },
    { id: "competition", question: "How crowded is it?", status: has(sellerFact !== null, !(d.market.uniqueSellers !== null && d.market.source) && marketSellers === null), answer: sellerFact ? `${sellerFact[0]} competing seller${sellerFact[0] === 1 ? "" : "s"} — ${sellerFact[1].charAt(0).toLowerCase()}${sellerFact[1].slice(1)}${d.scores.competition.score !== null ? ` · competition ${d.scores.competition.score}/100 (lower is better)` : ""}` : "NEEDS EVIDENCE — capture an eBay search for this product, or import Product Research, to see the seller count." },
    { id: "profit", question: "What's my profit after eBay fees?", status: has(p.netProfit !== null, excludesPostage), answer: p.netProfit !== null && p.marginPct !== null ? `${m(p.netProfit)} per sale, ${Math.round(p.marginPct)}% margin (ESTIMATE${excludesPostage ? ", excludes your postage" : ""})` : profitNote },
    { id: "risk", question: "What could go wrong?", status: risks.length || compliance.length ? "answered" : factsKnown ? "partial" : "unknown", answer: risks.length ? risks.slice(0, 3).join(" · ") : factsKnown ? "No specific product risks found in the captured facts — still check the listing rules for the category." : "Needs the product facts first — capture the product page.", detail: compliance.join(" ") || undefined },
    { id: "timing", question: "Is the timing right?", status: d.seasonal ? "answered" : "unknown", answer: !d.seasonal ? "Not measured yet — capture the product facts to match them against the UK calendar." : d.seasonal.evergreen ? "EVERGREEN — no UK seasonal event drives it, so timing isn't a factor." : best ? `SEASONAL — ${best.name}: ${best.phase === "closed" ? "window closed (too late)" : best.phase === "closing" ? `only ${best.daysRemaining} days left (late entry)` : best.phase === "selling" ? `selling now, ${best.daysRemaining} days left` : `selling starts ${formatDay(best.sellingStart)}`}.` : d.seasonal.summary },
    { id: "trust", question: "How much can I trust this?", status: s.strength === "RESEARCH_REQUIRED" ? "unknown" : s.strength === "STRONG" ? "answered" : "partial", answer: `${STRENGTH_LABELS[s.strength]} — ${s.reasons[0] ?? ""}`.trim() },
    { id: "next", question: "What should I do next?", status: next.length ? "answered" : "partial", answer: next[0]?.label ?? "Nothing pressing — keep it on your watchlist." },
  ];

  return {
    decision,
    decisionLabel: DECISION_LABELS[decision],
    decisionMeaning: DECISION_MEANING[decision],
    strength: s.strength,
    strengthLabel: STRENGTH_LABELS[s.strength],
    strengthReasons: s.reasons,
    opportunityScore: d.opportunity.score,
    headline,
    knows,
    thinks: thinks.slice(0, 5),
    missing: s.gaps,
    next: next.slice(0, 3),
    profit: {
      lines,
      net: p.netProfit,
      marginPct: p.marginPct,
      certainty: profitCertainty,
      excludesPostage,
      meetsMinimums: p.netProfit === null ? null : p.meetsMinMargin === false || p.meetsMinProfit === false ? false : p.meetsMinMargin === null && p.meetsMinProfit === null ? null : true,
      note: profitNote,
      inputs: { supplierPrice: p.supplierPrice, supplierShipping: deliveryKnown ? supplierDelivery : null, salePrice: p.salePrice, salePriceNote: p.salePrice === null ? "No sold price yet — enter your target" : `${lines[0].note} (${CERTAINTY_LABELS[lines[0].certainty]})`, ownPostage: postage },
    },
    questions,
    compliance,
    policyNote,
  };
}
