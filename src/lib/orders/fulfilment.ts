import { calculateProfit } from "@/lib/domain/profit";
import type { FeeSettings } from "@/lib/domain/settings";

/**
 * ORDER → SOURCE → AVAILABILITY → ECONOMICS → FULFILMENT (Checkpoint J). Pure.
 *
 * Orders come only from the user's own Seller Hub orders report (buyer details are stripped on
 * the user's device before import). For each order line Arbitra shows the sources it holds for
 * the linked product, whether each may be used, their stock and freshness, the order's economics
 * (actual revenue and fees from the report; costs labelled as estimates until the user enters the
 * real supplier cost) and a checklist. It never places a supplier order: there is no authorised
 * supplier integration, and no checkout automation is built.
 *
 * eBay UK allows dropshipping only from a WHOLESALE supplier; listing an item and then buying it
 * from another retailer or marketplace (including having it shipped straight to the buyer) is not
 * allowed (ebay.co.uk/help, "Drop shipping", id=4176). Retail sources are therefore shown as
 * reference prices only and can't be recorded as the supplier for an order.
 */

export type FulfilmentState = "new" | "ordered" | "dispatched" | "delivered" | "issue" | "cancelled";
export type FulfilmentMethod = "own_stock" | "supplier_to_buyer" | "supplier_to_me";
export const STATE_LABEL: Record<FulfilmentState, string> = { new: "NEW — NOT FULFILLED", ordered: "ORDERED FROM SUPPLIER", dispatched: "DISPATCHED", delivered: "DELIVERED", issue: "ISSUE", cancelled: "CANCELLED" };
export const METHOD_LABEL: Record<FulfilmentMethod, string> = { own_stock: "From my own stock", supplier_to_buyer: "Wholesale supplier ships to the buyer", supplier_to_me: "Wholesale supplier ships to me, I ship to the buyer" };
export const SUPPLIER_INTEGRATION = "SUPPLIER ORDERING: NO AUTHORISED SUPPLIER INTEGRATION — Arbitra prepares the order; you place it on the supplier's own site or account. No checkout automation.";
export const RETAIL_POLICY = "eBay doesn't allow fulfilling an order by buying the item from another retailer or marketplace (including having it shipped straight to your buyer). Use a wholesale supplier or your own stock.";

const NEXT: Record<FulfilmentState, FulfilmentState[]> = {
  new: ["ordered", "dispatched", "issue", "cancelled"],
  ordered: ["dispatched", "issue", "cancelled"],
  dispatched: ["delivered", "issue"],
  delivered: ["issue"],
  issue: ["ordered", "dispatched", "delivered", "cancelled"],
  cancelled: ["new"],
};
export const nextStates = (s: FulfilmentState) => NEXT[s];

export interface OrderLine {
  id: string;
  saleDate: string;
  orderRef: string | null;
  itemId: string | null;
  sku: string | null;
  title: string;
  quantity: number;
  unitPrice: number | null;
  postageCharged: number | null;
  totalPrice: number | null;
  ebayFees: number | null;
  adFees: number | null;
  currency: string;
  productId: string | null;
  dispatchedAt: string | null;
}

export interface FulfilmentRecord {
  state: FulfilmentState;
  method: FulfilmentMethod | null;
  supplier: string | null;
  supplierRef: string | null;
  /** What the user actually paid the supplier for this line (total), when they entered it. */
  supplierCost: number | null;
  updatedAt: string;
}

export type SourceKind = "wholesale" | "retail" | "unknown";

export interface SourceOption {
  supplier: string;
  title: string;
  url: string | null;
  supplierType: string | null;
  /** Supplier said it ships to your customers (true/false) or didn't say (null). */
  dropship: boolean | null;
  stock: "in_stock" | "low_stock" | "out_of_stock" | "unknown";
  observedAt: string;
  unitPrice: number | null;
  /** Supplier delivery charge (null = not shown — never treated as free). */
  delivery: number | null;
  deliveryDaysMax: number | null;
  match: "IDENTICAL" | "LIKELY_SAME" | "PRODUCT SOURCE PAGE";
}

const RETAIL_HOSTS = /(^|\.)(amazon|ebay|argos|currys|tesco|asda|sainsburys|johnlewis|diy|screwfix|wickes|toolstation|very|ao|boots|superdrug|aliexpress|temu|shein|walmart|etsy|wish|onbuy|robertdyas|lakeland|dunelm|ikea|homebase)\.(co\.uk|com|de|fr|it|es|ie)$/i;
const RETAIL_NAMES = /\b(amazon|ebay|argos|currys|tesco|asda|sainsbury'?s|john lewis|b&q|screwfix|wickes|toolstation|aliexpress|temu|shein|walmart|etsy|onbuy)\b/i;

export function sourceKind(s: Pick<SourceOption, "supplierType" | "url" | "supplier">): SourceKind {
  const t = (s.supplierType ?? "").toLowerCase();
  if (["wholesaler", "distributor", "manufacturer", "dropshipper"].includes(t)) return "wholesale";
  if (t === "retailer") return "retail";
  let host = "";
  try { host = s.url ? new URL(s.url).hostname : ""; } catch { host = ""; }
  if ((host && RETAIL_HOSTS.test(host)) || RETAIL_NAMES.test(s.supplier)) return "retail";
  return "unknown";
}

/** True when this supplier name looks like a retailer or marketplace (refused as an order supplier). */
export const isRetailName = (name: string) => RETAIL_NAMES.test(name) || RETAIL_HOSTS.test(name.trim().toLowerCase());

export interface SourceAssessment {
  source: SourceOption;
  kind: SourceKind;
  allowed: boolean;
  /** Methods this source supports for this order. */
  methods: FulfilmentMethod[];
  notes: string[];
}

const DAY = 86_400_000;
const STALE_STOCK_DAYS = 7;

export function assessSource(s: SourceOption, now: Date): SourceAssessment {
  const kind = sourceKind(s);
  const notes: string[] = [];
  const ageDays = (now.getTime() - Date.parse(s.observedAt)) / DAY;
  if (kind === "retail") notes.push(RETAIL_POLICY);
  if (kind === "unknown") notes.push("Supplier type not stated — confirm it is a wholesale supplier before ordering.");
  if (s.stock === "out_of_stock") notes.push("Out of stock when last seen.");
  else if (s.stock === "unknown") notes.push("Stock not shown — check before ordering.");
  if (ageDays > STALE_STOCK_DAYS) notes.push(`Last checked ${Math.floor(ageDays)} days ago — recheck price and stock.`);
  if (s.delivery === null) notes.push("Supplier delivery charge not shown — it isn't assumed free.");
  const allowed = kind !== "retail" && s.stock !== "out_of_stock";
  const methods: FulfilmentMethod[] = !allowed ? [] : s.dropship === false ? ["supplier_to_me"] : ["supplier_to_buyer", "supplier_to_me"];
  if (allowed && s.dropship === null) notes.push("Didn't say whether it ships to your customers — ask before choosing direct delivery.");
  return { source: s, kind, allowed, methods, notes };
}

export interface OrderEconomics {
  revenue: number | null;
  revenueBasis: "ACTUAL (Seller Hub report)" | "UNAVAILABLE";
  fees: number | null;
  feesBasis: "ACTUAL (report)" | "ESTIMATED (your fee settings)" | "UNAVAILABLE";
  supplierCost: number | null;
  supplierBasis: "ACTUAL (you entered)" | "ESTIMATED (latest supplier price)" | "UNAVAILABLE";
  postage: number | null;
  profit: number | null;
  /** True only when revenue, fees and supplier cost are all actual figures. */
  actual: boolean;
  missing: string[];
}

export function orderEconomics(o: OrderLine, input: { method: FulfilmentMethod | null; source: SourceOption | null; record: FulfilmentRecord | null; fees: FeeSettings }): OrderEconomics {
  const items = o.unitPrice !== null ? o.unitPrice * o.quantity : o.totalPrice !== null ? o.totalPrice - (o.postageCharged ?? 0) : null;
  const revenue = items === null ? null : Math.round((items + (o.postageCharged ?? 0)) * 100) / 100;
  const missing: string[] = [];
  if (items === null) missing.push("sale price");
  const actualFees = o.ebayFees !== null ? Math.round((o.ebayFees + (o.adFees ?? 0)) * 100) / 100 : null;
  const method = input.method ?? input.record?.method ?? null;
  let supplierCost: number | null = input.record?.supplierCost ?? null;
  let supplierBasis: OrderEconomics["supplierBasis"] = supplierCost !== null ? "ACTUAL (you entered)" : "UNAVAILABLE";
  let supplierDelivery: number | null = supplierCost !== null ? 0 : null;
  if (supplierCost === null && input.source && input.source.unitPrice !== null && method !== "own_stock") {
    supplierCost = Math.round(input.source.unitPrice * o.quantity * 100) / 100;
    supplierDelivery = input.source.delivery;
    supplierBasis = "ESTIMATED (latest supplier price)";
    if (supplierDelivery === null) missing.push("supplier delivery charge");
  }
  if (supplierCost === null) missing.push(method === "own_stock" ? "what your stock cost" : "supplier cost");
  // a supplier delivering to your buyer replaces your own postage; otherwise your postage applies
  const postage = method === "supplier_to_buyer" ? 0 : input.fees.postageCostPerOrder;
  if (postage === null) missing.push("your postage cost (Settings)");
  let fees: number | null = actualFees;
  let profit: number | null = null;
  if (items !== null) {
    const base = { supplierPrice: supplierCost ?? 0, supplierShipping: supplierDelivery ?? 0, salePrice: items, postageCharged: o.postageCharged ?? 0, shippingCost: postage ?? 0, otherCosts: input.fees.otherCostsPerOrder, fees: input.fees };
    const r = calculateProfit(actualFees !== null ? { ...base, feeOverride: actualFees } : base);
    fees = r.fees.total;
    if (!missing.length) profit = r.profit;
  }
  return {
    revenue,
    revenueBasis: revenue === null ? "UNAVAILABLE" : "ACTUAL (Seller Hub report)",
    fees,
    feesBasis: actualFees !== null ? "ACTUAL (report)" : fees !== null ? "ESTIMATED (your fee settings)" : "UNAVAILABLE",
    supplierCost: supplierCost === null ? null : Math.round((supplierCost + (supplierDelivery ?? 0)) * 100) / 100,
    supplierBasis,
    postage,
    profit,
    actual: actualFees !== null && supplierBasis === "ACTUAL (you entered)" && revenue !== null,
    missing,
  };
}

export interface FulfilmentPlan {
  state: FulfilmentState;
  stateFrom: "you" | "report" | "none";
  /** No progress recorded and older than 14 days: shown as history, never as a to-do. */
  historical: boolean;
  needsAction: boolean;
  sources: SourceAssessment[];
  best: SourceAssessment | null;
  economics: OrderEconomics;
  warnings: string[];
  checklist: string[];
}

export function planFulfilment(o: OrderLine, input: { sources: SourceOption[]; record: FulfilmentRecord | null; fees: FeeSettings; now: Date }): FulfilmentPlan {
  const rec = input.record;
  const state: FulfilmentState = rec?.state ?? (o.dispatchedAt ? "dispatched" : "new");
  const stateFrom = rec ? "you" : o.dispatchedAt ? "report" : "none";
  const historical = !rec && !o.dispatchedAt && input.now.getTime() - Date.parse(o.saleDate) > 14 * DAY;
  const sources = input.sources.map((s) => assessSource(s, input.now)).sort((a, b) => Number(b.allowed) - Number(a.allowed) || Number(a.source.match !== "IDENTICAL") - Number(b.source.match !== "IDENTICAL") || (a.source.unitPrice ?? Infinity) - (b.source.unitPrice ?? Infinity));
  const best = sources.find((s) => s.allowed) ?? null;
  const method = rec?.method ?? (best ? best.methods[0] : null) ?? null;
  const economics = orderEconomics(o, { method, source: best?.source ?? null, record: rec, fees: input.fees });
  const warnings: string[] = [];
  if (!o.productId) warnings.push("Not linked to a product — put the product's ASIN or Arbitra id in the listing's custom label (SKU) and re-import, so Arbitra can find its sources.");
  else if (!input.sources.length) warnings.push("No supplier offers held for this product — capture a wholesale supplier page or import a price list (Product Sniper).");
  else if (!best) warnings.push(sources.some((s) => s.kind === "retail") ? `Only retail sources are held. ${RETAIL_POLICY}` : "No usable source: every known source is out of stock or not allowed.");
  if (economics.profit !== null && economics.profit < 0) warnings.push(`This order loses ${Math.abs(economics.profit).toFixed(2)} ${o.currency} at the supplier cost shown.`);
  const checklist = [
    `Find ${o.orderRef ?? `the order for item ${o.itemId ?? "?"} sold ${o.saleDate.slice(0, 10)}`} in Seller Hub (the buyer's address stays in Seller Hub — Arbitra never stores it).`,
    best ? `Recheck ${best.source.supplier}'s price and stock on its own site${best.source.url ? "" : " (no page link held)"}.` : "Choose a wholesale supplier or use your own stock.",
    best ? `Order ${o.quantity} × "${best.source.title}"${best.methods.includes("supplier_to_buyer") ? " — to your buyer's address if the supplier dropships, otherwise to you" : " to your address"}.` : null,
    "Record the supplier order reference and what you paid here, so the order's profit uses actual cost.",
    "Mark it dispatched in Seller Hub with tracking, then here.",
  ].filter((x): x is string => Boolean(x));
  const needsAction = !historical && (state === "new" || state === "issue");
  return { state, stateFrom, historical, needsAction, sources, best, economics, warnings, checklist };
}

/** Validate one fulfilment update; retail suppliers are refused for an order. */
export function checkUpdate(current: FulfilmentState, to: FulfilmentState, u: { method?: FulfilmentMethod | null; supplier?: string | null }): { ok: true } | { ok: false; reason: string } {
  if (!nextStates(current).includes(to)) return { ok: false, reason: `Can't move an order from ${STATE_LABEL[current]} to ${STATE_LABEL[to]}.` };
  if (to === "ordered") {
    if (!u.method || u.method === "own_stock") return { ok: false, reason: "Choose how the supplier delivers (to your buyer, or to you)." };
    if (!u.supplier?.trim()) return { ok: false, reason: "Name the wholesale supplier you ordered from." };
    if (isRetailName(u.supplier)) return { ok: false, reason: RETAIL_POLICY };
  }
  if (to === "dispatched" && current === "new" && u.method !== "own_stock") return { ok: false, reason: "An order goes straight to dispatched only when you fulfil it from your own stock." };
  return { ok: true };
}
