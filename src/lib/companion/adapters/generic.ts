import { stripPersonalText } from "../guard";
import type { StockState } from "../contract";
import { clean, currencyFromDomain, currencyFromText, jsonLd, metaContent, OriginTracker, parseAmount, textOf, typeIs, type Doc } from "./dom";
import type { AdapterContext, AdapterOutput, PageAdapter } from "./types";

/**
 * Generic product capture for any shop: schema.org Product JSON-LD, OpenGraph / product meta
 * tags and microdata — all published by the site for machines — plus the text the user
 * selected. Whatever isn't found is listed as unavailable for the user to fill in.
 */

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null);
const first = (v: unknown): unknown => (Array.isArray(v) ? v[0] : v);
const strOf = (v: unknown, max = 300): string | null => (typeof v === "string" || typeof v === "number" ? clean(String(v), max) : null);
const nameOf = (v: unknown): string | null => strOf(v) ?? strOf(obj(first(v))?.name);

function availabilityOf(v: unknown): StockState | null {
  const s = strOf(v)?.toLowerCase() ?? "";
  if (!s) return null;
  if (/outofstock|soldout|discontinued/.test(s)) return "out_of_stock";
  if (/limitedavailability|backorder|preorder/.test(s)) return "low_stock";
  if (/instock|onlineonly|instoreonly/.test(s)) return "in_stock";
  return null;
}

export interface StructuredProduct {
  title: string | null;
  sku: string | null;
  gtin: string | null;
  brand: string | null;
  category: string | null;
  imageUrl: string | null;
  price: number | null;
  currency: string | null;
  availability: StockState | null;
  seller: string | null;
  shippingCost: number | null;
  condition: string | null;
  starRating: number | null;
  reviewCount: number | null;
  source: "json-ld" | "meta" | null;
}

/** schema.org Product (JSON-LD or microdata) and product meta tags. */
export function structuredProduct(doc: Doc): StructuredProduct {
  const out: StructuredProduct = { title: null, sku: null, gtin: null, brand: null, category: null, imageUrl: null, price: null, currency: null, availability: null, seller: null, shippingCost: null, condition: null, starRating: null, reviewCount: null, source: null };
  const product = jsonLd(doc).map(obj).find((o) => o && typeIs(o, "Product")) ?? null;
  if (product) {
    out.source = "json-ld";
    out.title = strOf(product.name);
    out.sku = strOf(product.sku, 80) ?? strOf(product.mpn, 80) ?? strOf(product.productID, 80);
    out.gtin = (strOf(product.gtin13) ?? strOf(product.gtin) ?? strOf(product.gtin12) ?? strOf(product.gtin14) ?? strOf(product.gtin8))?.match(/^\d{8,14}$/)?.[0] ?? null;
    out.brand = nameOf(product.brand);
    out.category = strOf(product.category);
    const img = first(product.image);
    out.imageUrl = strOf(img, 2000) ?? strOf(obj(img)?.url, 2000);
    const offer = obj(first(product.offers));
    if (offer) {
      const price = offer.price ?? offer.lowPrice ?? obj(first(offer.priceSpecification))?.price;
      out.price = typeof price === "number" ? price : parseAmount(strOf(price));
      out.currency = strOf(offer.priceCurrency ?? obj(first(offer.priceSpecification))?.priceCurrency, 3)?.toUpperCase().match(/^[A-Z]{3}$/)?.[0] ?? null;
      out.availability = availabilityOf(offer.availability);
      out.seller = nameOf(offer.seller);
      const rate = obj(first(obj(first(offer.shippingDetails))?.shippingRate));
      const ship = rate?.value;
      out.shippingCost = typeof ship === "number" ? ship : parseAmount(strOf(ship));
      out.condition = strOf(offer.itemCondition)?.replace(/^https?:\/\/schema\.org\//i, "").replace(/Condition$/, "") ?? null;
    }
    const agg = obj(product.aggregateRating);
    if (agg) {
      const r = Number(agg.ratingValue);
      out.starRating = Number.isFinite(r) && r >= 0 && r <= 5 ? r : null;
      const c = Number(agg.reviewCount ?? agg.ratingCount);
      out.reviewCount = Number.isFinite(c) && c >= 0 ? Math.round(c) : null;
    }
  }
  // meta tags / microdata fill the gaps
  const metaTitle = metaContent(doc, ["og:title", "twitter:title"]);
  const metaPrice = metaContent(doc, ["product:price:amount", "og:price:amount", "price"]);
  const metaCurrency = metaContent(doc, ["product:price:currency", "og:price:currency", "priceCurrency"]);
  if (!out.source && (metaTitle || metaPrice)) out.source = "meta";
  out.title ??= metaTitle;
  out.price ??= parseAmount(metaPrice);
  out.currency ??= metaCurrency?.toUpperCase().match(/^[A-Z]{3}$/)?.[0] ?? null;
  out.imageUrl ??= metaContent(doc, ["og:image", "twitter:image"]);
  out.brand ??= metaContent(doc, ["product:brand", "og:brand"]);
  out.availability ??= availabilityOf(metaContent(doc, ["product:availability", "og:availability"]));
  if (out.imageUrl && !/^https?:\/\//.test(out.imageUrl)) out.imageUrl = null;
  if (out.price !== null && (!Number.isFinite(out.price) || out.price < 0 || out.price > 100_000)) out.price = null;
  return out;
}

export const genericAdapter: PageAdapter = {
  id: "generic",
  version: 1,
  label: "Generic product page",
  matches: () => true,
  extract(doc: Doc, ctx: AdapterContext): AdapterOutput {
    const o = new OriginTracker();
    const s = structuredProduct(doc);
    const selection = stripPersonalText(clean(ctx.selection, 1000));
    const title = o.set("product.title", s.title ?? textOf(doc, ["h1"], 300), "observed") ?? o.set("product.title", clean(doc.title, 300), "inferred");
    let price = o.set("product.price", s.price, "observed");
    let method: AdapterOutput["captureMethod"] = "page_adapter";
    if (price === null && selection) {
      price = o.set("product.price", parseAmount(selection), "observed");
      if (price !== null) method = "user_selection";
    }
    const currency = s.currency ? o.set("product.currency", s.currency, "observed") : o.set("product.currency", price !== null ? (currencyFromText(selection) ?? currencyFromDomain(ctx.domain)) : null, "inferred");
    const product = {
      title,
      url: ctx.url,
      productId: o.set("product.productId", s.sku ?? s.gtin, "observed"),
      sku: o.set("product.sku", s.sku, "observed"),
      gtin: o.set("product.gtin", s.gtin, "observed"),
      brand: o.set("product.brand", s.brand, "observed"),
      category: o.set("product.category", s.category, "observed"),
      imageUrl: o.set("product.imageUrl", s.imageUrl, "observed"),
      price,
      currency,
      availability: o.set("product.availability", s.availability, "observed"),
      shippingCost: o.set("product.shippingCost", s.shippingCost, "observed"),
      seller: o.set("product.seller", s.seller, "observed"),
      starRating: o.set("product.starRating", s.starRating, "observed"),
      reviewCount: o.set("product.reviewCount", s.reviewCount, "observed"),
    };
    const reviews = s.starRating !== null || s.reviewCount !== null ? { averageRating: o.set("reviews.averageRating", s.starRating, "observed"), reviewCount: o.set("reviews.reviewCount", s.reviewCount, "observed") } : null;
    return {
      pageType: "generic",
      pageTitle: clean(doc.title, 300),
      product,
      reviews,
      supplier: { name: o.set("supplier.name", metaContent(doc, ["og:site_name"]) ?? ctx.domain, "inferred"), url: ctx.url, price, postage: product.shippingCost, currency, availability: product.availability },
      fieldOrigins: o.origins,
      unavailable: ["product.deliveryEstimate"],
      notes: selection,
      captureMethod: method,
    };
  },
};

/** eBay listing pages: what the listing visibly shows (competitor research). Never sold history unless the page shows "X sold". */
export const ebayListingAdapter: PageAdapter = {
  id: "ebay_listing",
  version: 1,
  label: "eBay listing",
  matches: (u) => /(^|\.)ebay\.(co\.uk|com|de|fr|it|es|ca|com\.au|ie)$/.test(u.hostname) && /\/itm\/(?:[^/]+\/)?\d{9,15}/.test(u.pathname),
  extract(doc: Doc, ctx: AdapterContext): AdapterOutput {
    const o = new OriginTracker();
    const s = structuredProduct(doc);
    const u = new URL(ctx.url);
    const priceText = textOf(doc, [".x-price-primary .ux-textspans", ".x-price-primary", "#prcIsum", "[itemprop=price]"], 60);
    const price = o.set("listing.price", parseAmount(priceText) ?? s.price, "observed");
    const postageText = textOf(doc, [".ux-labels-values--shipping .ux-textspans--BOLD", ".ux-labels-values--shipping .ux-textspans", "#fshippingCost"], 120);
    const postage = o.set("listing.postage", postageText ? (/\bfree\b/i.test(postageText) ? 0 : parseAmount(postageText)) : s.shippingCost, postageText && /\bfree\b/i.test(postageText) ? "inferred" : "observed");
    const soldText = textOf(doc, [".x-quantity__availability", "#qtySubTxt", ".d-quantity__availability"], 120);
    const soldIndicator = soldText && /\bsold\b/i.test(soldText) ? soldText : null;
    const feedbackText = textOf(doc, [".x-sellercard-atf__data-item", ".x-sellercard-atf__about-seller", "#si-fb"], 160);
    const listing = {
      title: o.set("listing.title", textOf(doc, ["h1.x-item-title__mainTitle .ux-textspans", "h1.x-item-title__mainTitle", "#itemTitle", "h1"], 300) ?? s.title, "observed"),
      listingId: o.set("listing.listingId", u.pathname.match(/\/itm\/(?:[^/]+\/)?(\d{9,15})/)?.[1] ?? null, "observed"),
      price,
      postage,
      currency: currencyFromText(priceText) ? o.set("listing.currency", currencyFromText(priceText), "observed") : o.set("listing.currency", s.currency ?? (price !== null ? currencyFromDomain(ctx.domain) : null), s.currency ? "observed" : "inferred"),
      condition: o.set("listing.condition", textOf(doc, [".x-item-condition-text .ux-textspans", ".x-item-condition-value .ux-textspans", "#vi-itm-cond"], 80) ?? s.condition, "observed"),
      seller: o.set("listing.seller", textOf(doc, [".x-sellercard-atf__info__about-seller a .ux-textspans", ".x-sellercard-atf__info__about-seller", ".mbg-nw"], 160) ?? s.seller, "observed"),
      sellerFeedbackPct: o.set("listing.sellerFeedbackPct", (() => { const m = feedbackText?.match(/(\d{2,3}(?:\.\d)?)%/); return m ? Number(m[1]) : null; })(), "observed"),
      sellerFeedbackScore: o.set("listing.sellerFeedbackScore", (() => { const m = feedbackText?.match(/\((\d[\d,]*)\)/); return m ? Number(m[1].replace(/,/g, "")) : null; })(), "observed"),
      soldIndicator: o.set("listing.soldIndicator", soldIndicator, "observed"),
      soldCount: o.set("listing.soldCount", soldIndicator ? Number(soldIndicator.match(/(\d[\d,]*)\s+sold/i)?.[1]?.replace(/,/g, "") ?? NaN) || null : null, "inferred"),
      availableIndicator: o.set("listing.availableIndicator", soldText && /available/i.test(soldText) ? soldText : null, "observed"),
    };
    return {
      pageType: "listing",
      pageTitle: clean(doc.title, 300),
      listing,
      product: { title: listing.title, url: ctx.url, itemNumber: listing.listingId, productId: listing.listingId, brand: o.set("product.brand", s.brand, "observed"), gtin: o.set("product.gtin", s.gtin, "observed"), imageUrl: o.set("product.imageUrl", s.imageUrl, "observed") },
      fieldOrigins: o.origins,
      unavailable: soldIndicator ? [] : ["listing.soldIndicator"],
    };
  },
};

/** Google Trends explore pages: the search term, region and period from the address; values are pasted by the user. */
export const googleTrendsAdapter: PageAdapter = {
  id: "google_trends",
  version: 1,
  label: "Google Trends",
  matches: (u) => /(^|\.)trends\.google\./.test(u.hostname) && /\/trends\/explore/.test(u.pathname),
  extract(doc: Doc, ctx: AdapterContext): AdapterOutput {
    const o = new OriginTracker();
    const u = new URL(ctx.url);
    const related: string[] = [];
    doc.querySelectorAll(".related-queries .label-text, .fe-related-queries .label-text").forEach((el) => {
      const t = clean(el.textContent, 120);
      if (t && related.length < 25) related.push(t);
    });
    return {
      pageType: "trend",
      pageTitle: clean(doc.title, 300),
      trend: {
        query: o.set("trend.query", clean(u.searchParams.get("q"), 200), "observed"),
        region: o.set("trend.region", clean(u.searchParams.get("geo"), 60) ?? "Worldwide", u.searchParams.get("geo") ? "observed" : "inferred"),
        period: o.set("trend.period", clean(u.searchParams.get("date"), 60) ?? "past 12 months", u.searchParams.get("date") ? "observed" : "inferred"),
        values: [],
        relatedQueries: o.set("trend.relatedQueries", related, "observed") ?? [],
      },
      fieldOrigins: o.origins,
      unavailable: ["trend.values"],
      notes: "Trend values are drawn as a chart — paste them from the CSV download if you want them stored. Search interest is never treated as sales.",
    };
  },
};
