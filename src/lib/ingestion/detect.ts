import type { Detection, ImportKind } from "./types";
import { normaliseHeader } from "./text";

/**
 * Report detection and column mapping.
 *
 * Header names vary between eBay sites and report versions, so each field has a list of
 * aliases (normalised: lower case, punctuation → spaces). Detection scores every kind by
 * how many of its signature headers appear in the best candidate header row.
 */

export type FieldAliases = Record<string, string[]>;

export const FIELD_ALIASES: Record<ImportKind, FieldAliases> = {
  seller_hub_orders: {
    itemId: ["item number", "item id", "item no", "listing id", "ebay item number", "legacy item id"],
    title: ["item title", "title", "listing title"],
    sku: ["custom label", "custom label sku", "sku"],
    quantity: ["quantity", "qty", "quantity sold"],
    unitPrice: ["sold for", "item price", "sale price", "price"],
    subtotal: ["item subtotal"],
    postage: ["postage and packaging", "shipping and handling", "postage", "shipping", "p and p"],
    totalPrice: ["total price", "total", "gross transaction amount"],
    saleDate: ["sale date", "sold date", "order date", "transaction creation date", "date sold", "paid on date"],
    promoted: ["sold via promoted listings", "sold via promoted listing", "promoted listings"],
    variation: ["variation details", "variation"],
    transactionId: ["transaction id", "sales record number", "order line item id"],
    type: ["type", "transaction type"],
    description: ["description", "fee description"],
    fvfFixed: ["final value fee fixed", "final value fee - fixed"],
    fvfVariable: ["final value fee variable", "final value fee - variable", "final value fee"],
    regulatoryFee: ["regulatory operating fee"],
    otherFees: ["very high item not as described fee", "below standard performance fee", "international fee"],
    promotedFee: ["promoted listings fee", "promoted listing fee", "ad fee", "ad fees"],
    currency: ["currency", "payout currency", "transaction currency"],
    orderNumber: ["order number", "order id", "legacy order id"],
    dispatchedDate: ["dispatched on date", "despatched on date", "dispatch date", "shipped on date", "shipped date"],
    // the seller's own sequential record number — used to find the order in Seller Hub. The eBay
    // order number is NOT kept: it can be used to look up the buyer.
    salesRecord: ["sales record number", "sales record no", "record number"],
  },
  seller_hub_listings: {
    itemId: ["item number", "item id", "listing id", "ebay item id"],
    title: ["title", "item title", "listing title"],
    sku: ["custom label sku", "custom label", "sku"],
    price: ["current price", "start price", "price", "buy it now price", "auction buy it now price"],
    currency: ["currency"],
    quantityAvailable: ["available quantity", "quantity available", "quantity"],
    quantitySold: ["sold quantity", "quantity sold", "sold"],
    watchers: ["watchers", "watch count", "watchers count"],
    startDate: ["start date", "listing start date", "start time"],
    endDate: ["end date", "end time"],
    category: ["ebay category 1 name", "category", "category name", "primary category"],
    format: ["format", "listing format"],
    status: ["status", "listing status"],
  },
  seller_hub_traffic: {
    itemId: ["ebay item id", "item id", "item number", "listing id"],
    title: ["listing title", "title", "item title"],
    startDate: ["item start date", "start date"],
    category: ["category"],
    promotedStatus: ["current promoted listings status", "promoted listings status"],
    quantityAvailable: ["quantity available", "available quantity"],
    impressions: ["total impressions", "total impressions on ebay site", "impressions"],
    ctr: ["click through rate page views from ebay site total impressions", "click through rate", "ctr"],
    quantitySold: ["quantity sold", "sold quantity"],
    conversion: ["sales conversion rate quantity sold total page views", "sales conversion rate", "conversion rate"],
    pageViews: ["total page views", "page views"],
  },
  seller_hub_marketing: {
    campaign: ["campaign name", "campaign"],
    itemId: ["item id", "listing id", "item number"],
    title: ["item title", "listing title", "title"],
    impressions: ["impressions", "total impressions"],
    clicks: ["clicks", "total clicks"],
    soldQuantity: ["sold quantity", "quantity sold", "items sold", "sold"],
    sales: ["sales", "total sales", "sales amount", "attributed sales"],
    adFees: ["ad fees", "ad fee", "total ad fees", "promoted listings fee"],
    adRate: ["ad rate", "average ad rate", "ad rate %"],
    periodStart: ["start date", "date from", "period start"],
    periodEnd: ["end date", "date to", "period end"],
    currency: ["currency"],
  },
  product_research: {
    query: ["query", "keyword", "keywords", "search term", "search"],
    marketplace: ["marketplace", "site"],
    period: ["period", "date range", "timeframe", "last"],
    periodDays: ["period days", "days"],
    avgSoldPrice: ["avg sold price", "average sold price", "avg price", "average price"],
    soldPriceMin: ["sold price min", "min sold price", "price min", "lowest sold price"],
    soldPriceMax: ["sold price max", "max sold price", "price max", "highest sold price"],
    soldPriceRange: ["sold price range", "price range"],
    sellThrough: ["sell through", "sell through rate", "sell through %", "str"],
    totalSold: ["total sold", "total items sold", "items sold", "sold"],
    sellerCount: ["seller count", "total sellers", "sellers", "number of sellers"],
    avgShipping: ["avg shipping", "average shipping", "avg postage", "average postage"],
    freeShipping: ["free shipping", "free shipping %", "free postage", "free postage %"],
    trend: ["trend", "sales trend"],
    filters: ["filters", "filters used"],
    notes: ["notes", "note"],
    capturedAt: ["captured at", "capture date", "date captured", "observed at", "date"],
    currency: ["currency"],
  },
  supplier_products: {
    supplier: ["supplier", "store", "retailer", "source"],
    productUrl: ["product url", "url", "link", "product link"],
    supplierRef: ["supplier sku", "sku", "asin", "reference", "supplier ref", "product id"],
    title: ["title", "product title", "name", "product name"],
    price: ["price", "supplier price", "cost"],
    postage: ["postage", "shipping", "delivery cost", "delivery fee"],
    delivery: ["estimated delivery", "delivery", "delivery estimate", "delivery time"],
    stock: ["stock status", "stock", "availability", "in stock"],
    variation: ["variation", "variant", "option"],
    brand: ["brand", "manufacturer"],
    capturedAt: ["capture date", "captured at", "date", "observed at"],
    currency: ["currency"],
    notes: ["notes"],
    // wholesale / distributor price lists (all optional; kept exactly as stated)
    model: ["model", "model number", "model no"],
    gtin: ["ean", "gtin", "barcode", "upc", "ean13"],
    mpn: ["mpn", "manufacturer part number", "part number"],
    moq: ["moq", "minimum order", "minimum order quantity", "min order qty"],
    supplierType: ["supplier type", "type of supplier"],
    dropship: ["dropship", "drop ship", "dropshipping"],
    material: ["material"],
  },
  google_trends: {},
};

/** Headers that identify a kind (subset of aliases); detection score = share present. */
const SIGNATURES: Record<ImportKind, string[][]> = {
  seller_hub_orders: [["item number", "item id"], ["sale date", "transaction creation date", "sold date"], ["sold for", "item subtotal", "total price", "gross transaction amount"], ["quantity"], ["order number", "sales record number", "legacy order id"]],
  seller_hub_listings: [["item number", "item id"], ["available quantity"], ["current price", "start price"], ["format"], ["watchers"], ["start date"]],
  seller_hub_traffic: [["total impressions"], ["total page views", "page views"], ["sales conversion rate quantity sold total page views", "sales conversion rate"], ["click through rate page views from ebay site total impressions", "click through rate"], ["ebay item id", "item id"]],
  seller_hub_marketing: [["campaign name", "campaign"], ["ad fees", "ad fee", "total ad fees"], ["clicks"], ["impressions"], ["ad rate", "average ad rate"]],
  product_research: [["avg sold price", "average sold price"], ["sell through", "sell through rate"], ["total sold", "total items sold"], ["seller count", "total sellers"], ["query", "keyword"]],
  supplier_products: [["supplier", "retailer", "store"], ["product url", "url"], ["price", "supplier price"], ["stock status", "availability"], ["title", "product title"]],
  google_trends: [],
};

export function findColumn(header: string[], aliases: string[]): number {
  const norm = header.map(normaliseHeader);
  for (const a of aliases) {
    const i = norm.indexOf(normaliseHeader(a));
    if (i >= 0) return i;
  }
  // tolerate prefixes like "Total impressions on eBay site" ~ "total impressions"
  for (const a of aliases) {
    const na = normaliseHeader(a);
    const i = norm.findIndex((h) => h.startsWith(`${na} `));
    if (i >= 0) return i;
  }
  return -1;
}

export function mapColumns(header: string[], kind: ImportKind): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [field, aliases] of Object.entries(FIELD_ALIASES[kind])) {
    const i = findColumn(header, aliases);
    if (i >= 0) out[field] = i;
  }
  return out;
}

function scoreHeader(header: string[], kind: ImportKind): { score: number; matched: string[] } {
  const sig = SIGNATURES[kind];
  if (!sig.length) return { score: 0, matched: [] };
  const matched: string[] = [];
  for (const group of sig) {
    const i = findColumn(header, group);
    if (i >= 0) matched.push(header[i]);
  }
  return { score: matched.length / sig.length, matched };
}

/** Google Trends exports start with "Category: …" and a "Week,<term>: (<geo>)" header. */
export function looksLikeGoogleTrends(rows: string[][]): number {
  for (let i = 0; i < Math.min(rows.length, 6); i++) {
    const first = normaliseHeader(rows[i][0] ?? "");
    if (["week", "month", "day", "time", "date"].includes(first) && rows[i].length >= 2 && rows[i].slice(1).some((c) => /:\s*\(.*\)\s*$/.test(c) || c.trim().length > 0)) {
      const next = rows[i + 1]?.[0] ?? "";
      if (/^\d{4}-\d{2}(-\d{2})?/.test(next)) return i;
    }
  }
  return -1;
}

/** Find the header row (reports often start with title/date preamble lines) and the best-matching kind. */
export function detectKind(rows: string[][], forced?: ImportKind | null): Detection {
  const trendsHeader = looksLikeGoogleTrends(rows);
  if (forced === "google_trends" || (!forced && trendsHeader >= 0)) {
    return { kind: "google_trends", score: trendsHeader >= 0 ? 1 : 0, headerRow: Math.max(0, trendsHeader), matched: trendsHeader >= 0 ? rows[trendsHeader] : [], alternatives: [] };
  }
  const kinds: ImportKind[] = forced ? [forced] : ["seller_hub_orders", "seller_hub_traffic", "seller_hub_marketing", "seller_hub_listings", "product_research", "supplier_products"];
  let best: Detection = { kind: null, score: 0, headerRow: 0, matched: [], alternatives: [] };
  const all: Array<{ kind: ImportKind; score: number }> = [];
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    for (const k of kinds) {
      const s = scoreHeader(rows[r], k);
      const prev = all.find((a) => a.kind === k);
      if (!prev) all.push({ kind: k, score: s.score });
      else if (s.score > prev.score) prev.score = s.score;
      if (s.score > best.score) best = { kind: k, score: s.score, headerRow: r, matched: s.matched, alternatives: [] };
    }
  }
  const threshold = forced ? 0.2 : 0.4;
  if (best.score < threshold) return { kind: forced ?? null, score: best.score, headerRow: best.headerRow, matched: best.matched, alternatives: all.filter((a) => a.score > 0).sort((a, b) => b.score - a.score) };
  return { ...best, alternatives: all.filter((a) => a.kind !== best.kind && a.score > 0).sort((a, b) => b.score - a.score) };
}
