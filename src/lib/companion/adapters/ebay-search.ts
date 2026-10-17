import type { ResultItem } from "../contract";
import { clean, currencyFromDomain, currencyFromText, OriginTracker, parseAmount, type Doc } from "./dom";
import type { AdapterContext, AdapterOutput, PageAdapter } from "./types";

/**
 * Public eBay results pages — normal search, SOLD items and COMPLETED items (/sch/…).
 *
 * Reads only what each result visibly shows (title, item link, price, postage, condition,
 * seller, sold/ended date, "N sold", Best Offer, Sponsored, position) from the page the user
 * is viewing, when they click capture. Nothing is fetched, no other page is opened, and the
 * page's own filters (sold, completed, condition, sort, page) are recorded with the rows.
 * Works with both the classic (.s-item) and the newer card (.s-card) layouts; anything not
 * shown stays null.
 */

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };

/** "Sold  12 Oct 2026", "Ended 3 Sept 2026", "Sold Oct 12, 2026" → ISO date (UTC midnight). */
export function parseEbayDate(text: string | null): string | null {
  if (!text) return null;
  const t = text.replace(/\s+/g, " ");
  let m = t.match(/(\d{1,2})\s+([A-Za-z]{3,5})\.?\s+(\d{4})/);
  let day: number;
  let mon: number | undefined;
  let year: number;
  if (m) {
    day = Number(m[1]);
    mon = MONTHS[m[2].toLowerCase()];
    year = Number(m[3]);
  } else {
    m = t.match(/([A-Za-z]{3,5})\.?\s+(\d{1,2}),?\s+(\d{4})/);
    if (!m) return null;
    mon = MONTHS[m[1].toLowerCase()];
    day = Number(m[2]);
    year = Number(m[3]);
  }
  if (mon === undefined || day < 1 || day > 31 || year < 2000 || year > 2100) return null;
  const d = new Date(Date.UTC(year, mon, day));
  return d.getUTCDate() === day ? d.toISOString() : null;
}

/** "23 sold", "1.2K sold", "10K+ sold" → 23 / 1200 / 10000 (a lifetime counter, never dated sales). */
export function parseSoldCount(text: string | null): number | null {
  if (!text) return null;
  const m = text.match(/(\d[\d.,]*)\s*([kKmM])?\+?\s*sold/);
  if (!m) return null;
  const base = Number(m[1].replace(/,(?=\d{3}\b)/g, "").replace(",", "."));
  if (!Number.isFinite(base)) return null;
  const mult = m[2] ? (/[kK]/.test(m[2]) ? 1_000 : 1_000_000) : 1;
  return Math.round(base * mult);
}

/** "1,234 results for …", "60+ results" → 1234 / 60 (a "+" figure is a minimum). */
export function parseResultCount(text: string | null): number | null {
  if (!text) return null;
  const m = text.replace(/\s+/g, " ").match(/(\d[\d,.]*)\s*([kKmM])?\s*\+?\s*results?/i);
  if (!m) return null;
  const v = Number(m[1].replace(/[,.](?=\d{3}\b)/g, "")) * (m[2] ? /k/i.test(m[2]) ? 1000 : 1000000 : 1);
  return Number.isFinite(v) ? v : null;
}

const ITEM_SELECTORS = ["li.s-item", "li.s-card", "div.s-item", "div.s-card"];
const txt = (el: Element | null | undefined, max = 300) => clean(el?.textContent ?? null, max);
function pick(el: Element, selectors: string[], max = 300): string | null {
  for (const s of selectors) {
    const t = txt(el.querySelector(s), max);
    if (t) return t;
  }
  return null;
}

function itemIdOf(el: Element): { id: string | null; url: string | null } {
  const attr = el.getAttribute("data-listingid") ?? el.getAttribute("data-itemid");
  const link = el.querySelector("a.s-item__link, a.su-link, a[href*='/itm/']");
  const href = link?.getAttribute("href") ?? null;
  const id = (attr && /^\d{9,15}$/.test(attr) ? attr : null) ?? href?.match(/\/itm\/(?:[^/?#]+\/)?(\d{9,15})/)?.[1] ?? null;
  return { id, url: id ? `https://www.ebay.co.uk/itm/${id}` : null };
}

function postageOf(el: Element): { value: number | null; text: string | null } {
  const text = pick(el, [".s-item__shipping", ".s-item__logisticsCost", ".s-item__freeXDays", ".s-card__shipping"], 120) ?? [...el.querySelectorAll(".s-card__attribute-row, .su-styled-text")].map((n) => txt(n, 120)).find((t) => t && /postage|delivery|shipping/i.test(t)) ?? null;
  if (!text) return { value: null, text: null };
  if (/free\s+(postage|delivery|shipping)/i.test(text)) return { value: 0, text };
  if (/not specified|collection only|collection in person/i.test(text)) return { value: null, text };
  return { value: parseAmount(text), text };
}

function sellerTextOf(el: Element): string | null {
  return pick(el, [".s-item__seller-info-text", ".s-item__seller-info", ".s-card__seller"], 160) ?? [...el.querySelectorAll(".s-card__attribute-row, .su-styled-text")].map((n) => txt(n, 160)).find((x) => x && /\d+(?:\.\d)?%\s*positive|\(\d[\d,.]*[kK]?\)/.test(x)) ?? null;
}

function sellerOf(el: Element): string | null {
  const t = sellerTextOf(el);
  if (!t) return null;
  const name = t.replace(/^seller:\s*/i, "").split(/\s|\(/)[0];
  return name && name.length >= 2 && name.length <= 64 ? name : null;
}

/** Only explicitly displayed card labels qualify; identifiers are never guessed from prices or counters. */
function identifiersOf(el: Element): NonNullable<ResultItem["identifiers"]> {
  const result: NonNullable<ResultItem["identifiers"]> = {};
  for (const row of el.querySelectorAll(".s-item__detail, .s-item__details, .s-card__attribute-row")) {
    const text = txt(row, 400);
    if (!text || row.getAttribute("aria-hidden") === "true" || row.hasAttribute("hidden")) continue;
    for (const match of text.matchAll(/(?:^|[|;·])\s*(Brand|Model|MPN|GTIN|EAN|UPC)\s*:\s*([^|;·]+)/gi)) {
      const field = /gtin|ean|upc/i.test(match[1]) ? "gtin" : match[1].toLowerCase() as "brand" | "model" | "mpn";
      const value = match[2].trim().slice(0, 120);
      if (value && (field !== "gtin" || /^\d{8,14}$/.test(value))) result[field] = value;
    }
  }
  return result;
}

function feedbackOf(el: Element): { sellerFeedbackPct: number | null; sellerFeedbackScore: number | null } {
  const text = sellerTextOf(el) ?? "";
  const pct = text.match(/(\d{1,3}(?:\.\d+)?)%\s*positive/i);
  const score = text.match(/\((\d[\d,.]*\s*[kKmM]?)\)/);
  const percent = pct ? Number(pct[1]) : null;
  return { sellerFeedbackPct: percent !== null && percent <= 100 ? percent : null, sellerFeedbackScore: score ? parseSoldCount(`${score[1]} sold`) : null };
}

export function extractResultItems(doc: Doc, ctx: { domain: string; kind: "search" | "sold" | "completed" }): ResultItem[] {
  const seen = new Set<Element>();
  const els: Element[] = [];
  for (const sel of ITEM_SELECTORS) doc.querySelectorAll(sel).forEach((e) => {
    if (!seen.has(e) && ![...seen].some((p) => p.contains(e))) {
      seen.add(e);
      els.push(e);
    }
  });
  const out: ResultItem[] = [];
  for (const el of els) {
    const rawTitle = pick(el, [".s-item__title", ".s-card__title", "[role=heading]", "h3"], 400);
    const title = rawTitle?.replace(/^(new listing|sponsored)\s*/i, "").replace(/\s*opens in a new window or tab$/i, "").trim().slice(0, 300) ?? null;
    if (!title || /^shop on ebay$/i.test(title)) continue; // eBay's placeholder first card
    const { id, url } = itemIdOf(el);
    const priceText = pick(el, [".s-item__price", ".s-card__price"], 80);
    // a price range ("£10.00 to £15.00") is a multi-variation listing — no single price
    const price = priceText && /\bto\b/i.test(priceText) ? null : parseAmount(priceText);
    const currency = currencyFromText(priceText) ?? (price !== null ? currencyFromDomain(ctx.domain) : null);
    const postage = postageOf(el);
    const allText = clean(el.textContent, 2000) ?? "";
    const endedText = pick(el, [".s-item__caption--signal", ".s-item__title--tagblock .POSITIVE", ".s-item__title--tagblock .NEGATIVE", ".s-item__ended-date", ".s-item__endedDate", ".s-card__caption"], 80) ?? allText.match(/\b(Sold|Ended)\s+\d{1,2}\s+[A-Za-z]{3,5}\.?\s+\d{4}/)?.[0] ?? null;
    const endedAt = parseEbayDate(endedText);
    const status: ResultItem["status"] = ctx.kind === "search" ? "active" : endedText && /^\s*ended/i.test(endedText) ? "unsold" : ctx.kind === "sold" || (endedText && /sold/i.test(endedText)) ? "sold" : "unsold";
    const soldText = pick(el, [".s-item__quantitySold", ".s-item__hotness", ".s-card__hotness"], 60) ?? allText.match(/\b\d[\d.,]*\s*[kKmM]?\+?\s+sold\b/)?.[0] ?? null;
    const bestOffer: ResultItem["bestOffer"] = /best\s*offer\s*accepted/i.test(allText) ? "accepted" : /or\s+best\s+offer/i.test(allText) ? "available" : "none";
    const promoted = Boolean(el.querySelector("[aria-label*='Sponsored'], .s-item__sep [role=text]")) || /(^|\s)Sponsored(\s|$)/.test(allText);
    out.push({
      itemId: id,
      title,
      url,
      price,
      postage: postage.value,
      currency: currency ?? null,
      condition: pick(el, [".SECONDARY_INFO", ".s-item__subtitle .SECONDARY_INFO", ".s-card__subtitle"], 80),
      seller: sellerOf(el),
      ...feedbackOf(el),
      identifiers: identifiersOf(el),
      status,
      endedAt: status === "active" ? null : endedAt,
      endedText: status === "active" ? null : endedText,
      quantitySoldText: soldText && /sold/i.test(soldText) ? soldText : null,
      quantitySold: soldText ? parseSoldCount(soldText) : null,
      bestOffer,
      promoted,
      position: out.length + 1,
    });
    if (out.length >= 240) break;
  }
  return out;
}

export const ebaySearchAdapter: PageAdapter = {
  id: "ebay_search",
  version: 2,
  label: "eBay search results",
  matches: (u) => /(^|\.)ebay\.(co\.uk|com|de|fr|it|es|ca|com\.au|ie)$/.test(u.hostname) && u.pathname.startsWith("/sch/"),
  extract(doc: Doc, ctx: AdapterContext): AdapterOutput {
    const o = new OriginTracker();
    const u = new URL(ctx.url);
    const p = (k: string) => [...u.searchParams.entries()].find(([key]) => key.toLowerCase() === k.toLowerCase())?.[1] ?? null;
    const sold = p("LH_Sold") === "1";
    const completed = p("LH_Complete") === "1";
    const kind: "search" | "sold" | "completed" = sold ? "sold" : completed ? "completed" : "search";
    const filters: Record<string, string> = {};
    for (const [k, v] of u.searchParams) if (k !== "_nkw") filters[k] = v.slice(0, 100);
    const items = extractResultItems(doc, { domain: ctx.domain, kind });
    const countText = [".srp-controls__count-heading", ".srp-controls__count", "h1.srp-controls__count-heading"].map((s) => clean(doc.querySelector(s)?.textContent ?? null, 200)).find(Boolean) ?? null;
    const totalResults = parseResultCount(countText);
    const page = Number(p("_pgn") ?? "1");
    const results = {
      kind,
      query: o.set("results.query", clean(p("_nkw"), 200), "observed"),
      filters,
      pageNumber: Number.isInteger(page) && page >= 1 ? page : 1,
      totalResults: o.set("results.totalResults", totalResults, "observed"),
      // the engine checks the dates itself; it never assumes the sort order from the URL
      sortedByRecent: null,
      items: o.set("results.items", items, "observed") ?? [],
    };
    const dated = items.filter((i) => i.endedAt).length;
    const notes = [
      `${items.length} result${items.length === 1 ? "" : "s"} on this page${totalResults !== null ? ` of ${totalResults.toLocaleString("en-GB")}` : ""}.`,
      kind === "sold" ? `${dated} with a visible sold date. eBay shows about 90 days of sold listings; capture again over time to build history.` : kind === "completed" ? "Completed results include listings that ended without selling." : "Active listings — asking prices, not sold prices.",
      "“N sold” counters are kept as text and never treated as dated sales.",
    ].join(" ");
    return { pageType: "search_results", pageTitle: clean(doc.title, 300), results, fieldOrigins: o.origins, unavailable: totalResults === null ? ["results.totalResults"] : [], notes } as AdapterOutput;
  },
};
