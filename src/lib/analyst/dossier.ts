import type { DataSource } from "@/lib/domain/types";
import type { ConfidenceLevel } from "@/lib/intelligence/core";
import type { ImportedEvidence } from "@/lib/intelligence/evidence";
import type { SalesEvidence, Signal } from "@/lib/intelligence/observations";
import { EvidencePool, day, money, num, pct, provenanceForSource, score, sourceLabel } from "./provenance";
import type { ProvenanceClass } from "./types";

/**
 * A product's "case file" for the analyst: everything Arbitra already knows about one of the
 * user's products, assembled by the server from the existing engines (opportunity,
 * classification, evidence, observations, signals, seasonal, profit, product checks). Pure
 * shape — no I/O here. `dossierEvidence` turns it into citable evidence with provenance.
 */

export interface DossierScore {
  score: number | null;
  summary: string;
}

export interface ScoreChangeLite {
  label: string;
  before: number | null;
  after: number | null;
  change: number | null;
  kind: "score" | "money" | "pct" | "count";
}

export interface OwnListingBrief {
  currency?: string;
  title: string | null;
  price: number | null;
  impressions: number | null;
  pageViews: number | null;
  clickThroughPct: number | null;
  salesConversionPct: number | null;
  watchers: number | null;
  quantitySold: number | null;
  observedAt: string | null;
}

export interface ProductDossier {
  productId: string;
  title: string;
  category: string | null;
  href: string;
  isDemo: boolean;
  /** Created from a supplier capture — it has no marketplace analysis (nothing is invented). */
  isCaptureProduct: boolean;
  currency: string;
  analysedAt: string | null;
  /** Dominant marketplace data source of the latest analysis (null = no marketplace data). */
  marketSource: DataSource | null;
  opportunity: DossierScore;
  classification: {
    code: "SELL" | "INVESTIGATE" | "AVOID" | "HIGH_RISK" | "INSUFFICIENT_DATA";
    label: string;
    summary: string;
    concerns: Array<{ code: string; dimension: string; severity: 1 | 2 | 3; title: string; detail: string; evidenceId: string }>;
    supports: string[];
    checks: string[];
  } | null;
  scores: { demand: DossierScore; competition: DossierScore; profitability: DossierScore; risk: DossierScore; momentum: DossierScore; dataConfidence: DossierScore };
  intelConfidence: { level: ConfidenceLevel; score: number };
  salesEvidence: SalesEvidence;
  historicalSalesUnavailable: boolean;
  market: {
    medianPrice: number | null;
    lowestPrice: number | null;
    uniqueSellers: number | null;
    competitorCount: number | null;
    freeShippingPct: number | null;
    topSellerShare: number | null;
    priceConcentration: number | null;
    source: DataSource | null;
  };
  profit: {
    supplierPrice: number | null;
    supplierPriceSource: DataSource | null;
    salePrice: number | null;
    /** Where the sale price came from — asking prices are never presented as sold prices. */
    salePriceBasis: "observed_sold" | "research_sold" | "market_asking" | "listing_asking" | "target" | "none";
    netProfit: number | null;
    marginPct: number | null;
    roiPct: number | null;
    breakEven: number | null;
    minViable: number | null;
    riskAdjusted: number | null;
    meetsMinProfit: boolean | null;
    meetsMinMargin: boolean | null;
    missing: string[];
    warnings: string[];
    assumptions: string[];
    /** Your postage cost per order from Settings (null = not set → profit EXCLUDES postage). Optional for older callers. */
    ownPostage?: number | null;
  };
  evidence: ImportedEvidence | null;
  /** Whether imported evidence was combined into the scores (never for demo products). */
  importedApplied: boolean;
  importedNote: string | null;
  ownListing: OwnListingBrief | null;
  seasonal: {
    score: number | null;
    summary: string;
    evergreen: boolean;
    openingSoon: boolean;
    closingSoon: boolean;
    best: { eventId: string; name: string; phase: string; lateEntryRisk: string; daysRemaining: number; relevance: number; researchStart: string; sellingStart: string; sellingEnd: string } | null;
    eventIds: string[];
  } | null;
  productRisks: Array<{ code: string; label: string; severity: 1 | 2 | 3; detail: string }>;
  signals: Signal[];
  history: { count: number; first: string | null; latest: string | null; previousAt: string | null; changes: ScoreChangeLite[]; classificationChange: { before: string | null; after: string | null } | null };
  watched: boolean;
  captures: { count: number; latestAt: string | null };
  evidenceBadges: string[];
}

/** Evidence ids for one dossier (null = not available). */
export interface DossierEvidenceIds {
  opportunity: string;
  classification: string | null;
  demand: string;
  competition: string;
  profitability: string;
  risk: string;
  momentum: string;
  dataConfidence: string;
  salesAvailability: string;
  marketMedian: string | null;
  marketLowest: string | null;
  uniqueSellers: string | null;
  freeShipping: string | null;
  topSellerShare: string | null;
  supplierPrice: string | null;
  salePrice: string | null;
  netProfit: string | null;
  margin: string | null;
  riskAdjusted: string | null;
  minViable: string | null;
  researchAvgSold: string | null;
  researchSellThrough: string | null;
  researchTotalSold: string | null;
  researchSellers: string | null;
  researchTrend: string | null;
  supplierStock: string | null;
  supplierDelivery: string | null;
  trend: string | null;
  ownUnits: string | null;
  ownUnits30: string | null;
  ownConversion: string | null;
  ownCtr: string | null;
  /** Captured eBay market (public sold / active pages matched to this product). */
  marketSold: string | null;
  marketActive: string | null;
  marketFreshness: string | null;
  marketCoverage: string | null;
  ownViews: string | null;
  reviewRating: string | null;
  reviewCount: string | null;
  reviewProblems: string | null;
  reviewComplaints: string | null;
  reviewPositives: string | null;
  listingsMedian: string | null;
  listingsLowest: string | null;
  indicators: string[];
  seasonal: string | null;
  risks: string[];
  concerns: string[];
  signals: string[];
  watched: string | null;
  captures: string | null;
  history: string | null;
  changes: string[];
}

const arbitraEngine = "Arbitra intelligence engine (from your stored analysis)";

/** Turn a dossier into citable evidence. Scores and calculations are INFERRED; demo is DEMO. */
export function dossierEvidence(d: ProductDossier, pool: EvidencePool): DossierEvidenceIds {
  const p = (k: string) => `p:${d.productId}:${k}`;
  const base = { subject: d.title, productId: d.productId, href: d.href };
  const derived: ProvenanceClass = d.isDemo ? "DEMO" : "INFERRED";
  const at = d.analysedAt;
  const scoreRef = (key: keyof ProductDossier["scores"], label: string) =>
    pool.add({ ...base, id: p(key), kind: "score", provenance: derived, source: arbitraEngine, field: `${label} score`, value: d.scores[key].score, display: score(d.scores[key].score), observedAt: at, note: d.scores[key].summary || null });

  const ids: DossierEvidenceIds = {
    opportunity: pool.add({ ...base, id: p("opportunity"), kind: "score", provenance: derived, source: arbitraEngine, field: "Opportunity score", value: d.opportunity.score, display: score(d.opportunity.score), observedAt: at, note: d.opportunity.summary || null }),
    classification: d.classification
      ? pool.add({ ...base, id: p("classification"), kind: "classification", provenance: derived, source: "Arbitra score check (one input to the decision)", field: "Score check", value: d.classification.label, observedAt: at, note: d.classification.summary })
      : null,
    demand: scoreRef("demand", "Demand"),
    competition: scoreRef("competition", "Competition"),
    profitability: scoreRef("profitability", "Profitability"),
    risk: scoreRef("risk", "Risk"),
    momentum: scoreRef("momentum", "Momentum"),
    dataConfidence: scoreRef("dataConfidence", "Data confidence"),
    salesAvailability: pool.add({
      ...base,
      id: p("sales-evidence"),
      kind: "analysis",
      provenance: d.historicalSalesUnavailable ? "UNAVAILABLE" : d.salesEvidence === "own_sales" ? "OWN_STORE_VERIFIED" : d.salesEvidence === "research" ? "IMPORTED" : d.isDemo ? "DEMO" : d.salesEvidence === "estimated" ? "INFERRED" : d.salesEvidence === "observed" && d.evidence?.market?.demandScope === "product" ? "DIRECTLY_OBSERVED" : "MARKETPLACE_API",
      source: "Sold-data availability",
      field: "Historical sales data",
      value: d.historicalSalesUnavailable ? null : d.salesEvidence === "observed" && d.evidence?.market?.demandScope === "product" ? "eBay sold results you captured, matched to this product" : salesEvidenceText(d.salesEvidence),
      observedAt: at,
      note: d.historicalSalesUnavailable ? "HISTORICAL SALES DATA UNAVAILABLE — demand is not scored from sales." : null,
    }),
    marketMedian: null,
    marketLowest: null,
    uniqueSellers: null,
    freeShipping: null,
    topSellerShare: null,
    supplierPrice: null,
    salePrice: null,
    netProfit: null,
    margin: null,
    riskAdjusted: null,
    minViable: null,
    researchAvgSold: null,
    researchSellThrough: null,
    researchTotalSold: null,
    researchSellers: null,
    researchTrend: null,
    supplierStock: null,
    supplierDelivery: null,
    trend: null,
    ownUnits: null,
    ownUnits30: null,
    ownConversion: null,
    ownCtr: null,
    marketSold: null,
    marketActive: null,
    marketFreshness: null,
    marketCoverage: null,
    ownViews: null,
    reviewRating: null,
    reviewCount: null,
    reviewProblems: null,
    reviewComplaints: null,
    reviewPositives: null,
    listingsMedian: null,
    listingsLowest: null,
    indicators: [],
    seasonal: null,
    risks: [],
    concerns: [],
    signals: [],
    watched: null,
    captures: null,
    history: null,
    changes: [],
  };

  // ---- marketplace (asking prices of matched listings) ----
  const mProv = provenanceForSource(d.market.source);
  const mSrc = `${sourceLabel(d.market.source)} — matched listings (asking prices)`;
  ids.marketMedian = pool.addKnown({ ...base, id: p("market-median"), kind: "analysis", provenance: mProv, source: mSrc, field: "Competitor median asking price (incl. postage)", value: d.market.medianPrice, display: money(d.market.medianPrice, d.currency), observedAt: at, note: "Asking prices of listings — not sold prices." });
  ids.marketLowest = pool.addKnown({ ...base, id: p("market-lowest"), kind: "analysis", provenance: mProv, source: mSrc, field: "Lowest competitor asking price", value: d.market.lowestPrice, display: money(d.market.lowestPrice, d.currency), observedAt: at });
  const sellersFromResearch = d.market.source === null && d.market.uniqueSellers !== null && d.evidence?.research?.sellerCount === d.market.uniqueSellers;
  ids.uniqueSellers = sellersFromResearch
    ? pool.addKnown({ ...base, id: p("unique-sellers"), kind: "research", provenance: "IMPORTED", source: `eBay Product Research (user supplied) — “${d.evidence!.research!.query}”`, field: "Sellers for the research query", value: d.market.uniqueSellers, display: num(d.market.uniqueSellers), observedAt: d.evidence!.research!.observedAt, href: "/data?tab=research" })
    : pool.addKnown({ ...base, id: p("unique-sellers"), kind: "analysis", provenance: mProv, source: mSrc, field: "Competing sellers (matched)", value: d.market.uniqueSellers, display: num(d.market.uniqueSellers), observedAt: at });
  ids.freeShipping = pool.addKnown({ ...base, id: p("free-shipping"), kind: "analysis", provenance: mProv, source: mSrc, field: "Competitors offering free postage", value: d.market.freeShippingPct, display: pct(d.market.freeShippingPct, 0), observedAt: at });
  ids.topSellerShare = pool.addKnown({ ...base, id: p("top-seller-share"), kind: "analysis", provenance: d.isDemo ? "DEMO" : "INFERRED", source: mSrc, field: "Top seller's share of matched listings", value: d.market.topSellerShare === null ? null : Math.round(d.market.topSellerShare * 100), display: d.market.topSellerShare === null ? "unavailable" : pct(d.market.topSellerShare * 100, 0), observedAt: at });

  // ---- profit ----
  const ev = d.evidence;
  const viaCompanion = Boolean(ev?.supplier?.viaCompanion);
  ids.supplierPrice = pool.addKnown({
    ...base,
    id: p("supplier-price"),
    kind: d.profit.supplierPriceSource === "supplier_observation" ? "supplier" : "analysis",
    provenance: provenanceForSource(d.profit.supplierPriceSource, { viaCompanion: viaCompanion && d.profit.supplierPriceSource === "supplier_observation" }),
    source: d.profit.supplierPriceSource === "supplier_observation" && ev?.supplier ? `Supplier observation — ${ev.supplier.supplier}` : sourceLabel(d.profit.supplierPriceSource),
    field: "Supplier price",
    value: d.profit.supplierPrice,
    display: money(d.profit.supplierPrice, d.currency),
    observedAt: d.profit.supplierPriceSource === "supplier_observation" ? (ev?.supplier?.observedAt ?? at) : at,
  });
  const saleProv: ProvenanceClass = d.profit.salePriceBasis === "observed_sold" ? "DIRECTLY_OBSERVED" : d.profit.salePriceBasis === "research_sold" ? "IMPORTED" : d.profit.salePriceBasis === "listing_asking" ? "DIRECTLY_OBSERVED" : d.profit.salePriceBasis === "target" ? "USER_SUPPLIED" : d.profit.salePriceBasis === "market_asking" ? mProv : "UNAVAILABLE";
  ids.salePrice = pool.addKnown({
    ...base,
    id: p("sale-price"),
    kind: "profit",
    provenance: saleProv,
    source: SALE_BASIS_LABEL[d.profit.salePriceBasis],
    field: "Expected selling price used for profit",
    value: d.profit.salePrice,
    display: money(d.profit.salePrice, d.currency),
    observedAt: at,
    note: d.profit.salePriceBasis === "observed_sold" ? "Median price buyers paid for eBay sales matched to this product (pages you captured)." : d.profit.salePriceBasis === "research_sold" ? "Average SOLD price from eBay Product Research you supplied." : d.profit.salePriceBasis === "target" ? "Your own target price." : "Asking prices — not sold prices.",
  });
  const calcNote = `Calculated by Arbitra from the supplier price (${money(d.profit.supplierPrice, d.currency)}) and selling price (${money(d.profit.salePrice, d.currency)}) with your fee settings.${d.profit.ownPostage === null ? " EXCLUDES your postage cost — it isn't set in Settings, so it isn't counted (not assumed free)." : ""}`;
  ids.netProfit = pool.addKnown({ ...base, id: p("net-profit"), kind: "profit", provenance: derived, source: "Profit Intelligence (calculation)", field: "Estimated net profit per sale", value: d.profit.netProfit, display: money(d.profit.netProfit, d.currency), observedAt: at, note: calcNote });
  ids.margin = pool.addKnown({ ...base, id: p("margin"), kind: "profit", provenance: derived, source: "Profit Intelligence (calculation)", field: "Estimated margin", value: d.profit.marginPct, display: pct(d.profit.marginPct), observedAt: at, note: calcNote });
  ids.riskAdjusted = pool.addKnown({ ...base, id: p("risk-adjusted"), kind: "profit", provenance: derived, source: "Profit Intelligence (calculation)", field: "Risk-adjusted profit per sale", value: d.profit.riskAdjusted, display: money(d.profit.riskAdjusted, d.currency), observedAt: at });
  ids.minViable = pool.addKnown({ ...base, id: p("min-viable"), kind: "profit", provenance: derived, source: "Profit Intelligence (calculation)", field: "Minimum viable selling price", value: d.profit.minViable, display: money(d.profit.minViable, d.currency), observedAt: at });

  // ---- captured eBay market (public pages the user captured; matched EXACT/STRONG only) ----
  const mk = ev?.market ?? null;
  if (mk) {
    const rs = mk.research ?? null;
    const sampleNote = "Public eBay pages you captured, matched to this exact product (similar items never count). A sample, not complete eBay sales data.";
    ids.marketSold = pool.addKnown({ ...base, id: p("market-sold"), kind: "analysis", provenance: "DIRECTLY_OBSERVED", source: "eBay sold results you captured (Browser Companion)", field: "Matched eBay sold results, last 30 days", value: mk.sales30, display: `${mk.sales30} matched sale${mk.sales30 === 1 ? "" : "s"}${mk.sellingNowPer30 !== null ? ` · ${mk.sellingNowAtLeast ? "at least " : "≈ "}${mk.sellingNowPer30} per 30 days` : ""}`, observedAt: mk.latestObservedAt ?? at, note: sampleNote });
    if (rs) {
      ids.marketActive = pool.addKnown({ ...base, id: p("market-active"), kind: "analysis", provenance: "DIRECTLY_OBSERVED", source: "eBay active listings you captured (Browser Companion)", field: "Current matched active listings (last 7 days)", value: rs.active.count, display: `${rs.active.count} listing${rs.active.count === 1 ? "" : "s"}${rs.coverage.knownSellers !== null ? ` · ${rs.coverage.unknownSellerListings ? "at least " : ""}${rs.coverage.knownSellers} visible seller${rs.coverage.knownSellers === 1 ? "" : "s"}` : ""}`, observedAt: rs.active.freshness.at ?? at, note: "Asking prices of current listings — competition, never sold prices. Listings without a visible seller aren't counted as extra sellers." });
      ids.marketFreshness = pool.addKnown({ ...base, id: p("market-freshness"), kind: "analysis", provenance: "DIRECTLY_OBSERVED", source: "Arbitra market research", field: "Market data freshness", value: rs.freshness.label, display: `${rs.freshness.label}${rs.freshness.at ? ` · captured ${day(rs.freshness.at)}` : ""}`, observedAt: rs.freshness.at ?? at, note: "LIVE = captured this research session · FRESH ≤ 24h · RECENT ≤ 7 days · STALE > 7 days." });
      ids.marketCoverage = pool.addKnown({ ...base, id: p("market-coverage"), kind: "analysis", provenance: "INFERRED", source: "Arbitra market research", field: "Market coverage", value: rs.coverage.description, display: rs.coverage.description, observedAt: rs.freshness.at ?? at, note: rs.observedSellThrough.percent !== null ? `${rs.observedSellThrough.label}: ${rs.observedSellThrough.percent}% — ${rs.observedSellThrough.explanation}` : "Observed sell-through needs more matched sold and current active evidence." });
    }
  }

  // ---- imported research (eBay Product Research, user supplied) ----
  if (ev?.research) {
    const r = ev.research;
    const rb = { ...base, kind: "research" as const, provenance: "IMPORTED" as const, source: `eBay Product Research (user supplied) — “${r.query}”`, observedAt: r.observedAt, confidence: r.confidence, recordId: r.id ?? null, href: "/data?tab=research" };
    ids.researchAvgSold = pool.addKnown({ ...rb, id: p("research-avg-sold"), field: "Average sold price", value: r.avgSoldPrice, display: money(r.avgSoldPrice, r.currency) });
    ids.researchSellThrough = pool.addKnown({ ...rb, id: p("research-sell-through"), field: "Sell-through", value: r.sellThroughPct, display: pct(r.sellThroughPct, 0) });
    ids.researchTotalSold = pool.addKnown({ ...rb, id: p("research-total-sold"), field: `Total sold${r.periodDays ? ` (${r.periodDays} days)` : ""}`, value: r.totalSold, display: num(r.totalSold), note: "As reported by eBay Product Research for your search query — may include similar items." });
    ids.researchSellers = pool.addKnown({ ...rb, id: p("research-sellers"), field: "Sellers for the query", value: r.sellerCount, display: num(r.sellerCount) });
    ids.researchTrend = pool.addKnown({ ...rb, id: p("research-trend"), field: "Research trend", value: r.trend, display: r.trend ?? "unavailable" });
  }
  // ---- supplier ----
  if (ev?.supplier) {
    const s = ev.supplier;
    const sb = { ...base, kind: "supplier" as const, provenance: (s.viaCompanion ? "DIRECTLY_OBSERVED" : "IMPORTED") as ProvenanceClass, source: `Supplier observation — ${s.supplier}${s.viaCompanion ? " (Browser Companion)" : ""}`, observedAt: s.observedAt, confidence: s.confidence, recordId: s.id ?? null, href: s.viaCompanion ? "/companion" : "/data?tab=supplier" };
    ids.supplierStock = pool.add({ ...sb, id: p("supplier-stock"), field: "Supplier stock", value: s.stockStatus === "unknown" ? null : s.stockStatus.replace(/_/g, " ") });
    ids.supplierDelivery = pool.addKnown({ ...sb, id: p("supplier-delivery"), field: "Supplier delivery (max days)", value: s.deliveryDaysMax, display: s.deliveryDaysMax === null ? "unavailable" : `${s.deliveryDaysMax} days` });
  }
  // ---- Google Trends (never sales) ----
  if (ev?.trend) {
    const t = ev.trend;
    ids.trend = pool.add({ ...base, id: p("trend"), kind: "trend", provenance: "IMPORTED", source: `Google Trends export — “${t.keyword}”${t.geo ? ` (${t.geo})` : ""}`, field: "Search interest direction (not sales)", value: t.direction === "insufficient" ? null : t.direction, display: `${t.direction}${t.changePct !== null ? ` (${t.changePct >= 0 ? "+" : ""}${t.changePct}%)` : ""}${t.latestValue !== null ? `, latest ${t.latestValue}/100` : ""}`, observedAt: t.observedAt, recordId: t.id ?? null, href: "/data?tab=trends", note: "Relative search interest only — never sales." });
  }
  // ---- own store ----
  if (ev?.ownSales) {
    const o = ev.ownSales;
    const ob = { ...base, kind: "own_sales" as const, provenance: "OWN_STORE_VERIFIED" as const, source: "Your Seller Hub orders (verified, historical)", observedAt: o.lastSaleAt, href: "/data?tab=sellerhub" };
    ids.ownUnits = pool.add({ ...ob, id: p("own-units"), field: `Units you sold (${day(o.firstSaleAt)} → ${day(o.lastSaleAt)})`, value: o.unitsTotal, display: num(o.unitsTotal) });
    ids.ownUnits30 = pool.addKnown({ ...ob, id: p("own-units30"), field: "Units you sold in the last 30 days of your data", value: o.units30, display: num(o.units30) });
  }
  if (d.ownListing) {
    const l = d.ownListing;
    const lb = { ...base, kind: "own_listing" as const, provenance: "OWN_STORE_VERIFIED" as const, source: "Your Seller Hub listing/traffic report", observedAt: l.observedAt, href: "/data?tab=sellerhub" };
    ids.ownConversion = pool.addKnown({ ...lb, id: p("own-conversion"), field: "Your sales conversion", value: l.salesConversionPct, display: pct(l.salesConversionPct, 2) });
    ids.ownCtr = pool.addKnown({ ...lb, id: p("own-ctr"), field: "Your click-through rate", value: l.clickThroughPct, display: pct(l.clickThroughPct, 2) });
    ids.ownViews = pool.addKnown({ ...lb, id: p("own-views"), field: "Your listing page views", value: l.pageViews, display: num(l.pageViews) });
  }
  // ---- Browser Companion: reviews, listings, indicators ----
  if (ev?.reviews) {
    const r = ev.reviews;
    const rb = { ...base, kind: "reviews" as const, provenance: "DIRECTLY_OBSERVED" as const, source: `Reviews seen on ${r.sourceDomain} (Browser Companion)`, observedAt: r.observedAt, href: "/companion" };
    ids.reviewRating = pool.addKnown({ ...rb, id: p("review-rating"), field: "Average rating", value: r.averageRating, display: r.averageRating === null ? "unavailable" : `${r.averageRating.toFixed(1)}★` });
    ids.reviewCount = pool.addKnown({ ...rb, id: p("review-count"), field: "Review count", value: r.reviewCount, display: num(r.reviewCount), note: "A review count is not a sales figure." });
    const themeProv: ProvenanceClass = r.themesOrigin === "observed" ? "DIRECTLY_OBSERVED" : r.themesOrigin === "user_supplied" ? "USER_SUPPLIED" : "INFERRED";
    const themeSrc = r.themesOrigin === "inferred" ? `Themes Arbitra derived from review excerpts you captured on ${r.sourceDomain}` : rb.source;
    if (r.recurringProblems.length) ids.reviewProblems = pool.add({ ...rb, id: p("review-problems"), provenance: themeProv, source: themeSrc, field: "Recurring problems in reviews", value: r.recurringProblems.slice(0, 4).join("; ") });
    if (r.complaints.length) ids.reviewComplaints = pool.add({ ...rb, id: p("review-complaints"), provenance: themeProv, source: themeSrc, field: "Complaints in reviews", value: r.complaints.slice(0, 4).join("; ") });
    if (r.positiveThemes.length) ids.reviewPositives = pool.add({ ...rb, id: p("review-positives"), provenance: themeProv, source: themeSrc, field: "What buyers like", value: r.positiveThemes.slice(0, 4).join("; ") });
  }
  if (ev?.listings) {
    const l = ev.listings;
    const lb = { ...base, kind: "listings" as const, provenance: "DIRECTLY_OBSERVED" as const, source: `${l.count} listing${l.count === 1 ? "" : "s"} you viewed (Browser Companion, 30 days)`, observedAt: l.latestObservedAt, href: "/companion", note: "Asking prices from listings you captured — a sample, not sold prices." };
    ids.listingsMedian = pool.addKnown({ ...lb, id: p("listings-median"), field: "Median asking price incl. postage (viewed listings)", value: l.medianTotalPrice, display: money(l.medianTotalPrice, l.currency) });
    ids.listingsLowest = pool.addKnown({ ...lb, id: p("listings-lowest"), field: "Lowest asking price (viewed listings)", value: l.lowestTotalPrice, display: money(l.lowestTotalPrice, l.currency) });
  }
  (ev?.indicators ?? []).slice(0, 4).forEach((i, n) => {
    ids.indicators.push(pool.add({ ...base, id: p(`indicator-${n}`), kind: "indicator", provenance: "DIRECTLY_OBSERVED", source: `Visible on ${i.sourceDomain} (Browser Companion)`, field: "Public page indicator (text only)", value: i.text, display: `“${i.text}”`, observedAt: i.observedAt, href: "/companion", note: "Kept as text — never converted into a sales figure." }));
  });

  // ---- seasonal timing (calendar + keyword relevance) ----
  if (d.seasonal?.best) {
    const b = d.seasonal.best;
    ids.seasonal = pool.add({ ...base, id: p("seasonal"), kind: "calendar", provenance: "INFERRED", source: "UK seasonal calendar + product keyword relevance (timing, not demand)", field: `Seasonal fit — ${b.name}`, value: `${b.phase}, late-entry risk ${b.lateEntryRisk.replace(/_/g, " ")}`, display: `${b.name}: ${b.phase} phase, selling ${day(b.sellingStart)} → ${day(b.sellingEnd)}, late-entry risk ${b.lateEntryRisk.replace(/_/g, " ")}`, observedAt: null, timeless: true, href: "/seasonal" });
  }
  // ---- product checks + classification concerns ----
  d.productRisks.forEach((r) => {
    ids.risks.push(pool.add({ ...base, id: p(`risk-${r.code}`), kind: "product_risk", provenance: "INFERRED", source: "Arbitra product checks (heuristics — not legal advice)", field: r.label, value: `severity ${r.severity}/3`, display: `${r.label} (severity ${r.severity}/3)`, observedAt: at, note: r.detail }));
  });
  d.classification?.concerns.forEach((c) => {
    ids.concerns.push(pool.add({ ...base, id: p(`concern-${c.code}`), kind: "concern", provenance: derived, source: "Arbitra Sell / Avoid concerns", field: c.title, value: `severity ${c.severity}/3 (${c.dimension})`, observedAt: at, note: c.detail }));
  });
  // ---- signals (from two stored observations) ----
  d.signals.slice(0, 40).forEach((s) => {
    ids.signals.push(pool.add({ ...base, id: `sig:${s.key}`, kind: "signal", provenance: s.isDemo ? "DEMO" : "INFERRED", source: "Signal detected by comparing two stored observations", field: s.title, value: s.severity, display: s.detail || s.title, observedAt: s.detectedAt, recordId: s.key }));
  });
  if (d.watched) ids.watched = pool.add({ ...base, id: p("watched"), kind: "watchlist", provenance: "USER_SUPPLIED", source: "Your watchlist", field: "On your watchlist", value: true, display: "yes", observedAt: null, timeless: true, href: "/watchlist" });
  if (d.captures.count) ids.captures = pool.add({ ...base, id: p("captures"), kind: "capture", provenance: "DIRECTLY_OBSERVED", source: "Browser Companion capture history", field: "Captures linked to this product", value: d.captures.count, display: num(d.captures.count), observedAt: d.captures.latestAt, href: "/companion" });
  if (d.history.count) ids.history = pool.add({ ...base, id: p("history"), kind: "observation", provenance: d.isDemo ? "DEMO" : "INFERRED", source: "Arbitra observation history (starts at your first analysis — never back-filled)", field: "Stored observations", value: d.history.count, display: `${d.history.count} since ${day(d.history.first)}`, observedAt: d.history.latest });
  d.history.changes.slice(0, 10).forEach((c, n) => {
    ids.changes.push(pool.add({ ...base, id: p(`change-${n}`), kind: "observation", provenance: d.isDemo ? "DEMO" : "INFERRED", source: "Two latest stored observations", field: c.label, value: c.after, display: `${fmtKind(c.before, c.kind, d.currency)} → ${fmtKind(c.after, c.kind, d.currency)}`, observedAt: d.history.latest }));
  });
  return ids;
}

export const SALE_BASIS_LABEL: Record<ProductDossier["profit"]["salePriceBasis"], string> = {
  observed_sold: "Median sold price of eBay sales matched to this product (captured)",
  research_sold: "eBay Product Research average sold price (user supplied)",
  market_asking: "Competitor median asking price (matched listings)",
  listing_asking: "Median asking price of listings you viewed (Browser Companion)",
  target: "Your target selling price",
  none: "No selling price available",
};

export function salesEvidenceText(s: SalesEvidence): string {
  switch (s) {
    case "real":
      return "reported sold history";
    case "own_sales":
      return "your own verified sales";
    case "research":
      return "eBay Product Research (user supplied)";
    case "observed":
      return "Arbitra's observed sold counters";
    case "estimated":
      return "labelled estimate (low confidence)";
    default:
      return "none";
  }
}

function fmtKind(v: number | null, kind: ScoreChangeLite["kind"], currency: string): string {
  if (v === null) return "unavailable";
  if (kind === "money") return money(v, currency);
  if (kind === "pct") return pct(v);
  if (kind === "score") return score(v);
  return num(v);
}
