import { redactText } from "./privacy";
import { cleanText, currencyOf, dedupeKey, isBlank, parseBool, parseDate, parseIntSafe, parseNumber, parsePercent } from "./text";
import {
  PRODUCT_RESEARCH_PROVENANCE,
  SOURCE_FOR_KIND,
  type AdStatRecord,
  type ImportKind,
  type NormalizedRecord,
  type OwnListingRecord,
  type OwnSaleRecord,
  type Provenance,
  type ResearchRecord,
  type RowIssue,
  type SourceType,
  type StockStatus,
  type SupplierRecord,
  type Trend,
} from "./types";

/**
 * Row → normalised record, one function per import kind. Every function returns either a
 * record or the issue that prevented it; values that can't be read are null, never 0.
 */

export interface NormalizeContext {
  kind: ImportKind;
  sourceType: SourceType;
  fileName: string | null;
  fileHash: string | null;
  importedAt: string;
  defaultCurrency: string;
  marketplace: string;
  /** Optional Arbitra product the user said this data is about. */
  productId: string | null;
  /** Report period found in a preamble line (e.g. traffic reports). */
  periodStart: string | null;
  periodEnd: string | null;
}

export type RowResult = { record: NormalizedRecord; issues: RowIssue[] } | { record: null; issues: RowIssue[] };

const BASE_CONFIDENCE: Record<ImportKind, number> = {
  seller_hub_orders: 0.95,
  seller_hub_listings: 0.9,
  seller_hub_traffic: 0.9,
  seller_hub_marketing: 0.9,
  product_research: 0.85,
  supplier_products: 0.8,
  google_trends: 0.6,
};

export const PROVENANCE_LABEL: Record<ImportKind, string> = {
  seller_hub_orders: "SELLER_HUB_ORDERS_REPORT",
  seller_hub_listings: "SELLER_HUB_LISTINGS_REPORT",
  seller_hub_traffic: "SELLER_HUB_TRAFFIC_REPORT",
  seller_hub_marketing: "SELLER_HUB_MARKETING_REPORT",
  product_research: PRODUCT_RESEARCH_PROVENANCE,
  supplier_products: "SUPPLIER_OBSERVATION_USER_CAPTURED",
  google_trends: "GOOGLE_TRENDS_USER_SUPPLIED",
};

export function provenance(ctx: NormalizeContext, row: number | null, observedAt: string, completeness = 1): Provenance {
  return {
    source: SOURCE_FOR_KIND[ctx.kind],
    label: PROVENANCE_LABEL[ctx.kind],
    sourceType: ctx.sourceType,
    importedAt: ctx.importedAt,
    observedAt,
    confidence: Math.round(BASE_CONFIDENCE[ctx.kind] * (0.6 + 0.4 * Math.max(0, Math.min(1, completeness))) * 100) / 100,
    rawRef: { fileName: ctx.fileName, row, fileHash: ctx.fileHash },
    historical: true,
  };
}

const issue = (row: number, code: RowIssue["code"], message: string, severity: RowIssue["severity"] = "error"): RowIssue => ({ row, severity, code, message });

type Cells = (field: string) => string | null;

function cellsFor(row: string[], map: Record<string, number>): Cells {
  return (field) => {
    const i = map[field];
    if (i === undefined) return null;
    const v = row[i];
    return v === undefined || isBlank(v) ? null : v;
  };
}

function rowCurrency(get: Cells, ctx: NormalizeContext, ...priceFields: string[]): string {
  const explicit = get("currency");
  if (explicit && /^[A-Z]{3}$/i.test(explicit.trim())) return explicit.trim().toUpperCase();
  for (const f of priceFields) {
    const c = currencyOf(get(f));
    if (c) return c;
  }
  return ctx.defaultCurrency;
}

const MAX_PRICE = 100_000;
function price(v: string | null, row: number, label: string, issues: RowIssue[]): number | null {
  const n = parseNumber(v);
  if (n === null) return null;
  if (n < 0 || n > MAX_PRICE) {
    issues.push(issue(row, "IMPOSSIBLE_VALUE", `${label} ${v} is outside 0–${MAX_PRICE.toLocaleString("en-GB")}`, "warning"));
    return null;
  }
  return Math.round(n * 100) / 100;
}

function dateOrIssue(v: string | null, row: number, label: string, ctx: NormalizeContext, issues: RowIssue[], required: boolean): string | null {
  if (!v) {
    if (required) issues.push(issue(row, "MISSING_REQUIRED", `Missing ${label}`));
    return null;
  }
  const d = parseDate(v);
  if (!d) {
    issues.push(issue(row, "INVALID_DATE", `Unreadable ${label} "${v}"`, required ? "error" : "warning"));
    return null;
  }
  if (Date.parse(d) > Date.parse(ctx.importedAt) + 36 * 3_600_000) {
    issues.push(issue(row, "FUTURE_DATE", `${label} ${d.slice(0, 10)} is in the future`, required ? "error" : "warning"));
    return null;
  }
  return d;
}

const absOrNull = (n: number | null) => (n === null ? null : Math.abs(n));

// ---------------------------------------------------------------------------
// Seller Hub
// ---------------------------------------------------------------------------

export function normalizeOrderRow(row: string[], rowNo: number, map: Record<string, number>, ctx: NormalizeContext): RowResult {
  const get = cellsFor(row, map);
  const issues: RowIssue[] = [];
  const type = get("type")?.toLowerCase() ?? null;
  const itemId = get("itemId")?.replace(/\D/g, "") || null;
  const title = cleanText(get("title"));

  // Transaction reports: only order/sale lines are sales; promoted-listing fee lines become ad costs.
  if (type && !/^(order|sale)s?$/.test(type)) {
    const desc = `${get("description") ?? ""} ${type}`;
    const feeColumn = absOrNull(parseNumber(get("promotedFee")));
    const isPromoted = /promoted|ad fee/i.test(desc);
    const promotedFee = feeColumn ?? (isPromoted ? absOrNull(parseNumber(get("totalPrice"))) : null);
    if (promotedFee !== null && promotedFee > 0 && (isPromoted || feeColumn !== null)) {
      const at = dateOrIssue(get("saleDate"), rowNo, "date", ctx, issues, true);
      if (!at) return { record: null, issues };
      const currency = rowCurrency(get, ctx, "totalPrice");
      const rec: AdStatRecord = {
        kind: "ad_stat",
        dedupeKey: dedupeKey("ad_fee_line", [itemId, at, promotedFee, get("transactionId"), get("orderNumber")]),
        itemId,
        title,
        campaign: null,
        impressions: null,
        clicks: null,
        soldQuantity: null,
        salesAmount: null,
        adFees: promotedFee,
        adRatePct: null,
        currency,
        periodStart: at,
        periodEnd: at,
        provenance: provenance(ctx, rowNo, at, 0.6),
      };
      return { record: rec, issues };
    }
    return { record: null, issues: [issue(rowNo, "NOT_A_SALE", `Skipped a "${get("type")}" line (not a sale)`, "warning")] };
  }

  if (!itemId && !title) {
    const filled = row.filter((c) => c && c.trim()).length;
    return { record: null, issues: [issue(rowNo, "MALFORMED", filled <= 2 ? "Report summary or footer line" : "Order summary row without an item — its item lines are imported instead", "warning")] };
  }
  const saleDate = dateOrIssue(get("saleDate"), rowNo, "sale date", ctx, issues, true);
  const quantity = parseIntSafe(get("quantity"));
  if (quantity === null || quantity <= 0) issues.push(issue(rowNo, quantity === null ? "MISSING_REQUIRED" : "IMPOSSIBLE_VALUE", quantity === null ? "Missing quantity" : `Quantity ${quantity} isn't a sale`));
  if (!saleDate || quantity === null || quantity <= 0) return { record: null, issues };

  const currency = rowCurrency(get, ctx, "unitPrice", "totalPrice", "subtotal");
  let unitPrice = price(get("unitPrice"), rowNo, "Sold-for price", issues);
  const subtotal = price(get("subtotal"), rowNo, "Item subtotal", issues);
  if (unitPrice === null && subtotal !== null) unitPrice = Math.round((subtotal / quantity) * 100) / 100;
  const postage = price(get("postage"), rowNo, "Postage", issues);
  const totalPrice = price(get("totalPrice"), rowNo, "Total price", issues);
  if (unitPrice === null && totalPrice === null) issues.push(issue(rowNo, "MISSING_REQUIRED", "No sale price on this line", "warning"));

  const feeParts = ["fvfFixed", "fvfVariable", "regulatoryFee", "otherFees"].map((f) => absOrNull(parseNumber(get(f))));
  const ebayFees = feeParts.some((x) => x !== null) ? Math.round(feeParts.reduce<number>((t, x) => t + (x ?? 0), 0) * 100) / 100 : null;
  const adFees = absOrNull(parseNumber(get("promotedFee")));
  const known = [unitPrice, postage, totalPrice, get("sku"), itemId].filter((x) => x !== null).length;
  const rec: OwnSaleRecord = {
    kind: "own_sale",
    dedupeKey: dedupeKey("own_sale", [itemId, title, saleDate.slice(0, 10), quantity, unitPrice ?? totalPrice, get("transactionId"), get("orderNumber"), get("variation")]),
    itemId,
    sku: cleanText(get("sku"), 120),
    title: redactText(title ?? `eBay item ${itemId}`),
    quantity,
    unitPrice,
    postageCharged: postage,
    totalPrice,
    ebayFees,
    adFees,
    soldViaPromoted: parseBool(get("promoted")),
    currency,
    saleDate,
    variation: cleanText(get("variation"), 200),
    orderRef: /^\d{1,9}$/.test((get("salesRecord") ?? "").trim()) ? `Sales record ${(get("salesRecord") ?? "").trim()}` : null,
    dispatchedAt: dateOrIssue(get("dispatchedDate"), rowNo, "dispatch date", ctx, issues, false),
    provenance: provenance(ctx, rowNo, saleDate, known / 5),
  };
  return { record: rec, issues };
}

export function normalizeListingRow(row: string[], rowNo: number, map: Record<string, number>, ctx: NormalizeContext): RowResult {
  const get = cellsFor(row, map);
  const issues: RowIssue[] = [];
  const itemId = get("itemId")?.replace(/\D/g, "") || null;
  const title = cleanText(get("title"));
  if (!itemId) return { record: null, issues: [issue(rowNo, "MISSING_REQUIRED", "Missing item number")] };
  const isTraffic = ctx.kind === "seller_hub_traffic";
  const observedAt = (isTraffic ? ctx.periodEnd : null) ?? ctx.importedAt;
  const currency = rowCurrency(get, ctx, "price");
  const startDate = get("startDate") ? dateOrIssue(get("startDate"), rowNo, "start date", ctx, issues, false) : null;
  const endRaw = get("endDate");
  const endDate = endRaw ? parseDate(endRaw) : null;
  const statusRaw = get("status")?.toLowerCase() ?? null;
  const status: OwnListingRecord["status"] = statusRaw ? (/unsold/.test(statusRaw) ? "unsold" : /end|closed|sold/.test(statusRaw) ? "ended" : /active|live/.test(statusRaw) ? "active" : null) : ctx.kind === "seller_hub_listings" ? (endDate && Date.parse(endDate) < Date.parse(ctx.importedAt) ? "ended" : "active") : null;
  const impressions = parseIntSafe(get("impressions"));
  const pageViews = parseIntSafe(get("pageViews"));
  const rec: OwnListingRecord = {
    kind: "own_listing",
    dedupeKey: dedupeKey(isTraffic ? "own_traffic" : "own_listing", [itemId, observedAt.slice(0, 10), ctx.periodStart, get("price"), get("quantityAvailable"), get("quantitySold"), impressions, pageViews]),
    itemId,
    sku: cleanText(get("sku"), 120),
    title: redactText(title ?? `eBay item ${itemId}`),
    price: price(get("price"), rowNo, "Price", issues),
    currency,
    quantityAvailable: parseIntSafe(get("quantityAvailable")),
    quantitySold: parseIntSafe(get("quantitySold")),
    watchers: parseIntSafe(get("watchers")),
    status,
    startDate,
    categoryName: cleanText(get("category"), 200),
    impressions,
    pageViews,
    clickThroughPct: parsePercent(get("ctr")),
    salesConversionPct: parsePercent(get("conversion")),
    promotedStatus: cleanText(get("promotedStatus"), 60),
    periodStart: isTraffic ? ctx.periodStart : null,
    periodEnd: isTraffic ? ctx.periodEnd : null,
    provenance: provenance(ctx, rowNo, observedAt, title ? 1 : 0.7),
  };
  if ([rec.impressions, rec.pageViews, rec.quantitySold].some((n) => n !== null && n < 0)) issues.push(issue(rowNo, "IMPOSSIBLE_VALUE", "Negative counts were ignored", "warning"));
  return { record: rec, issues };
}

export function normalizeMarketingRow(row: string[], rowNo: number, map: Record<string, number>, ctx: NormalizeContext): RowResult {
  const get = cellsFor(row, map);
  const issues: RowIssue[] = [];
  const itemId = get("itemId")?.replace(/\D/g, "") || null;
  const campaign = cleanText(get("campaign"), 200);
  if (!itemId && !campaign) return { record: null, issues: [issue(rowNo, "MISSING_REQUIRED", "Missing item ID and campaign")] };
  const periodStart = get("periodStart") ? parseDate(get("periodStart")) : ctx.periodStart;
  const periodEnd = get("periodEnd") ? parseDate(get("periodEnd")) : ctx.periodEnd;
  const currency = rowCurrency(get, ctx, "sales", "adFees");
  const observedAt = periodEnd ?? ctx.importedAt;
  const rec: AdStatRecord = {
    kind: "ad_stat",
    dedupeKey: dedupeKey("ad_stat", [itemId, campaign, periodStart, periodEnd, get("impressions"), get("clicks"), get("adFees")]),
    itemId,
    title: cleanText(get("title")),
    campaign,
    impressions: parseIntSafe(get("impressions")),
    clicks: parseIntSafe(get("clicks")),
    soldQuantity: parseIntSafe(get("soldQuantity")),
    salesAmount: price(get("sales"), rowNo, "Sales", issues),
    adFees: price(get("adFees"), rowNo, "Ad fees", issues),
    adRatePct: parsePercent(get("adRate")),
    currency,
    periodStart,
    periodEnd,
    provenance: provenance(ctx, rowNo, observedAt, 0.9),
  };
  return { record: rec, issues };
}

// ---------------------------------------------------------------------------
// Product Research, supplier products
// ---------------------------------------------------------------------------

export function periodDaysFrom(label: string | null): number | null {
  if (!label) return null;
  const s = label.toLowerCase();
  const n = Number(s.match(/(\d+(\.\d+)?)/)?.[1] ?? (/\ba\b|\bone\b|last (year|month|week)/.test(s) ? 1 : NaN));
  if (!Number.isFinite(n) || n <= 0) return null;
  if (/year|yr/.test(s)) return Math.round(n * 365);
  if (/month|mo\b/.test(s)) return Math.round(n * 30);
  if (/week|wk/.test(s)) return Math.round(n * 7);
  if (/day|d\b/.test(s) || /^\d+$/.test(s.trim())) return Math.round(n);
  return null;
}

export function parseTrend(v: string | null): Trend | null {
  if (!v) return null;
  const s = v.toLowerCase();
  if (/\b(up|rising|increas|grow|higher)/.test(s) || /^\+/.test(s.trim())) return "up";
  if (/\b(down|falling|decreas|declin|lower)/.test(s) || /^-\d/.test(s.trim())) return "down";
  if (/\b(flat|stable|steady|level|no change)/.test(s)) return "flat";
  return null;
}

export function parsePriceRange(v: string | null): { min: number | null; max: number | null } {
  if (!v) return { min: null, max: null };
  const parts = v.split(/\s*(?:-|–|—|to)\s*/).map((p) => parseNumber(p));
  return { min: parts[0] ?? null, max: parts[1] ?? null };
}

export function normalizeResearchRow(row: string[], rowNo: number, map: Record<string, number>, ctx: NormalizeContext): RowResult {
  const get = cellsFor(row, map);
  const issues: RowIssue[] = [];
  const query = cleanText(get("query"), 200);
  if (!query) return { record: null, issues: [issue(rowNo, "MISSING_REQUIRED", "Missing search query / keyword")] };
  const capturedAt = get("capturedAt") ? dateOrIssue(get("capturedAt"), rowNo, "capture date", ctx, issues, false) : null;
  const observedAt = capturedAt ?? ctx.importedAt;
  const currency = rowCurrency(get, ctx, "avgSoldPrice", "soldPriceRange", "avgShipping");
  const range = parsePriceRange(get("soldPriceRange"));
  const periodLabel = cleanText(get("period"), 60);
  const sellThrough = parsePercent(get("sellThrough"));
  const freeShipping = parsePercent(get("freeShipping"));
  const totalSold = parseIntSafe(get("totalSold"));
  const sellerCount = parseIntSafe(get("sellerCount"));
  if (sellThrough !== null && (sellThrough < 0 || sellThrough > 1000)) issues.push(issue(rowNo, "IMPOSSIBLE_VALUE", `Sell-through ${sellThrough}% ignored`, "warning"));
  else if (sellThrough !== null && sellThrough > 100) issues.push(issue(rowNo, "IMPOSSIBLE_VALUE", `Sell-through ${sellThrough}% is above 100% — possible with eBay's formula (sold ÷ listed), kept`, "warning"));
  if (freeShipping !== null && (freeShipping < 0 || freeShipping > 100)) issues.push(issue(rowNo, "IMPOSSIBLE_VALUE", `Free-shipping ${freeShipping}% ignored`, "warning"));
  const rec: ResearchRecord = {
    kind: "product_research",
    dedupeKey: "",
    query,
    marketplace: cleanText(get("marketplace"), 20)?.toUpperCase().replace(/^EBAY\.CO\.UK$|^UK$|^GB$/, "EBAY_GB") ?? ctx.marketplace,
    periodLabel,
    periodDays: parseIntSafe(get("periodDays")) ?? periodDaysFrom(periodLabel),
    avgSoldPrice: price(get("avgSoldPrice"), rowNo, "Average sold price", issues),
    soldPriceMin: price(get("soldPriceMin"), rowNo, "Minimum sold price", issues) ?? range.min,
    soldPriceMax: price(get("soldPriceMax"), rowNo, "Maximum sold price", issues) ?? range.max,
    sellThroughPct: sellThrough !== null && sellThrough >= 0 && sellThrough <= 1000 ? sellThrough : null,
    totalSold: totalSold !== null && totalSold >= 0 ? totalSold : null,
    sellerCount: sellerCount !== null && sellerCount >= 0 ? sellerCount : null,
    avgShipping: price(get("avgShipping"), rowNo, "Average shipping", issues),
    freeShippingPct: freeShipping !== null && freeShipping >= 0 && freeShipping <= 100 ? freeShipping : null,
    trend: parseTrend(get("trend")),
    filters: cleanText(get("filters"), 300),
    notes: cleanText(get("notes") ? redactText(get("notes") ?? "") : null, 1000),
    currency,
    productId: ctx.productId,
    provenance: provenance(ctx, rowNo, observedAt, 1),
  };
  const metrics = [rec.avgSoldPrice, rec.sellThroughPct, rec.totalSold, rec.sellerCount, rec.soldPriceMin, rec.avgShipping, rec.freeShippingPct];
  const filled = metrics.filter((x) => x !== null).length;
  if (!filled) return { record: null, issues: [...issues, issue(rowNo, "MISSING_REQUIRED", `No Product Research values for "${query}"`)] };
  rec.provenance = provenance(ctx, rowNo, observedAt, filled / metrics.length);
  // The linked product is part of the identity: the same figures deliberately linked to another product are a new
  // observation; re-importing the same unlinked file stays a duplicate (key unchanged when nothing is linked).
  rec.dedupeKey = dedupeKey("product_research", [query, rec.marketplace, rec.periodLabel ?? rec.periodDays, observedAt.slice(0, 10), rec.avgSoldPrice, rec.totalSold, rec.sellThroughPct, rec.sellerCount, ...(ctx.productId ? [ctx.productId] : [])]);
  return { record: rec, issues };
}

export function parseStock(v: string | null): StockStatus {
  if (!v) return "unknown";
  const s = v.toLowerCase();
  if (/out of stock|unavailable|sold out|not available|no stock|^0$|^false$|^no$/.test(s)) return "out_of_stock";
  if (/only \d+ left|low stock|limited|few left|^[1-5]$/.test(s)) return "low_stock";
  if (/in stock|available|^true$|^yes$|^\d+$/.test(s)) return "in_stock";
  return "unknown";
}

/** Delivery estimates beyond this are not believable for a supplier page — kept as text, days unknown. */
const MAX_DELIVERY_DAYS = 60;

export function parseDeliveryDays(v: string | null): { min: number | null; max: number | null } {
  if (!v) return { min: null, max: null };
  const s = v.toLowerCase();
  if (/next day|tomorrow|(?<!\d)1 (?:working |business )?day\b/.test(s)) return { min: 1, max: 1 };
  const m = s.match(/(\d+)\s*(?:-|–|to)\s*(\d+)\s*(?:working |business )?days?/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    return b >= a && b <= MAX_DELIVERY_DAYS ? { min: a, max: b } : { min: null, max: null };
  }
  const one = s.match(/(\d+)\s*(?:working |business )?days?/);
  if (one && Number(one[1]) <= MAX_DELIVERY_DAYS) return { min: Number(one[1]), max: Number(one[1]) };
  return { min: null, max: null };
}

/** Optional wholesale facts, stored only when the file states them (never inferred). */
function supplierAttributes(get: (k: string) => string | null): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (key: string, field: string, max = 120) => {
    const v = cleanText(get(field), max);
    if (v) out[key] = v;
  };
  put("Model", "model");
  put("MPN", "mpn");
  put("Material", "material");
  const gtin = (get("gtin") ?? "").replace(/\D/g, "");
  if (gtin.length >= 8 && gtin.length <= 14) out.GTIN = gtin;
  const moq = Number((get("moq") ?? "").replace(/[^\d]/g, ""));
  if (Number.isInteger(moq) && moq > 0 && moq < 1_000_000) out.MOQ = String(moq);
  put("Supplier type", "supplierType", 40);
  put("Dropship", "dropship", 20);
  return out;
}

export function normalizeSupplierRow(row: string[], rowNo: number, map: Record<string, number>, ctx: NormalizeContext): RowResult {
  const get = cellsFor(row, map);
  const issues: RowIssue[] = [];
  const title = cleanText(get("title"), 300);
  const ref = cleanText(get("supplierRef"), 120);
  if (!title && !ref) return { record: null, issues: [issue(rowNo, "MISSING_REQUIRED", "Missing product title and supplier reference")] };
  const url = cleanText(get("productUrl"), 1000);
  const safeUrl = url && /^https?:\/\//i.test(url) ? url : null;
  if (url && !safeUrl) issues.push(issue(rowNo, "MALFORMED", "Product URL ignored (must start with http:// or https://)", "warning"));
  const capturedAt = get("capturedAt") ? dateOrIssue(get("capturedAt"), rowNo, "capture date", ctx, issues, false) : null;
  const observedAt = capturedAt ?? ctx.importedAt;
  const priceVal = price(get("price"), rowNo, "Price", issues);
  const stock = parseStock(get("stock"));
  if (priceVal === null && stock === "unknown") return { record: null, issues: [...issues, issue(rowNo, "MISSING_REQUIRED", "Needs at least a price or a stock status")] };
  const supplier = cleanText(get("supplier"), 120) ?? (safeUrl ? new URL(safeUrl).hostname.replace(/^www\./, "") : "Unknown supplier");
  const delivery = cleanText(get("delivery"), 120);
  const days = parseDeliveryDays(delivery);
  const rec: SupplierRecord = {
    kind: "supplier_product",
    dedupeKey: dedupeKey("supplier_product", [supplier, ref ?? safeUrl ?? title, cleanText(get("variation")), observedAt.slice(0, 16), priceVal, stock]),
    supplier,
    productUrl: safeUrl,
    supplierRef: ref,
    title: title ?? ref ?? "Untitled product",
    price: priceVal,
    postage: price(get("postage"), rowNo, "Postage", issues),
    currency: rowCurrency(get, ctx, "price", "postage"),
    deliveryEstimate: delivery,
    deliveryDaysMin: days.min,
    deliveryDaysMax: days.max,
    stockStatus: stock,
    variation: cleanText(get("variation"), 200),
    brand: cleanText(get("brand"), 120),
    attributes: supplierAttributes(get),
    productId: ctx.productId,
    provenance: provenance(ctx, rowNo, observedAt, [priceVal, stock !== "unknown" ? 1 : null, delivery, title].filter((x) => x !== null).length / 4),
  };
  return { record: rec, issues };
}

export const ROW_NORMALIZERS: Partial<Record<ImportKind, (row: string[], rowNo: number, map: Record<string, number>, ctx: NormalizeContext) => RowResult>> = {
  seller_hub_orders: normalizeOrderRow,
  seller_hub_listings: normalizeListingRow,
  seller_hub_traffic: normalizeListingRow,
  seller_hub_marketing: normalizeMarketingRow,
  product_research: normalizeResearchRow,
  supplier_products: normalizeSupplierRow,
};
