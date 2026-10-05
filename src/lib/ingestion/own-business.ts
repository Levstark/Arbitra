import type { OwnSalesEvidence } from "@/lib/intelligence/evidence";
import type { AdStatRecord, OwnListingRecord, OwnSaleRecord } from "./types";

/**
 * Own Business Intelligence (section 4) — computed ONLY from the user's own Seller Hub reports.
 *
 * Everything here is OWN STORE VERIFIED DATA: it describes the user's own listings and sales,
 * never the wider market, and it is historical (as of the report dates), never live.
 * Profit is only calculated for lines whose unit cost is known; it is never guessed.
 */

export const OWN_STORE_LABEL = "OWN STORE VERIFIED DATA" as const;

export type OwnSale = Pick<OwnSaleRecord, "itemId" | "sku" | "title" | "quantity" | "unitPrice" | "postageCharged" | "totalPrice" | "ebayFees" | "adFees" | "soldViaPromoted" | "currency" | "saleDate">;
export type OwnListing = Pick<OwnListingRecord, "itemId" | "sku" | "title" | "price" | "currency" | "quantityAvailable" | "quantitySold" | "watchers" | "status" | "categoryName" | "impressions" | "pageViews" | "clickThroughPct" | "salesConversionPct" | "periodStart" | "periodEnd"> & { observedAt?: string };
export type OwnAdStat = Pick<AdStatRecord, "itemId" | "title" | "campaign" | "impressions" | "clicks" | "soldQuantity" | "salesAmount" | "adFees" | "currency">;

export interface OwnBusinessInput {
  sales: OwnSale[];
  listings: OwnListing[];
  ads: OwnAdStat[];
  /** Known unit costs (supplier price + supplier postage) keyed by item id or SKU. */
  unitCosts?: Map<string, number>;
  now: Date;
}

export interface OwnProductPerformance {
  key: string;
  itemId: string | null;
  sku: string | null;
  title: string;
  units: number;
  orders: number;
  revenue: number;
  avgPrice: number | null;
  firstSaleAt: string;
  lastSaleAt: string;
  /** Sold on two or more separate days. */
  repeat: boolean;
  unitCost: number | null;
  profit: number | null;
  pageViews: number | null;
  conversionPct: number | null;
  categoryName: string | null;
}

export interface OwnBusinessIntelligence {
  label: typeof OWN_STORE_LABEL;
  hasData: boolean;
  currency: string;
  period: { start: string; end: string } | null;
  stale: boolean;
  totals: {
    revenue: number;
    units: number;
    orders: number;
    avgSellingPrice: number | null;
    ebayFees: number | null;
    adFees: number | null;
    /** Profit over the lines whose unit cost is known (null when none are). */
    profit: number | null;
    marginPct: number | null;
    /** Share of revenue whose cost is known (0–100). */
    profitCoveragePct: number;
  };
  velocity: { windowEnd: string; units30: number; units7: number; perDay30: number } | null;
  conversion: { impressions: number | null; pageViews: number | null; clickThroughPct: number | null; salesConversionPct: number | null; listings: number } | null;
  ads: { adFees: number; attributedSales: number | null; acosPct: number | null; roas: number | null; clicks: number | null; impressions: number | null; soldQuantity: number | null; promotedUnits: number | null } | null;
  products: OwnProductPerformance[];
  repeatProducts: number;
  monthly: Array<{ month: string; units: number; revenue: number }>;
  categories: Array<{ category: string; units: number; revenue: number }>;
  notes: string[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const round1 = (n: number) => Math.round(n * 10) / 10;
const DAY = 86_400_000;

function lineRevenue(s: OwnSale): number | null {
  if (s.totalPrice !== null) return s.totalPrice;
  if (s.unitPrice !== null) return s.unitPrice * s.quantity + (s.postageCharged ?? 0);
  return null;
}

export function productKeyOf(s: { itemId: string | null; sku: string | null; title: string | null }): string {
  if (s.itemId) return `item:${s.itemId}`;
  if (s.sku) return `sku:${s.sku.toLowerCase()}`;
  return `title:${(s.title ?? "").toLowerCase().replace(/\s+/g, " ").trim()}`;
}

function majority(values: string[]): string {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "GBP";
}

function sumOrNull(values: Array<number | null>): number | null {
  const known = values.filter((v): v is number => v !== null);
  return known.length ? round2(known.reduce((a, b) => a + b, 0)) : null;
}

export function computeOwnBusiness(input: OwnBusinessInput): OwnBusinessIntelligence {
  const notes: string[] = [];
  const currency = majority([...input.sales.map((s) => s.currency), ...input.listings.map((l) => l.currency)]);
  const sales = input.sales.filter((s) => s.currency === currency);
  if (sales.length < input.sales.length) notes.push(`${input.sales.length - sales.length} sale line(s) in other currencies are excluded from the ${currency} totals`);
  const listings = input.listings.filter((l) => l.currency === currency || l.price === null);
  const ads = input.ads.filter((a) => a.currency === currency);

  // latest listing snapshot per item
  const latestListing = new Map<string, OwnListing>();
  for (const l of listings) {
    const prev = latestListing.get(l.itemId);
    if (!prev || (l.periodEnd ?? l.observedAt ?? "") >= (prev.periodEnd ?? prev.observedAt ?? "")) latestListing.set(l.itemId, l);
  }

  const empty = !sales.length && !listings.length && !ads.length;
  if (empty) {
    return {
      label: OWN_STORE_LABEL,
      hasData: false,
      currency,
      period: null,
      stale: false,
      totals: { revenue: 0, units: 0, orders: 0, avgSellingPrice: null, ebayFees: null, adFees: null, profit: null, marginPct: null, profitCoveragePct: 0 },
      velocity: null,
      conversion: null,
      ads: null,
      products: [],
      repeatProducts: 0,
      monthly: [],
      categories: [],
      notes: ["Import a Seller Hub orders report to see your own sales."],
    };
  }

  // ---- totals
  const revenues = sales.map(lineRevenue);
  const revenue = round2(revenues.reduce<number>((t, r) => t + (r ?? 0), 0));
  const units = sales.reduce((t, s) => t + s.quantity, 0);
  if (revenues.some((r) => r === null)) notes.push("Some sale lines have no price — they count towards units but not revenue");
  const pricedUnits = sales.filter((s, i) => revenues[i] !== null).reduce((t, s) => t + s.quantity, 0);
  const ebayFees = sumOrNull(sales.map((s) => (s.ebayFees === null ? null : Math.abs(s.ebayFees))));
  const lineAdFees = sumOrNull(sales.map((s) => (s.adFees === null ? null : Math.abs(s.adFees))));

  // ---- per product
  const byProduct = new Map<string, { sales: OwnSale[]; revenues: Array<number | null> }>();
  sales.forEach((s, i) => {
    const key = productKeyOf(s);
    const g = byProduct.get(key) ?? { sales: [], revenues: [] };
    g.sales.push(s);
    g.revenues.push(revenues[i]);
    byProduct.set(key, g);
  });
  let costedRevenue = 0;
  let profitSum = 0;
  let anyProfit = false;
  const products: OwnProductPerformance[] = [];
  for (const [key, g] of byProduct) {
    const first = g.sales[0];
    const u = g.sales.reduce((t, s) => t + s.quantity, 0);
    const rev = round2(g.revenues.reduce<number>((t, r) => t + (r ?? 0), 0));
    const pricedU = g.sales.filter((_, i) => g.revenues[i] !== null).reduce((t, s) => t + s.quantity, 0);
    const dates = g.sales.map((s) => s.saleDate).sort();
    const days = new Set(dates.map((d) => d.slice(0, 10)));
    const itemId = g.sales.find((s) => s.itemId)?.itemId ?? null;
    const sku = g.sales.find((s) => s.sku)?.sku ?? null;
    const unitCost = (itemId ? input.unitCosts?.get(itemId) : undefined) ?? (sku ? input.unitCosts?.get(sku) : undefined) ?? null;
    let profit: number | null = null;
    if (unitCost !== null && pricedU > 0) {
      const fees = g.sales.reduce((t, s) => t + Math.abs(s.ebayFees ?? 0) + Math.abs(s.adFees ?? 0), 0);
      profit = round2(rev - fees - unitCost * pricedU);
      costedRevenue += rev;
      profitSum += profit;
      anyProfit = true;
    }
    const listing = itemId ? latestListing.get(itemId) : undefined;
    products.push({
      key,
      itemId,
      sku,
      title: first.title,
      units: u,
      orders: g.sales.length,
      revenue: rev,
      avgPrice: pricedU ? round2(rev / pricedU) : null,
      firstSaleAt: dates[0],
      lastSaleAt: dates[dates.length - 1],
      repeat: days.size >= 2,
      unitCost,
      profit,
      pageViews: listing?.pageViews ?? null,
      conversionPct: listing?.salesConversionPct ?? null,
      categoryName: listing?.categoryName ?? null,
    });
  }
  products.sort((a, b) => b.revenue - a.revenue || b.units - a.units);
  if (!anyProfit && sales.length) notes.push("Profit needs your unit costs — capture the supplier price for a product (same SKU or item number) to calculate it");
  if (ebayFees === null && sales.length) notes.push("Your orders report doesn't include eBay fees — import the Seller Hub transaction report for exact fees");

  // ---- period & velocity (relative to the end of the imported data, never "now")
  const saleDates = sales.map((s) => s.saleDate).sort();
  const listingEnds = listings.map((l) => l.periodEnd).filter((x): x is string => Boolean(x)).sort();
  const listingStarts = listings.map((l) => l.periodStart).filter((x): x is string => Boolean(x)).sort();
  const start = [saleDates[0], listingStarts[0]].filter(Boolean).sort()[0];
  const end = [saleDates[saleDates.length - 1], listingEnds[listingEnds.length - 1]].filter(Boolean).sort().reverse()[0];
  const period = start && end ? { start, end } : null;
  const stale = period ? input.now.getTime() - Date.parse(period.end) > 30 * DAY : false;
  if (stale && period) notes.push(`Your latest imported data ends ${period.end.slice(0, 10)} — import a newer report for current figures`);
  let velocity: OwnBusinessIntelligence["velocity"] = null;
  if (saleDates.length) {
    const windowEnd = saleDates[saleDates.length - 1];
    const endMs = Date.parse(windowEnd);
    const u30 = sales.filter((s) => endMs - Date.parse(s.saleDate) < 30 * DAY).reduce((t, s) => t + s.quantity, 0);
    const u7 = sales.filter((s) => endMs - Date.parse(s.saleDate) < 7 * DAY).reduce((t, s) => t + s.quantity, 0);
    velocity = { windowEnd, units30: u30, units7: u7, perDay30: round2(u30 / 30) };
  }

  // ---- conversion (listings / traffic reports)
  let conversion: OwnBusinessIntelligence["conversion"] = null;
  const snaps = [...latestListing.values()];
  if (snaps.length) {
    const impressions = sumOrNull(snaps.map((l) => l.impressions));
    const pageViews = sumOrNull(snaps.map((l) => l.pageViews));
    const soldInPeriod = sumOrNull(snaps.map((l) => (l.pageViews !== null ? l.quantitySold : null)));
    const ctr = impressions && pageViews !== null ? round2((pageViews / impressions) * 100) : null;
    const conv = pageViews && soldInPeriod !== null ? round2((soldInPeriod / pageViews) * 100) : null;
    conversion = { impressions, pageViews, clickThroughPct: ctr, salesConversionPct: conv, listings: snaps.length };
  }

  // ---- advertising efficiency
  let adsOut: OwnBusinessIntelligence["ads"] = null;
  const adFeesFromAds = sumOrNull(ads.map((a) => (a.adFees === null ? null : Math.abs(a.adFees))));
  const totalAdFees = adFeesFromAds ?? lineAdFees;
  if (totalAdFees !== null) {
    const attributed = sumOrNull(ads.map((a) => a.salesAmount));
    const promotedUnits = sales.some((s) => s.soldViaPromoted !== null) ? sales.filter((s) => s.soldViaPromoted).reduce((t, s) => t + s.quantity, 0) : null;
    adsOut = {
      adFees: totalAdFees,
      attributedSales: attributed,
      acosPct: attributed ? round1((totalAdFees / attributed) * 100) : null,
      roas: attributed && totalAdFees > 0 ? round2(attributed / totalAdFees) : null,
      clicks: sumOrNull(ads.map((a) => a.clicks)),
      impressions: sumOrNull(ads.map((a) => a.impressions)),
      soldQuantity: sumOrNull(ads.map((a) => a.soldQuantity)),
      promotedUnits,
    };
    if (attributed === null) notes.push("Import the Seller Hub advertising (marketing) report to measure ad efficiency (ACoS / ROAS)");
  }

  // ---- seasonal (monthly) and category performance
  const monthly = new Map<string, { units: number; revenue: number }>();
  sales.forEach((s, i) => {
    const m = s.saleDate.slice(0, 7);
    const v = monthly.get(m) ?? { units: 0, revenue: 0 };
    v.units += s.quantity;
    v.revenue = round2(v.revenue + (revenues[i] ?? 0));
    monthly.set(m, v);
  });
  const categories = new Map<string, { units: number; revenue: number }>();
  for (const p of products) {
    const c = p.categoryName ?? "Uncategorised";
    const v = categories.get(c) ?? { units: 0, revenue: 0 };
    v.units += p.units;
    v.revenue = round2(v.revenue + p.revenue);
    categories.set(c, v);
  }

  return {
    label: OWN_STORE_LABEL,
    hasData: true,
    currency,
    period,
    stale,
    totals: {
      revenue,
      units,
      orders: sales.length,
      avgSellingPrice: pricedUnits ? round2(revenue / pricedUnits) : null,
      ebayFees,
      adFees: totalAdFees,
      profit: anyProfit ? round2(profitSum) : null,
      marginPct: anyProfit && costedRevenue > 0 ? round1((profitSum / costedRevenue) * 100) : null,
      profitCoveragePct: revenue > 0 ? Math.round((costedRevenue / revenue) * 100) : 0,
    },
    velocity,
    conversion,
    ads: adsOut,
    products,
    repeatProducts: products.filter((p) => p.repeat).length,
    monthly: [...monthly.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([month, v]) => ({ month, ...v })),
    categories: [...categories.entries()].sort((a, b) => b[1].revenue - a[1].revenue).map(([category, v]) => ({ category, ...v })),
    notes,
  };
}

/**
 * Own-sales evidence for one product (matched by item id or SKU). The 30-day window ends at the
 * last sale in the imported data — it is historical. Returns null when nothing matches.
 */
export function ownSalesEvidenceFor(match: { itemIds: string[]; skus: string[] }, sales: OwnSale[], now: Date): OwnSalesEvidence | null {
  const ids = new Set(match.itemIds.filter(Boolean));
  const skus = new Set(match.skus.filter(Boolean).map((s) => s.toLowerCase()));
  const mine = sales.filter((s) => (s.itemId && ids.has(s.itemId)) || (s.sku && skus.has(s.sku.toLowerCase())));
  if (!mine.length) return null;
  const currency = majority(mine.map((s) => s.currency));
  const same = mine.filter((s) => s.currency === currency);
  const dates = same.map((s) => s.saleDate).sort();
  const last = dates[dates.length - 1];
  const lastMs = Date.parse(last);
  // Stale beyond 45 days: no 30-day rate (we don't pretend old sales are current).
  const coversRecent = now.getTime() - lastMs <= 45 * DAY;
  const units30 = coversRecent ? same.filter((s) => lastMs - Date.parse(s.saleDate) < 30 * DAY).reduce((t, s) => t + s.quantity, 0) : null;
  const revs = same.map(lineRevenue);
  const pricedUnits = same.filter((_, i) => revs[i] !== null).reduce((t, s) => t + s.quantity, 0);
  const revenueTotal = sumOrNull(revs);
  return {
    units30,
    unitsTotal: same.reduce((t, s) => t + s.quantity, 0),
    revenueTotal,
    avgPrice: revenueTotal !== null && pricedUnits ? round2(revenueTotal / pricedUnits) : null,
    firstSaleAt: dates[0],
    lastSaleAt: last,
    currency,
  };
}
