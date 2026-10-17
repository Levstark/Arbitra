import { attrOf, clean, currencyFromDomain, currencyFromText, OriginTracker, parseAmount, parseCount, parseStars, textOf, type Doc } from "./dom";
import type { SourceListFields, SourceListItem } from "../contract";
import type { AdapterContext, AdapterOutput, PageAdapter } from "./types";

/**
 * Amazon LIST pages — search results and Best Sellers / New Releases / Movers & Shakers
 * (publicly visible data only). Supply-side discovery for the Opportunity Radar.
 *
 * Reads ONLY each product tile: ASIN, title, price, star rating, rating count, list rank, badge,
 * "bought in past month" text, sponsored flag and image. It never reads the header ("Deliver to
 * <name / postcode>"), the account menu, the basket or anything personal, and it does nothing
 * else on the page. A rank or "bought in past month" is Amazon's own signal — never eBay demand.
 */

const AMAZON_HOST = /(^|\.)amazon\.(co\.uk|com|de|fr|it|es|ca|com\.au|nl|ie|se|pl|com\.be)$/;
const STORE_NAMES: Record<string, string> = { "amazon.co.uk": "Amazon UK", "amazon.com": "Amazon US", "amazon.de": "Amazon DE", "amazon.fr": "Amazon FR", "amazon.it": "Amazon IT", "amazon.es": "Amazon ES", "amazon.ca": "Amazon CA", "amazon.com.au": "Amazon AU", "amazon.nl": "Amazon NL", "amazon.ie": "Amazon IE" };
const ASIN = /^[A-Z0-9]{10}$/;

export function amazonListKind(u: URL): SourceListFields["kind"] | null {
  if (!AMAZON_HOST.test(u.hostname)) return null;
  const p = u.pathname;
  if (p === "/s" || p.startsWith("/s/")) return u.searchParams.get("k") || u.searchParams.get("rh") || u.searchParams.get("i") ? "search" : null;
  if (/\/(gp\/bestsellers|zgbs)(\/|$)/i.test(p) || /\/Best-Sellers-/i.test(p)) return "bestsellers";
  if (/\/(gp\/new-releases|zgnr)(\/|$)/i.test(p) || /\/New-Releases-/i.test(p)) return "new_releases";
  if (/\/(gp\/movers-and-shakers|zgms)(\/|$)/i.test(p) || /\/Movers-Shakers-/i.test(p)) return "movers";
  return null;
}

/** The product tiles on the page, in page order (search results never include sponsored-brand carousels). */
function tiles(doc: Doc, kind: SourceListFields["kind"]): Element[] {
  if (kind === "search") return [...doc.querySelectorAll('[data-component-type="s-search-result"][data-asin]')];
  const roots = [...doc.querySelectorAll('[id^="gridItemRoot"], [id^="p13n-asin-index-"], .zg-grid-general-faceout, li.zg-item-immersion')];
  const out: Element[] = [];
  const seen = new Set<string>();
  for (const r of roots) {
    const el = r.matches("[data-asin]") ? r : r.querySelector("[data-asin]");
    const asin = el?.getAttribute("data-asin")?.toUpperCase() ?? "";
    if (!el || !ASIN.test(asin) || seen.has(asin)) continue;
    seen.add(asin);
    out.push(r);
  }
  return out;
}

function asinOf(tile: Element): string | null {
  const own = tile.getAttribute("data-asin") ?? tile.querySelector("[data-asin]")?.getAttribute("data-asin") ?? "";
  if (ASIN.test(own.toUpperCase())) return own.toUpperCase();
  const href = tile.querySelector('a[href*="/dp/"]')?.getAttribute("href") ?? "";
  return href.match(/\/dp\/([A-Z0-9]{10})/i)?.[1]?.toUpperCase() ?? null;
}

function titleOf(tile: Element): string | null {
  const t =
    textOf(tile, ["h2 span", "h2 a span", "[data-cy='title-recipe'] h2", "h2"], 300) ??
    textOf(tile, ['a[href*="/dp/"] [class*="line-clamp"]', '[class*="p13n-sc-truncate"]', '[class*="p13n-sc-css-line-clamp"]'], 300) ??
    clean(tile.querySelector("img[alt]")?.getAttribute("alt"), 300);
  return t && t.length > 2 ? t : null;
}

export const amazonListAdapter: PageAdapter = {
  id: "amazon_list",
  version: 1,
  label: "Amazon search / Best Sellers list",
  matches: (u) => amazonListKind(u) !== null,
  extract(doc: Doc, ctx: AdapterContext): AdapterOutput {
    const o = new OriginTracker();
    const u = new URL(ctx.url);
    const kind = amazonListKind(u) ?? "search";
    const host = u.hostname.replace(/^www\./, "");
    const store = STORE_NAMES[host] ?? host;
    const items: SourceListItem[] = [];
    const seen = new Set<string>();
    tiles(doc, kind).forEach((tile, i) => {
      const asin = asinOf(tile);
      const title = titleOf(tile);
      if (!asin || !title || seen.has(asin)) return;
      seen.add(asin);
      const priceText = textOf(tile, [".a-price:not(.a-text-price) .a-offscreen", '[class*="p13n-sc-price"]', ".a-color-price"], 60);
      const price = parseAmount(priceText);
      const rankText = textOf(tile, [".zg-bdg-text", '[class*="zg-bdg"]'], 10);
      const rank = rankText ? Number(rankText.replace(/[^0-9]/g, "")) || null : null;
      const sponsored = Boolean(tile.querySelector(".puis-sponsored-label-text, .s-sponsored-label-text, [aria-label='Sponsored']")) || /^\s*Sponsored\b/.test(tile.textContent ?? "");
      const bought = [...tile.querySelectorAll("span")].map((s) => clean(s.textContent, 120)).find((t) => t && /bought in (the )?past (month|week)/i.test(t)) ?? null;
      const img = attrOf(tile, ["img.s-image", "img"], "src");
      items.push({
        asin,
        title,
        url: `${u.protocol}//${u.hostname}/dp/${asin}`,
        price,
        currency: price !== null ? (currencyFromText(priceText) ?? currencyFromDomain(host)) : null,
        rating: parseStars(textOf(tile, [".a-icon-alt", "[aria-label*='out of 5 stars']"], 80) ?? attrOf(tile, ["[aria-label*='out of 5 stars']"], "aria-label", 80)),
        reviewCount: parseCount(attrOf(tile, ["[aria-label$='ratings']", "[aria-label$='rating']"], "aria-label", 60) ?? textOf(tile, ["a[href*='customerReviews'] span", "a[href*='product-reviews'] span.a-size-small", ".s-underline-text"], 40)),
        rank: kind === "search" ? null : rank,
        badge: textOf(tile, [".a-badge-text", "[class*='a-badge-label'] span"], 60),
        salesIndicator: bought,
        sponsored,
        imageUrl: img && /^https?:\/\//.test(img) ? img : null,
        position: i + 1,
      });
    });
    const query = kind === "search" ? clean(u.searchParams.get("k"), 200) : null;
    const listName = textOf(doc, ["h1", "#zg_banner_text", ".zg-banner-text"], 200) ?? (query ? `${store} search “${query}”` : null);
    const pageNumber = Number(u.searchParams.get("page") ?? u.searchParams.get("pg") ?? "") || null;
    o.set("sourceList.items", items, "observed");
    o.set("sourceList.listName", listName, "observed");
    const sourceList: SourceListFields = { kind, store, query, listName, pageNumber, items };
    return {
      pageType: "source_list",
      pageTitle: clean(doc.title, 300),
      sourceList,
      fieldOrigins: o.origins,
      notes: items.length ? null : "No product tiles were found on this page — scroll until the products load, then try again.",
    };
  },
};
