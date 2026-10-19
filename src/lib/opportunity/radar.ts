import type { Decision, EvidenceStrength } from "@/lib/analyst/decision";
import { calculateProfit } from "@/lib/domain/profit";
import type { FeeSettings } from "@/lib/domain/settings";
import { detectProductRisks } from "@/lib/intelligence/product-risk";
import type { IdentitySubject } from "@/lib/market/identity";
import { ebaySearchLinks, marketQuery } from "@/lib/market/search-links";
import { DEMAND_LABELS, DEMAND_ORDER, type CompetitionLevel, type DemandLevel } from "@/lib/market/types";
import { thresholds, levelFor } from "@/lib/market/velocity";
import { clusterByIdentity } from "./cluster";
import { LABEL_DECISION, OPPORTUNITY_ORDER, type OpportunityLabel, type SourceKind } from "./labels";
export { LABEL_DECISION, OPPORTUNITY_LABELS, OPPORTUNITY_ORDER, OPPORTUNITY_TONE, SOURCE_KIND_LABELS, type OpportunityLabel, type SourceKind } from "./labels";

/**
 * OPPORTUNITY RADAR — "what should I sell?" from the evidence the user already has (pure).
 *
 *   discover  every source becomes a raw candidate: your products, products grouped from eBay
 *             searches you captured, a seller's pages, supplier pages, Product Research rows,
 *             single eBay listings
 *   dedupe    the same product seen in several places becomes ONE candidate (identity keys, then
 *             EXACT/STRONG identity matches — never variants, packs or accessories)
 *   research  each candidate gets its best demand evidence, typical SOLD price, supplier price,
 *             profit (fees from Settings; missing postage stays missing), risks
 *   classify  STRONG OPPORTUNITY / PROMISING / WATCH / NEEDS RESEARCH / REJECTED, each tied to the
 *             one decision vocabulary (SELL / WATCH / WATCH / RESEARCH REQUIRED / AVOID)
 *   filter    rejected candidates leave the list (with their reason); one-off listings with no
 *             sales and no supplier are counted, not shown
 *   rank      label, then evidence scope, demand, recent sales, profit, freshness
 *   explain   at most three plain reasons and ONE next step
 *
 * Honesty rules: only YOUR products can be a STRONG OPPORTUNITY (their full decision engine has
 * run). A candidate grouped from a wider search or one seller's pages is at most PROMISING until
 * it is researched as a product. Search-level research is never this exact product's demand.
 * Unknown is never zero; asking prices never stand in for sold prices.
 */

/**
 * How directly the demand evidence describes THIS product:
 *   product_search  the product's own eBay sold/active research (your product)
 *   broad_search    its matched rows inside a wider eBay search you captured
 *   one_seller      one seller's sales of it (not the whole market)
 *   search_level    a Product Research search total (not this exact product)
 */
export type DemandScope = "product_search" | "broad_search" | "one_seller" | "search_level";
const SCOPE_RANK: Record<DemandScope, number> = { product_search: 4, broad_search: 3, one_seller: 2, search_level: 1 };

export interface CandidateEvidence {
  kind: SourceKind;
  /** Stable reference of the source (product id, snapshot ids, observation id …). */
  ref: string;
  label: string;
  observedAt: string | null;
  /** Snapshot ids behind a grouped eBay candidate (reused when it becomes a product). */
  snapshotIds?: string[];
  /** Supplier observation id behind a supplier candidate. */
  supplierObservationId?: string;
}

export interface CandidateDemand {
  scope: DemandScope;
  level: DemandLevel | null;
  atLeast: boolean;
  /** Dated sales in the last 30 days (search_level: the search's rate per 30 days). */
  soldIn30: number | null;
  soldObserved: number | null;
  lastSoldAt: string | null;
  /** one_seller: whose sales these are. search_level: the search. */
  context?: string | null;
}

export interface CandidateSupplier {
  name: string;
  price: number | null;
  postage: number | null;
  currency: string;
  url: string | null;
  ref: string | null;
  stock: "in_stock" | "low_stock" | "out_of_stock" | "unknown";
  observedAt: string | null;
  /** Seen on a list page (search / Best Sellers): price only — the product page has delivery and stock. */
  fromList?: boolean;
}

/** The authoritative product decision for one of YOUR products (same engine as its product page). */
export interface ProductVerdict {
  decision: Decision;
  strength: EvidenceStrength;
  opportunity: number | null;
  netProfit: number | null;
  marginPct: number | null;
  excludesPostage: boolean;
  meetsMinimums: boolean | null;
  salePrice: number | null;
  salePriceIsSold: boolean;
  missing: string[];
}

export interface RawCandidate {
  title: string;
  brand?: string | null;
  model?: string | null;
  gtin?: string | null;
  asin?: string | null;
  mpn?: string | null;
  category?: string | null;
  imageUrl?: string | null;
  /** Exact identity keys (product:, asin:, gtin:, bm:, item:). */
  keys: string[];
  productId?: string | null;
  isDemo?: boolean;
  source: CandidateEvidence;
  product?: ProductVerdict | null;
  demand?: CandidateDemand | null;
  /** Typical SOLD price (buyer-paid when shown), never an asking price. */
  soldPrice?: { value: number; includesPostage: boolean } | null;
  askingPrice?: number | null;
  competition?: { level: CompetitionLevel | null; listings: number | null; sellers: number | null } | null;
  supplier?: CandidateSupplier | null;
  /** The supplier's own list signal (rank, badge, "bought in past month") — context, never eBay demand. */
  supplierSignal?: { text: string; rank: number | null } | null;
}

export interface CandidateProfit {
  net: number;
  marginPct: number;
  salePrice: number;
  supplierPrice: number;
  /** True when your postage cost isn't set: profit is BEFORE postage. */
  excludesPostage: boolean;
  /** True when the supplier's delivery charge wasn't shown: profit is BEFORE supplier delivery (never as if free). */
  excludesSupplierDelivery: boolean;
  meetsMinimums: boolean;
}

export interface NextStep {
  kind: "OPEN_PRODUCT" | "RESEARCH_PRODUCT" | "RESTORE";
  label: string;
  href?: string;
}

export interface RadarCandidate {
  monitoring?: "GAINING MOMENTUM" | "LOSING MOMENTUM" | "NEW OPPORTUNITY" | null;
  id: string;
  keys: string[];
  title: string;
  brand: string | null;
  model: string | null;
  gtin: string | null;
  asin: string | null;
  imageUrl: string | null;
  category: string | null;
  productId: string | null;
  href: string | null;
  isDemo: boolean;
  sources: CandidateEvidence[];
  demand: CandidateDemand | null;
  soldPrice: { value: number; includesPostage: boolean } | null;
  askingPrice: number | null;
  supplier: CandidateSupplier | null;
  competition: { level: CompetitionLevel | null; listings: number | null; sellers: number | null } | null;
  profit: CandidateProfit | null;
  product: ProductVerdict | null;
  risks: string[];
  label: OpportunityLabel;
  decision: Decision;
  why: string[];
  next: NextStep;
  /** Research links for a candidate that isn't a product yet (opened by the user). */
  links: { ebaySold: string; ebayActive: string; amazonSearch: string } | null;
  query: string;
  rejectedReason: string | null;
  userRejected: boolean;
  latestAt: string | null;
  supplierSignal: { text: string; rank: number | null } | null;
}

export interface RadarSettings {
  fees: FeeSettings;
  minProfit: number;
  minMarginPct: number;
  strongSales30: number;
  currency: string;
}

export interface RadarInput {
  candidates: RawCandidate[];
  settings: RadarSettings;
  /** Identity keys the user rejected → reason. */
  rejected: Map<string, string | null>;
  now: Date;
}

export interface RadarResult {
  candidates: RadarCandidate[];
  rejected: RadarCandidate[];
  counts: Record<OpportunityLabel, number>;
  sources: Record<SourceKind, number>;
  /** One-off listings / supplier-less rows with no sales that were left out. */
  weakHidden: number;
  generatedAt: string;
  limitations: string[];
}

const money = (n: number, currency: string) => new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(n);
const demandRank = (l: DemandLevel | null | undefined) => (l ? DEMAND_ORDER.indexOf(l) : -1);
const latest = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);
const AMAZON_SEARCH = (q: string) => `https://www.amazon.co.uk/s?k=${encodeURIComponent(q).replace(/%20/g, "+")}`;

function subjectOf(c: RawCandidate): IdentitySubject {
  return { title: c.title, brand: c.brand ?? null, model: c.model ?? null, gtin: c.gtin ?? null, mpn: c.mpn ?? null, asin: c.asin ?? null, category: c.category ?? null };
}

/** Prefer stronger-scoped demand, then more recent sales. */
function betterDemand(a: CandidateDemand | null, b: CandidateDemand | null | undefined): CandidateDemand | null {
  if (!b) return a;
  if (!a) return b;
  const r = SCOPE_RANK[b.scope] - SCOPE_RANK[a.scope];
  if (r !== 0) return r > 0 ? b : a;
  return (b.soldIn30 ?? -1) > (a.soldIn30 ?? -1) ? b : a;
}

/** The supplier offer to use: a priced, not out-of-stock offer first, then the most recent. */
function betterSupplier(a: CandidateSupplier | null, b: CandidateSupplier | null | undefined): CandidateSupplier | null {
  if (!b) return a;
  if (!a) return b;
  const usable = (s: CandidateSupplier) => (s.price !== null && s.stock !== "out_of_stock" ? 1 : 0);
  if (usable(a) !== usable(b)) return usable(b) > usable(a) ? b : a;
  // a product page you captured (delivery, stock) beats a list tile showing only the price
  if (Boolean(a.fromList) !== Boolean(b.fromList)) return a.fromList ? b : a;
  return (b.observedAt ?? "") > (a.observedAt ?? "") ? b : a;
}

function profitFor(salePrice: number, supplier: CandidateSupplier, s: RadarSettings): CandidateProfit | null {
  if (supplier.price === null) return null;
  const postage = s.fees.postageCostPerOrder;
  const r = calculateProfit({
    supplierPrice: supplier.price,
    supplierShipping: supplier.postage ?? 0,
    salePrice,
    postageCharged: 0,
    shippingCost: postage ?? 0,
    otherCosts: s.fees.otherCostsPerOrder,
    fees: s.fees,
  });
  const net = Math.round(r.profit * 100) / 100;
  const marginPct = Math.round(r.marginPct * 10) / 10;
  return { net, marginPct, salePrice, supplierPrice: supplier.price, excludesPostage: postage === null, excludesSupplierDelivery: supplier.postage === null, meetsMinimums: net >= s.minProfit && marginPct >= s.minMarginPct };
}

/** " before supplier delivery and your postage" — what the estimate leaves out (never treated as free). */
function beforeText(p: Pick<CandidateProfit, "excludesPostage" | "excludesSupplierDelivery">): string {
  const parts = [p.excludesSupplierDelivery ? "supplier delivery" : null, p.excludesPostage ? "your postage" : null].filter(Boolean);
  return parts.length ? ` before ${parts.join(" and ")}` : "";
}

function riskTitles(c: { title: string; brand: string | null; category: string | null }): { titles: string[]; serious: string | null } {
  const findings = detectProductRisks({ facts: { title: c.title, brand: c.brand, category: c.category, specs: {}, features: [] } });
  const titles = findings.filter((f) => f.severity >= 2).map((f) => f.title);
  // a brand we couldn't read is UNKNOWN, not "unbranded": the protected-brand finding is a check, not a rejection
  const serious = findings.find((f) => f.severity >= 3 && !(f.code === "IP_VERO" && !c.brand))?.title ?? null;
  return { titles: [...new Set(titles)].slice(0, 3), serious };
}

function demandLine(d: CandidateDemand | null): string | null {
  if (!d) return null;
  const n = d.soldIn30 ?? 0;
  const lvl = d.level ? DEMAND_LABELS[d.level].toLowerCase() : null;
  switch (d.scope) {
    case "product_search":
      return d.soldIn30 !== null ? `${d.atLeast ? "At least " : ""}${n} matched eBay sale${n === 1 ? "" : "s"} in the last 30 days${lvl ? ` — ${lvl} demand` : ""}.` : null;
    case "broad_search":
      return (d.soldObserved ?? 0) > 0
        ? `Arbitra saw ${d.atLeast ? "at least " : ""}${n} sale${n === 1 ? "" : "s"} of this exact item in the last 30 days in an eBay search you captured${lvl ? ` (${lvl})` : ""}.`
        : "Listed in an eBay search you captured, but no dated sales of it were seen.";
    case "one_seller":
      return `${d.context ?? "One seller"} sold it ${n} time${n === 1 ? "" : "s"} in the last 30 days — one seller's sales, not the whole market.`;
    case "search_level":
      return `Product Research shows about ${n} sales a month for the search “${d.context ?? ""}” — not this exact product.`;
  }
}

export function buildRadar(input: RadarInput): RadarResult {
  const s = input.settings;
  // Your products first: they anchor the clusters and two of them never merge.
  const ordered = [...input.candidates].sort((a, b) => Number(Boolean(b.productId)) - Number(Boolean(a.productId)));
  const clusters = clusterByIdentity(ordered, (c) => ({ subject: subjectOf(c), keys: c.keys }), {
    canJoin: (item, cluster) => !(item.productId && cluster.items.some((x) => x.productId && x.productId !== item.productId)),
  });

  const sources: Record<SourceKind, number> = { product: 0, ebay_search: 0, ebay_seller: 0, supplier: 0, research: 0, ebay_listing: 0 };
  for (const c of input.candidates) sources[c.source.kind]++;

  let weakHidden = 0;
  const all: RadarCandidate[] = [];
  for (const cl of clusters) {
    const items = cl.items;
    const prod = items.find((x) => x.productId) ?? null;
    const first = prod ?? items[0];
    const keys = [...cl.keys].slice(0, 80);
    let demand: CandidateDemand | null = null;
    let supplier: CandidateSupplier | null = null;
    let soldPrice: RadarCandidate["soldPrice"] = null;
    let askingPrice: number | null = null;
    let competition: RadarCandidate["competition"] = null;
    let latestAt: string | null = null;
    let supplierSignal: RadarCandidate["supplierSignal"] = null;
    const pick = <K extends "brand" | "model" | "gtin" | "asin" | "category" | "imageUrl" | "mpn">(k: K) => (prod?.[k] ?? items.find((x) => x[k])?.[k] ?? null) as string | null;
    for (const x of items) {
      demand = betterDemand(demand, x.demand);
      supplier = betterSupplier(supplier, x.supplier);
      // the sold price from the strongest-scoped demand source wins; never from a search-level total
      if (x.soldPrice && (!soldPrice || (x.demand && demand === x.demand))) soldPrice = x.soldPrice;
      if (x.askingPrice !== null && x.askingPrice !== undefined && askingPrice === null) askingPrice = x.askingPrice;
      if (x.competition && (!competition || x.source.kind === "product")) competition = x.competition;
      latestAt = latest(latestAt, x.source.observedAt);
      if (x.supplierSignal && (!supplierSignal || (x.supplierSignal.rank ?? Infinity) < (supplierSignal.rank ?? Infinity))) supplierSignal = x.supplierSignal;
    }
    if (prod?.soldPrice) soldPrice = prod.soldPrice;

    // your product's title, else the supplier's own title (the real product name), else the clearest eBay title
    const title = prod?.title ?? items.find((x) => x.source.kind === "supplier")?.title ?? cl.rep.title ?? first.title;
    const brand = pick("brand");
    const category = pick("category");
    const query = marketQuery({ title, brand, model: pick("model"), gtin: pick("gtin"), mpn: pick("mpn") }) || title;
    const verdict = prod?.product ?? null;
    const risk = riskTitles({ title, brand, category });
    const profit = !verdict && soldPrice && supplier ? profitFor(soldPrice.value, supplier, s) : null;

    // ---- user choice
    const rejectedKey = keys.find((k) => input.rejected.has(k));
    const userRejected = rejectedKey !== undefined;

    // ---- classify
    let label: OpportunityLabel;
    let rejectedReason: string | null = null;
    if (userRejected) {
      label = "REJECTED";
      rejectedReason = input.rejected.get(rejectedKey!) || "You marked it not interested.";
    } else if (verdict) {
      const level = demand?.level ?? null;
      label = verdict.decision === "SELL" ? "STRONG_OPPORTUNITY" : verdict.decision === "AVOID" ? "REJECTED" : verdict.decision === "RESEARCH_REQUIRED" ? "NEEDS_RESEARCH" : demandRank(level) >= demandRank("MODERATE") ? "PROMISING" : "WATCH";
      if (label === "REJECTED") rejectedReason = "Arbitra's decision for this product is AVOID.";
    } else if (risk.serious) {
      label = "REJECTED";
      rejectedReason = `${risk.serious} — check before considering it.`;
    } else if (profit && soldPrice?.includesPostage && profit.net < 0) {
      // only when buyers' postage is in the sold price: otherwise revenue may be higher than shown
      label = "REJECTED";
      rejectedReason = `Loses about ${money(Math.abs(profit.net), supplier!.currency)} per sale at the typical sold price${profit.excludesPostage || profit.excludesSupplierDelivery ? `, even${beforeText(profit)}` : ""}.`;
    } else if (profit && soldPrice?.includesPostage && !profit.meetsMinimums) {
      // below your minimums even before your own postage — adding postage only lowers it
      label = "REJECTED";
      rejectedReason = `About ${money(profit.net, supplier!.currency)} profit${beforeText(profit)} — below your minimums (${money(s.minProfit, supplier!.currency)}, ${s.minMarginPct}%).`;
    } else if (demand && (demand.scope === "broad_search" || demand.scope === "one_seller") && (demand.soldObserved ?? 0) > 0) {
      label = demandRank(demand.level) >= demandRank("MODERATE") ? "PROMISING" : "WATCH";
    } else {
      label = "NEEDS_RESEARCH";
    }

    // ---- filter weak noise: an eBay-only item seen once (at most one sale, at most one listing), no supplier, not yours, not chosen
    const oneOff = (demand?.soldObserved ?? 0) <= 1 && (competition?.listings ?? 1) <= 1;
    if (!prod && !userRejected && !supplier && oneOff && items.every((x) => x.source.kind === "ebay_search" || x.source.kind === "ebay_seller")) {
      weakHidden++;
      continue;
    }

    // ---- explain (≤ 3)
    const why: string[] = [];
    if (verdict) {
      const dl = demandLine(demand);
      if (dl) why.push(dl);
      if (verdict.netProfit !== null) why.push(`About ${money(verdict.netProfit, s.currency)} profit per sale${verdict.excludesPostage ? " before your postage" : ""}${verdict.meetsMinimums === false ? " — below your minimums" : ""}.`);
      else if (verdict.missing.length) why.push(`Still needed: ${verdict.missing.slice(0, 2).join(", ").toLowerCase()}.`);
    } else {
      const dl = demandLine(demand);
      why.push(dl ?? "No dated eBay sales captured for it yet.");
      if (profit) why.push(`Typical sold price ${money(profit.salePrice, supplier!.currency)}${soldPrice?.includesPostage ? "" : " (item price — buyers' postage not shown)"}, supplier ${money(profit.supplierPrice, supplier!.currency)} → about ${money(profit.net, supplier!.currency)} profit${beforeText(profit)}.`);
      else if (soldPrice && !supplier) why.push(`Typical sold price ${money(soldPrice.value, s.currency)} — supplier price not captured yet.`);
      else if (supplier?.price !== null && supplier?.price !== undefined && !soldPrice) why.push(`${supplier.name} sells it for ${money(supplier.price, supplier.currency)} — eBay sold price not captured yet.`);
      if (supplierSignal && why.length < 3) why.push(`${supplier?.name ?? "Supplier"}: ${supplierSignal.text} — their own signal, not eBay sales.`);
    }
    if (rejectedReason && why.length < 3) why.push(rejectedReason);
    else if (risk.titles.length && why.length < 3) why.push(`Check: ${risk.titles.join(", ").toLowerCase()}.`);
    else if (competition?.listings && why.length < 3) why.push(`${competition.listings} current listing${competition.listings === 1 ? "" : "s"}${competition.sellers ? ` from at least ${competition.sellers} seller${competition.sellers === 1 ? "" : "s"}` : ""}.`);

    const next: NextStep = userRejected
      ? { kind: "RESTORE", label: "Restore" }
      : prod
        ? { kind: "OPEN_PRODUCT", label: "Open product", href: `/products/${prod.productId}` }
        : { kind: "RESEARCH_PRODUCT", label: "Research this product" };

    const id = prod ? `product:${prod.productId}` : keys.find((k) => k.startsWith("asin:")) ?? keys.find((k) => k.startsWith("gtin:")) ?? keys.find((k) => k.startsWith("bm:")) ?? keys[0] ?? `t:${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 80)}`;
    all.push({
      id,
      keys: keys.length ? keys : [id],
      title,
      brand,
      model: pick("model"),
      gtin: pick("gtin"),
      asin: pick("asin"),
      imageUrl: pick("imageUrl"),
      category,
      productId: prod?.productId ?? null,
      href: prod ? `/products/${prod.productId}` : null,
      isDemo: items.some((x) => x.isDemo),
      sources: items.map((x) => x.source),
      demand,
      soldPrice,
      askingPrice,
      supplier,
      competition,
      profit,
      product: verdict,
      risks: risk.titles,
      label,
      decision: LABEL_DECISION[label],
      why: why.slice(0, 3),
      next,
      links: prod ? null : { ebaySold: ebaySearchLinks(query).sold, ebayActive: ebaySearchLinks(query).active, amazonSearch: AMAZON_SEARCH(query) },
      query,
      rejectedReason,
      userRejected,
      latestAt,
      supplierSignal,
    });
  }

  const rank = (a: RadarCandidate, b: RadarCandidate) =>
    OPPORTUNITY_ORDER.indexOf(a.label) - OPPORTUNITY_ORDER.indexOf(b.label) ||
    (b.demand ? SCOPE_RANK[b.demand.scope] : 0) - (a.demand ? SCOPE_RANK[a.demand.scope] : 0) ||
    demandRank(b.demand?.level) - demandRank(a.demand?.level) ||
    (b.demand?.soldIn30 ?? -1) - (a.demand?.soldIn30 ?? -1) ||
    (b.product?.netProfit ?? b.profit?.net ?? -Infinity) - (a.product?.netProfit ?? a.profit?.net ?? -Infinity) ||
    (a.supplierSignal?.rank ?? Infinity) - (b.supplierSignal?.rank ?? Infinity) ||
    (b.latestAt ?? "").localeCompare(a.latestAt ?? "") ||
    a.title.localeCompare(b.title);
  all.sort(rank);

  const counts: Record<OpportunityLabel, number> = { STRONG_OPPORTUNITY: 0, PROMISING: 0, WATCH: 0, NEEDS_RESEARCH: 0, REJECTED: 0 };
  for (const c of all) counts[c.label]++;
  const limitations = [
    "Built only from evidence you captured or imported — Arbitra never crawls marketplaces in the background.",
    "Only your researched products can be a STRONG OPPORTUNITY; anything grouped from a wider search or one seller's pages stays at most PROMISING until you research it.",
    "eBay shows about 90 days of sold results; a listing's “N sold” is a lifetime counter and is never counted as dated sales.",
  ];
  return {
    candidates: all.filter((c) => c.label !== "REJECTED"),
    rejected: all.filter((c) => c.label === "REJECTED"),
    counts,
    sources,
    weakHidden,
    generatedAt: input.now.toISOString(),
    limitations,
  };
}

/** Demand level for a search-level rate (Product Research): same thresholds as the market engine. */
export function searchLevelDemand(ratePer30: number, strongSales30: number): DemandLevel {
  return levelFor(ratePer30, thresholds(strongSales30));
}
