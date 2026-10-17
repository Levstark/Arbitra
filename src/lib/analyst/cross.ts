import type { DossierEvidenceIds, ProductDossier } from "./dossier";
import { money, num, pct } from "./provenance";
import type { Contradiction, CrossFinding, CrossStance } from "./types";

/**
 * Cross-analysis (pure): combines intelligence modules for one product instead of showing
 * them side by side — Demand × Competition, Demand × Margin, Supplier price × selling price,
 * Risk × Profit, Search interest × your own conversion, … Each finding cites the evidence it
 * combines. Contradictory evidence is surfaced explicitly and never silently resolved.
 */

export const CROSS_THRESHOLDS = {
  high: 60,
  low: 40,
  riskHigh: 65,
  dominantShare: 0.4,
  slowDeliveryDays: 5,
  fastDeliveryDays: 3,
  wideSpread: 2,
  thinSpread: 1.3,
  strongSellThrough: 60,
  weakSellThrough: 30,
  weakConversionPct: 1,
  highSearchInterest: 60,
  goodRating: 4.0,
  poorRating: 3.8,
} as const;

export interface CrossResult {
  findings: CrossFinding[];
  contradictions: Contradiction[];
}

const ids = (...xs: Array<string | null | undefined | string[]>) => xs.flat().filter((x): x is string => Boolean(x));

export function crossAnalyseProduct(d: ProductDossier, e: DossierEvidenceIds, opts: { minMarginPct?: number } = {}): CrossResult {
  const T = CROSS_THRESHOLDS;
  const minMargin = opts.minMarginPct ?? 20;
  const findings: CrossFinding[] = [];
  const contradictions: Contradiction[] = [];
  const f = (key: string, dims: [string, string], stance: CrossStance, title: string, text: string, ev: string[], missing: string[] = []) =>
    findings.push({ key, dimensions: dims, stance, title, text, evidenceIds: ev, missing, productId: d.productId });
  const contra = (key: string, a: { text: string; ev: string[] }, b: { text: string; ev: string[] }, resolution: string) =>
    contradictions.push({ key, a: { text: a.text, evidenceIds: a.ev }, b: { text: b.text, evidenceIds: b.ev }, resolution, productId: d.productId });

  const demand = d.scores.demand.score;
  const comp = d.scores.competition.score;
  const risk = d.scores.risk.score;
  const margin = d.profit.marginPct;
  const ev = d.evidence;
  const research = ev?.research ?? null;
  const own = ev?.ownSales ?? null;
  const ol = d.ownListing;
  const trend = ev?.trend ?? null;
  const reviews = ev?.reviews ?? null;
  const supplier = ev?.supplier ?? null;
  const salesMissing = "Sold-data evidence (your own sales, eBay Product Research or reported sold history)";

  // 1. Demand × Competition
  if (demand === null) {
    f("demand_competition", ["Demand", "Competition"], "unknown", "Demand × Competition", "Demand can't be weighed against competition — historical sales data unavailable, so demand isn't scored.", ids(e.salesAvailability, e.competition, e.uniqueSellers), [salesMissing]);
  } else if (comp === null) {
    f("demand_competition", ["Demand", "Competition"], "unknown", "Demand × Competition", `Demand scores ${demand}/100 but competition isn't measured (no matched listings or research seller count).`, ids(e.demand), ["Competitor listings or eBay Product Research seller count"]);
  } else {
    const hiD = demand >= T.high, loD = demand <= T.low, hiC = comp >= T.high, loC = comp <= T.low;
    const ev2 = ids(e.demand, e.competition, e.researchSellThrough, e.researchSellers, e.uniqueSellers, e.ownUnits30);
    if (hiD && loC) f("demand_competition", ["Demand", "Competition"], "supports", "Strong demand, weak competition", `Demand ${demand}/100 against competition ${comp}/100 — evidenced demand with relatively few competitors.`, ev2);
    else if (hiD && hiC) f("demand_competition", ["Demand", "Competition"], "warns", "Strong demand, crowded market", `Demand ${demand}/100 but competition is also high (${comp}/100) — you'd need a price, delivery or listing advantage to win sales.`, ev2);
    else if (loD && loC) f("demand_competition", ["Demand", "Competition"], "warns", "Quiet niche", `Little competition (${comp}/100) but also little evidenced demand (${demand}/100).`, ev2);
    else if (loD && hiC) f("demand_competition", ["Demand", "Competition"], "warns", "Weak demand, heavy competition", `Weak demand (${demand}/100) into heavy competition (${comp}/100).`, ev2);
    else f("demand_competition", ["Demand", "Competition"], "neutral", "Balanced demand and competition", `Demand ${demand}/100 against competition ${comp}/100 — neither clearly favourable nor clearly against.`, ev2);
  }

  // 2. Demand × Margin
  if (margin === null) {
    f("demand_margin", ["Demand", "Margin"], "unknown", "Demand × Margin", "Margin can't be calculated yet.", ids(e.supplierPrice, e.salePrice), d.profit.missing.length ? d.profit.missing : ["Supplier price or selling price"]);
  } else if (demand === null) {
    f("demand_margin", ["Demand", "Margin"], "unknown", "Demand × Margin", `Estimated margin is ${pct(margin)}, but demand is unevidenced — a margin only matters if it sells.`, ids(e.margin, e.salesAvailability), [salesMissing]);
  } else {
    const ev2 = ids(e.demand, e.margin, e.netProfit);
    if (demand >= T.high && margin >= minMargin) f("demand_margin", ["Demand", "Margin"], "supports", "Demand with a healthy margin", `Demand ${demand}/100 with an estimated ${pct(margin)} margin (your minimum is ${minMargin}%).`, ev2);
    else if (demand >= T.high && margin < minMargin) f("demand_margin", ["Demand", "Margin"], "warns", "Sells, but thin margin", `Demand ${demand}/100 but the estimated margin is only ${pct(margin)} — below your ${minMargin}% minimum.`, ev2);
    else if (demand <= T.low && margin >= minMargin) f("demand_margin", ["Demand", "Margin"], "warns", "Good margin, weak demand", `A ${pct(margin)} margin, but demand is weak (${demand}/100).`, ev2);
    else f("demand_margin", ["Demand", "Margin"], "neutral", "Demand × Margin", `Demand ${demand}/100, estimated margin ${pct(margin)}.`, ev2);
  }

  // 3. Demand × Seasonality
  if (d.seasonal) {
    const b = d.seasonal.best;
    if (!b || d.seasonal.evergreen) f("demand_season", ["Demand", "Seasonality"], "neutral", "Evergreen timing", "No seasonal window drives this product's timing (based on its own title and category).", ids(e.seasonal));
    else if ((b.phase === "research" || b.phase === "upcoming") && b.lateEntryRisk === "LOW") f("demand_season", ["Demand", "Seasonality"], "supports", `${b.name} window ahead`, `${b.name}: research phase now, selling from ${b.sellingStart} — enough lead time to source and list.${demand === null ? " Timing only — demand itself is not evidenced." : ""}`, ids(e.seasonal, e.demand));
    else if (b.lateEntryRisk === "HIGH" || b.lateEntryRisk === "TOO_LATE" || b.phase === "closing") f("demand_season", ["Demand", "Seasonality"], "warns", `Late for ${b.name}`, `${b.name} window is ${b.phase} (late-entry risk ${b.lateEntryRisk}) — stock bought now may arrive after demand peaks.`, ids(e.seasonal));
    else f("demand_season", ["Demand", "Seasonality"], "neutral", `${b.name} in progress`, `${b.name}: ${b.phase} phase until ${b.sellingEnd} (late-entry risk ${b.lateEntryRisk}).`, ids(e.seasonal));
  }

  // 4. Demand × Review sentiment
  if (reviews && reviews.averageRating !== null) {
    if (reviews.averageRating < T.poorRating) f("demand_reviews", ["Demand", "Review sentiment"], "warns", "Buyers are dissatisfied", `Average rating ${reviews.averageRating.toFixed(1)}★ on ${reviews.sourceDomain} — expect complaints and returns even if it sells.`, ids(e.reviewRating, e.reviewCount, e.reviewProblems, e.demand));
    else if (reviews.averageRating >= 4.3 && (reviews.reviewCount ?? 0) >= 100) f("demand_reviews", ["Demand", "Review sentiment"], "supports", "Well-reviewed product", `${reviews.averageRating.toFixed(1)}★ from ${num(reviews.reviewCount)} reviews on ${reviews.sourceDomain} — buyers are generally satisfied (a review count is not a sales figure).`, ids(e.reviewRating, e.reviewCount));
  }

  // 5. Competition × Seller strength
  if (d.market.topSellerShare !== null && d.market.topSellerShare >= T.dominantShare) {
    f("competition_sellers", ["Competition", "Seller strength"], "warns", "One seller dominates", `The top seller holds ${Math.round(d.market.topSellerShare * 100)}% of the matched listings — a dominant competitor can undercut a newcomer.`, ids(e.topSellerShare, e.uniqueSellers, e.competition));
  }

  // 6. Supplier price × expected selling price
  const sp = d.profit.supplierPrice;
  const sale = d.profit.salePrice;
  if (sp === null || sale === null || sp <= 0) {
    f("supplier_sale", ["Supplier price", "Selling price"], "unknown", "Supplier price × selling price", "The spread between supplier price and selling price can't be measured yet.", ids(e.supplierPrice, e.salePrice), [sp === null ? "Supplier price" : "", sale === null ? "A selling price (eBay Product Research sold price, matched listings or your target)" : ""].filter(Boolean));
  } else {
    const ratio = sale / sp;
    const basis = d.profit.salePriceBasis === "observed_sold" ? "median matched sold price" : d.profit.salePriceBasis === "research_sold" ? "average sold price" : d.profit.salePriceBasis === "target" ? "your target price" : "asking prices (not sold prices)";
    const ev2 = ids(e.supplierPrice, e.salePrice, e.margin);
    if (ratio >= T.wideSpread) f("supplier_sale", ["Supplier price", "Selling price"], "supports", "Wide price spread", `Supplier ${money(sp, d.currency)} vs ${money(sale, d.currency)} ${basis} — ${ratio.toFixed(1)}× before fees.`, ev2);
    else if (ratio < T.thinSpread) f("supplier_sale", ["Supplier price", "Selling price"], "warns", "Thin price spread", `Supplier ${money(sp, d.currency)} vs ${money(sale, d.currency)} ${basis} — only ${ratio.toFixed(2)}×; eBay fees take most of the difference.`, ev2);
    else f("supplier_sale", ["Supplier price", "Selling price"], "neutral", "Moderate price spread", `Supplier ${money(sp, d.currency)} vs ${money(sale, d.currency)} ${basis} (${ratio.toFixed(2)}×).`, ev2);
  }

  // 7. Delivery speed × buyer trust
  if (supplier?.deliveryDaysMax != null) {
    const days = supplier.deliveryDaysMax;
    const free = d.market.freeShippingPct;
    if (days > T.slowDeliveryDays) f("delivery_trust", ["Delivery speed", "Buyer trust"], "warns", "Slow delivery hurts trust", `Supplier delivery up to ${days} days — UK buyers expect 1–3 days${free !== null ? `, and ${Math.round(free)}% of competitors offer free postage` : ""}.`, ids(e.supplierDelivery, e.freeShipping));
    else if (days <= T.fastDeliveryDays) f("delivery_trust", ["Delivery speed", "Buyer trust"], "supports", "Fast delivery", `Supplier delivery within ${days} days supports buyer trust.`, ids(e.supplierDelivery));
  }

  // 8. Ratings × recurring complaints
  if (reviews && reviews.averageRating !== null && reviews.averageRating >= T.goodRating && reviews.recurringProblems.length) {
    const inferred = reviews.themesOrigin === "inferred";
    f("ratings_complaints", ["Ratings", "Recurring complaints"], "contradiction", "Good rating hides a recurring problem", `Rated ${reviews.averageRating.toFixed(1)}★, yet reviews repeat: ${reviews.recurringProblems.slice(0, 2).join("; ")}${inferred ? " (themes INFERRED from your captured excerpts)" : ""}.`, ids(e.reviewRating, e.reviewProblems));
    contra(
      "ratings_complaints",
      { text: `Average rating ${reviews.averageRating.toFixed(1)}★`, ev: ids(e.reviewRating) },
      { text: `Recurring problem${reviews.recurringProblems.length === 1 ? "" : "s"}: ${reviews.recurringProblems.slice(0, 2).join("; ")}`, ev: ids(e.reviewProblems) },
      "A high average can hide one specific fault. Arbitra treats the recurring problem as a return risk rather than letting the average cancel it out.",
    );
  }

  // 9. Trend momentum × seasonal calendar
  if (trend && trend.direction !== "insufficient" && d.seasonal?.best && !d.seasonal.evergreen) {
    const b = d.seasonal.best;
    if (trend.direction === "rising" && (b.phase === "closing" || b.phase === "closed")) f("momentum_season", ["Trend momentum", "Seasonal calendar"], "warns", "Rising interest at the end of a season", `Search interest is rising but the ${b.name} window is ${b.phase} — this may be the seasonal peak, not lasting growth.`, ids(e.trend, e.seasonal));
    else if (trend.direction === "rising") f("momentum_season", ["Trend momentum", "Seasonal calendar"], "supports", "Interest rising into the window", `Search interest is rising ahead of/through ${b.name} (${b.phase}) — interest, not sales.`, ids(e.trend, e.seasonal));
    else if (trend.direction === "falling" && (b.phase === "selling" || b.phase === "research")) f("momentum_season", ["Trend momentum", "Seasonal calendar"], "warns", "Interest falling despite the season", `Search interest is falling even though ${b.name} is in its ${b.phase} phase.`, ids(e.trend, e.seasonal));
  }

  // 10. Own-store sales × external research
  if (research?.sellThroughPct != null && (own || ol)) {
    const ownWeak = (own && own.units30 === 0) || (ol?.salesConversionPct != null && ol.salesConversionPct < T.weakConversionPct);
    if (research.sellThroughPct >= T.strongSellThrough && ownWeak) {
      f("own_vs_research", ["Own-store sales", "External research"], "contradiction", "The market sells — your listing doesn't (yet)", `eBay Product Research shows ${pct(research.sellThroughPct, 0)} sell-through for “${research.query}”, but your own store data shows weak results for this product.`, ids(e.researchSellThrough, e.ownUnits30, e.ownConversion));
      contra(
        "own_vs_research",
        { text: `eBay Product Research: ${pct(research.sellThroughPct, 0)} sell-through for “${research.query}” (IMPORTED)`, ev: ids(e.researchSellThrough) },
        { text: own && own.units30 === 0 ? "You sold 0 units in the last 30 days of your Seller Hub data (OWN STORE VERIFIED)" : `Your listing converts at ${pct(ol?.salesConversionPct ?? null, 2)} (OWN STORE VERIFIED)`, ev: ids(e.ownUnits30, e.ownConversion) },
        "Research describes the search query across eBay; your own data describes your listing. Treat demand as real but unproven for YOU — check your price, photos, delivery and trust signals before scaling.",
      );
    } else if (research.sellThroughPct < T.weakSellThrough && own?.units30 && own.units30 > 0) {
      f("own_vs_research", ["Own-store sales", "External research"], "supports", "You outperform the research", `You sold ${own.units30} in the last 30 days of your data even though research sell-through is only ${pct(research.sellThroughPct, 0)}.`, ids(e.ownUnits30, e.researchSellThrough));
    } else {
      f("own_vs_research", ["Own-store sales", "External research"], "neutral", "Own sales × research", `Research sell-through ${pct(research.sellThroughPct, 0)}; your verified sales are in your Seller Hub data.`, ids(e.researchSellThrough, e.ownUnits, e.ownUnits30));
    }
  }

  // 11. Historical signals × current opportunity
  const negative = d.signals.filter((s) => s.severity === "warning" || s.severity === "critical");
  const positive = d.signals.filter((s) => s.severity === "positive");
  if (negative.length && (d.opportunity.score ?? 0) >= T.high) {
    f("signals_opportunity", ["Historical signals", "Current opportunity"], "warns", "Good score, worrying recent changes", `Opportunity ${d.opportunity.score}/100, but ${negative.length} warning signal${negative.length === 1 ? "" : "s"} recently: ${negative.slice(0, 2).map((s) => s.title).join("; ")}.`, ids(e.opportunity, e.signals));
  } else if (positive.length && d.opportunity.score !== null && d.opportunity.score <= 50) {
    f("signals_opportunity", ["Historical signals", "Current opportunity"], "neutral", "Improving from a low base", `Opportunity is ${d.opportunity.score}/100 but recent signals are positive: ${positive.slice(0, 2).map((s) => s.title).join("; ")}.`, ids(e.opportunity, e.signals));
  }

  // 12. Price × delivery × reputation
  if (sale !== null && d.market.lowestPrice !== null && supplier?.deliveryDaysMax != null && sale > d.market.lowestPrice * 1.15 && supplier.deliveryDaysMax > T.slowDeliveryDays) {
    f("price_delivery", ["Price", "Delivery"], "warns", "Pricier and slower than the cheapest rival", `Your expected price ${money(sale, d.currency)} is over 15% above the cheapest competitor (${money(d.market.lowestPrice, d.currency)}) while delivery takes up to ${supplier.deliveryDaysMax} days — buyers have little reason to pick you (your own seller reputation isn't known to Arbitra).`, ids(e.salePrice, e.marketLowest, e.supplierDelivery));
  }

  // 13. Risk × Profit
  const severeRisk = d.productRisks.some((r) => r.severity === 3) || d.classification?.concerns.some((c) => c.severity === 3 && (c.dimension === "compliance" || c.dimension === "product"));
  if (margin !== null && (risk !== null || severeRisk)) {
    const hiRisk = (risk !== null && risk >= T.riskHigh) || severeRisk;
    const ev2 = ids(e.risk, e.margin, e.risks, e.concerns);
    if (hiRisk && margin >= minMargin) f("risk_profit", ["Risk", "Profit"], "warns", "Good margin, unacceptable risk", `Margin ${pct(margin)} looks healthy, but risk is high${risk !== null ? ` (${risk}/100)` : ""}${severeRisk ? " with a serious product check" : ""} — the margin doesn't cover a VeRO strike, safety issue or high returns.`, ev2);
    else if (!hiRisk && margin >= minMargin) f("risk_profit", ["Risk", "Profit"], "supports", "Margin without unusual risk", `Margin ${pct(margin)} with risk ${risk ?? "not scored"}${risk !== null ? "/100" : ""}.`, ev2);
    else if (hiRisk) f("risk_profit", ["Risk", "Profit"], "warns", "High risk, thin reward", `High risk${risk !== null ? ` (${risk}/100)` : ""} for only ${pct(margin)} margin.`, ev2);
  }

  // 14. Profit × confidence (what the margin rests on)
  if (margin !== null) {
    const weakBasis = d.isDemo || d.profit.salePriceBasis === "market_asking" || d.profit.salePriceBasis === "listing_asking";
    if (weakBasis) f("profit_confidence", ["Profit", "Confidence"], "warns", "Margin rests on weak inputs", d.isDemo ? "The margin is calculated from DEMO data — not real prices." : `The margin uses ${d.profit.salePriceBasis === "listing_asking" ? "asking prices of listings you viewed" : "competitor asking prices"}, not sold prices — real sale prices may be lower.`, ids(e.margin, e.salePrice));
    else f("profit_confidence", ["Profit", "Confidence"], "supports", "Margin from evidenced prices", `The margin uses ${d.profit.salePriceBasis === "observed_sold" ? "the median SOLD price of eBay sales matched to this product" : d.profit.salePriceBasis === "research_sold" ? "an average SOLD price you imported" : "your own target price"} and a ${d.profit.supplierPriceSource === "supplier_observation" ? "captured supplier price" : "stored supplier price"}.`, ids(e.margin, e.salePrice, e.supplierPrice));
  }

  // 15. Search interest × your actual conversion (the classic contradiction)
  const interestHigh = trend && (trend.direction === "rising" || (trend.latestValue ?? 0) >= T.highSearchInterest);
  const convWeak = (ol?.salesConversionPct != null && ol.salesConversionPct < T.weakConversionPct) || (own && own.units30 === 0 && (ol?.pageViews ?? 0) >= 100);
  if (interestHigh && convWeak) {
    f("interest_conversion", ["Search interest", "Store conversion"], "contradiction", "High search interest, weak conversion", "Google Trends interest is high/rising, but your own listing barely converts — this is not strong demand for YOUR listing.", ids(e.trend, e.ownConversion, e.ownViews, e.ownUnits30));
    contra(
      "interest_conversion",
      { text: `Google Trends: ${trend!.direction}${trend!.latestValue !== null ? `, latest ${trend!.latestValue}/100` : ""} (IMPORTED — search interest, not sales)`, ev: ids(e.trend) },
      { text: ol?.salesConversionPct != null ? `Your listing converts at ${pct(ol.salesConversionPct, 2)} (OWN STORE VERIFIED)` : "0 units sold in the last 30 days of your data despite page views (OWN STORE VERIFIED)", ev: ids(e.ownConversion, e.ownViews, e.ownUnits30) },
      "Arbitra does not call this strong demand. People search, but your listing isn't turning interest into sales — fix price, photos, delivery or trust first, then re-check your Seller Hub data.",
    );
  }

  // 16. Search interest × eBay research
  if (trend?.direction === "rising" && research && ((research.sellThroughPct != null && research.sellThroughPct < T.weakSellThrough) || research.trend === "down")) {
    f("interest_research", ["Search interest", "eBay research"], "contradiction", "Interest up, eBay sales weak", `Google search interest is rising, but eBay Product Research shows ${research.sellThroughPct != null ? `${pct(research.sellThroughPct, 0)} sell-through` : "a falling trend"}.`, ids(e.trend, e.researchSellThrough, e.researchTrend));
    contra(
      "interest_research",
      { text: "Google Trends: search interest rising (IMPORTED)", ev: ids(e.trend) },
      { text: `eBay Product Research: ${research.sellThroughPct != null ? `${pct(research.sellThroughPct, 0)} sell-through` : "trend down"} (IMPORTED)`, ev: ids(e.researchSellThrough, e.researchTrend) },
      "Search interest is never sales. Arbitra weighs the eBay sold-data evidence above search interest and keeps the verdict cautious.",
    );
  }

  return { findings, contradictions };
}

/** Stance counts, for summaries. */
export function stanceCounts(findings: CrossFinding[]): Record<CrossStance, number> {
  const out: Record<CrossStance, number> = { supports: 0, warns: 0, contradiction: 0, neutral: 0, unknown: 0 };
  for (const x of findings) out[x.stance]++;
  return out;
}
