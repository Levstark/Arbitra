import { stripPersonalText } from "../guard";
import { attrOf, clean, currencyFromDomain, currencyFromText, deliveryDays, OriginTracker, parseAmount, parseCount, parseStars, starRow, stockFromText, textOf, validateStarDistribution, type Doc, type StarDistributionResult } from "./dom";
import type { AdapterContext, AdapterOutput, PageAdapter } from "./types";

/**
 * Amazon product pages (publicly visible data only).
 *
 * Reads ONLY the product elements below. It never reads the "Deliver to <name / postcode>"
 * location widget, the account menu, the basket, buy-box forms or reviewer names, and it does
 * nothing else on the page (no clicks, no navigation, no purchasing).
 */

const AMAZON_HOST = /(^|\.)amazon\.(co\.uk|com|de|fr|it|es|ca|com\.au|nl|ie|se|pl|com\.be)$/;
const PRODUCT_PATH = /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:[/?]|$)/i;

const STORE_NAMES: Record<string, string> = {
  "amazon.co.uk": "Amazon UK",
  "amazon.com": "Amazon US",
  "amazon.de": "Amazon DE",
  "amazon.fr": "Amazon FR",
  "amazon.it": "Amazon IT",
  "amazon.es": "Amazon ES",
  "amazon.ca": "Amazon CA",
  "amazon.com.au": "Amazon AU",
  "amazon.nl": "Amazon NL",
  "amazon.ie": "Amazon IE",
};

const PRICE_SELECTORS = [
  "#corePriceDisplay_desktop_feature_div .priceToPay .a-offscreen",
  "#corePriceDisplay_desktop_feature_div .a-price:not(.a-text-price) .a-offscreen",
  "#corePrice_feature_div .a-price:not(.a-text-price) .a-offscreen",
  "#corePrice_desktop .a-price:not(.a-text-price) .a-offscreen",
  "#apex_desktop .a-price:not(.a-text-price) .a-offscreen",
  "#priceblock_dealprice",
  "#priceblock_ourprice",
  "#price_inside_buybox",
  "#newBuyBoxPrice",
];
const PREVIOUS_PRICE_SELECTORS = [
  "#corePriceDisplay_desktop_feature_div .basisPrice .a-offscreen",
  "#corePriceDisplay_desktop_feature_div .a-text-price .a-offscreen",
  "#corePrice_desktop .a-text-price .a-offscreen",
  "#priceblock_listprice",
];
const DELIVERY_SELECTORS = [
  "#mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE_LARGE",
  "#mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE",
  "#deliveryBlockMessage",
  "#delivery-message",
  "#ddmDeliveryMessage",
];
const SELLER_SELECTORS = [
  "#sellerProfileTriggerId",
  '[offer-display-feature-name="desktop-merchant-info"] .offer-display-feature-text-message',
  "#merchantInfoFeature_feature_div .offer-display-feature-text-message",
  "#merchant-info a",
  "#merchant-info",
];

/** Key/value rows from the product details / overview tables. */
function detailRows(doc: Doc): Map<string, string> {
  const out = new Map<string, string>();
  doc.querySelectorAll("#productDetails_detailBullets_sections1 tr, #productDetails_techSpec_section_1 tr, #productOverview_feature_div tr, #poExpander tr").forEach((tr) => {
    const k = clean(tr.querySelector("th, td:first-child")?.textContent, 80);
    const v = clean(tr.querySelector("td:last-child")?.textContent, 200);
    if (k && v && k !== v) out.set(k.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim(), v);
  });
  doc.querySelectorAll("#detailBullets_feature_div li").forEach((li) => {
    const k = clean(li.querySelector(".a-text-bold")?.textContent, 80);
    const full = clean(li.textContent, 300);
    if (k && full) out.set(k.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim(), clean(full.slice(full.indexOf(k) + k.length).replace(/^[\s:‏‎]+/, ""), 200) ?? "");
  });
  return out;
}

function brandFrom(doc: Doc, rows: Map<string, string>): string | null {
  const row = rows.get("brand") ?? rows.get("brand name") ?? rows.get("manufacturer");
  if (row) return row;
  const byline = textOf(doc, ["#bylineInfo"], 160);
  if (!byline) return null;
  const m = byline.match(/^visit the (.+?) store$/i) ?? byline.match(/^brand:\s*(.+)$/i);
  return clean(m ? m[1] : byline, 120);
}

/**
 * Star histogram rows. Each row is read on its own (star level from its label or link, percentage
 * from its own text, aria-label or meter) and the whole histogram is validated — an inconsistent
 * one (e.g. every level showing the same %) is rejected, never shown as observed data.
 */
function distribution(doc: Doc): StarDistributionResult {
  const rows: Array<{ star: number; pct: number }> = [];
  const seen = new Set<unknown>();
  doc.querySelectorAll("#histogramTable > tbody > tr, #histogramTable > tr, #histogramTable > li, #histogramTable tr.a-histogram-row, .a-histogram-row, [data-hook='rating-histogram'] li").forEach((row) => {
    if (seen.has(row)) return;
    seen.add(row);
    const linkEl = row.querySelector("a[aria-label], a[href*='filterByStar']");
    const label = [row.getAttribute("aria-label"), linkEl?.getAttribute("aria-label")].filter(Boolean).join(" ");
    const href = linkEl?.getAttribute("href") ?? row.getAttribute("href") ?? "";
    const meter = row.querySelector("[role='progressbar'][aria-valuenow], .a-meter[aria-valuenow]")?.getAttribute("aria-valuenow") ?? null;
    const r = starRow(clean(row.textContent, 200) ?? "", label, href, meter);
    if (r) rows.push(r);
  });
  return validateStarDistribution(rows);
}

export const amazonAdapter: PageAdapter = {
  id: "amazon",
  version: 1,
  label: "Amazon product page",
  matches: (u) => AMAZON_HOST.test(u.hostname) && PRODUCT_PATH.test(u.pathname),
  extract(doc: Doc, ctx: AdapterContext): AdapterOutput {
    const o = new OriginTracker();
    const u = new URL(ctx.url);
    const rows = detailRows(doc);
    const host = u.hostname.replace(/^www\./, "");

    const title = o.set("product.title", textOf(doc, ["#productTitle", "#title"], 300), "observed");
    const asin = o.set("product.asin", u.pathname.match(PRODUCT_PATH)?.[1]?.toUpperCase() ?? (rows.get("asin")?.match(/^[A-Z0-9]{10}$/)?.[0] ?? null), "observed");
    const priceText = textOf(doc, PRICE_SELECTORS, 60);
    const price = o.set("product.price", parseAmount(priceText), "observed");
    const prevText = textOf(doc, PREVIOUS_PRICE_SELECTORS, 60);
    const prev = parseAmount(prevText);
    const previousPrice = o.set("product.previousPrice", prev !== null && price !== null && prev > price ? prev : null, "observed");
    const symbolCurrency = currencyFromText(priceText);
    const currency = symbolCurrency ? o.set("product.currency", symbolCurrency, "observed") : o.set("product.currency", price !== null ? currencyFromDomain(host) : null, "inferred");

    const availabilityText = o.set("product.availabilityText", stripPersonalText(textOf(doc, ["#availability", "#outOfStock", "#availability_feature_div"], 200)), "observed");
    const availability = o.set("product.availability", stockFromText(availabilityText) ?? (textOf(doc, ["#outOfStock"]) ? "out_of_stock" : null), "inferred");

    const deliveryEstimate = o.set("product.deliveryEstimate", stripPersonalText(textOf(doc, DELIVERY_SELECTORS, 200)), "observed");
    const dd = deliveryDays(deliveryEstimate, ctx.now);
    const deliveryDaysMin = o.set("product.deliveryDaysMin", dd.min, "inferred");
    const deliveryDaysMax = o.set("product.deliveryDaysMax", dd.max, "inferred");
    let shipping: number | null = null;
    if (deliveryEstimate) {
      if (/\bfree\b/i.test(deliveryEstimate)) shipping = 0;
      else {
        const m = deliveryEstimate.match(/([£€$]\s?\d+(?:[.,]\d{2})?)\s*(?:delivery|shipping|postage)/i);
        if (m) shipping = parseAmount(m[1]);
      }
    }
    const shippingCost = o.set("product.shippingCost", shipping, "inferred");

    const seller = o.set("product.seller", clean(textOf(doc, SELLER_SELECTORS, 160)?.replace(/^sold by\s*/i, ""), 160), "observed");
    const starRating = o.set("product.starRating", parseStars(attrOf(doc, ["#acrPopover"], "title", 80) ?? textOf(doc, ["#acrPopover .a-icon-alt", "#averageCustomerReviews .a-icon-alt", 'i[data-hook="average-star-rating"] .a-icon-alt'], 80)), "observed");
    const reviewCount = o.set("product.reviewCount", parseCount(textOf(doc, ["#acrCustomerReviewText", '[data-hook="total-review-count"]'], 80)), "observed");
    const model = o.set("product.model", rows.get("item model number") ?? rows.get("model number") ?? rows.get("model name") ?? null, "observed");
    const mpn = o.set("product.mpn", rows.get("manufacturer part number") ?? rows.get("part number") ?? null, "observed");
    const colour = o.set("product.colour", rows.get("colour") ?? rows.get("color") ?? textOf(doc, ["#variation_color_name .selection"], 80), "observed");
    const size = o.set("product.size", rows.get("size") ?? textOf(doc, ["#variation_size_name .selection"], 80), "observed");
    const material = o.set("product.material", rows.get("material") ?? null, "observed");
    const brand = o.set("product.brand", brandFrom(doc, rows), "observed");
    const crumbs: string[] = [];
    doc.querySelectorAll("#wayfinding-breadcrumbs_feature_div li a").forEach((a) => {
      const t = clean(a.textContent, 80);
      if (t) crumbs.push(t);
    });
    const category = o.set("product.category", crumbs.length ? crumbs.join(" › ").slice(0, 300) : null, "observed");
    const img = attrOf(doc, ["#landingImage", "#imgBlkFront", "#main-image"], "data-old-hires") ?? attrOf(doc, ["#landingImage", "#imgBlkFront", "#main-image"], "src");
    const imageUrl = o.set("product.imageUrl", img && /^https?:\/\//.test(img) ? img : null, "observed");
    const variationParts = ["#variation_color_name .selection", "#variation_size_name .selection", "#variation_style_name .selection", "#variation_pattern_name .selection"].map((s) => textOf(doc, [s], 80)).filter(Boolean);
    const variation = o.set("product.variation", variationParts.length ? variationParts.join(" / ") : null, "observed");
    const features: string[] = [];
    doc.querySelectorAll("#feature-bullets li span.a-list-item, #feature-bullets li").forEach((li) => {
      const t = clean(li.textContent, 300);
      if (t && features.length < 8 && !features.includes(t)) features.push(t);
    });
    o.set("product.features", features, "observed");
    const salesText = textOf(doc, ["#social-proofing-faceout-title-tk_bought", "#socialProofingAsinFaceout_feature_div"], 120);
    const salesIndicator = o.set("product.salesIndicator", salesText && /bought in (the )?past/i.test(salesText) ? salesText : null, "observed");
    const gtinRaw = rows.get("ean") ?? rows.get("upc") ?? rows.get("gtin") ?? null;
    const gtin = o.set("product.gtin", gtinRaw?.match(/\b\d{8,14}\b/)?.[0] ?? null, "observed");

    // reviews: summary always (it's on the product page); excerpts only if the user opted in
    const hist = distribution(doc);
    const dist = hist.distribution;
    const excerpts: string[] = [];
    if (ctx.includeReviewExcerpts) {
      doc.querySelectorAll('[data-hook="review-body"], .review-text-content').forEach((el) => {
        const t = stripPersonalText(clean(el.textContent, 500));
        if (t && excerpts.length < 5) excerpts.push(t.slice(0, 300));
      });
    }
    const reviews =
      starRating !== null || reviewCount !== null || dist
        ? {
            averageRating: o.set("reviews.averageRating", starRating, "observed"),
            reviewCount: o.set("reviews.reviewCount", reviewCount, "observed"),
            distribution: o.set("reviews.distribution", dist, "observed"),
            excerpts: o.set("reviews.excerpts", excerpts, "observed") ?? [],
          }
        : null;

    const supplier = {
      name: o.set("supplier.name", STORE_NAMES[host] ?? `Amazon (${host})`, "inferred"),
      url: ctx.url,
      price,
      postage: shippingCost,
      currency,
      availability,
      deliveryEstimate,
      deliveryDaysMax,
      variation,
    };

    const unavailable = ["product.sellerRating", ...(previousPrice === null ? ["product.previousPrice"] : []), ...(ctx.includeReviewExcerpts ? [] : ["reviews.excerpts"]), ...(dist === null ? ["reviews.distribution"] : [])];
    return {
      pageType: "product",
      pageTitle: clean(doc.title, 300),
      product: { title, model, mpn, colour, size, material, url: ctx.url, productId: asin, asin, gtin, brand, category, imageUrl, price, previousPrice, currency, availability, availabilityText, deliveryEstimate, deliveryDaysMin, deliveryDaysMax, shippingCost, seller, reviewCount, starRating, variation, features, salesIndicator },
      reviews,
      supplier,
      fieldOrigins: o.origins,
      unavailable,
      notes: hist.rejected ? `Rating distribution not captured: the page's star histogram looked unreliable (${hist.rejected}).` : null,
    };
  },
};
