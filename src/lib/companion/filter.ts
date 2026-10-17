import { redactText } from "@/lib/ingestion/privacy";
import { completeness, fieldValue, type BrowserCapture, type FieldOrigin } from "./contract";
import { sanitizeCaptureUrl, stripPersonalText } from "./guard";

/**
 * Server-side privacy filter for browser captures (the extension already filtered on the
 * device; the server never trusts that). Pure, so it is unit-tested directly.
 *
 *  - every free-text field loses emails / phone numbers; delivery, availability, notes and
 *    review excerpts also lose delivery addresses and postcodes;
 *  - every link is re-sanitised (http(s), no credentials, no tracking/session params, no
 *    private hosts) or dropped;
 *  - field origins are kept only for fields that are present; manual/pasted captures are
 *    USER SUPPLIED throughout; missing core fields are recomputed (never trusted from the client).
 */

const txt = (s: string | null | undefined, max = 500) => {
  if (!s) return null;
  const t = redactText(s).replace(/\[removed\]/g, "").replace(/\s{2,}/g, " ").trim();
  return t ? t.slice(0, max) : null;
};
const personal = (s: string | null | undefined, max = 500) => {
  const t = stripPersonalText(s);
  return t ? txt(t, max) : null;
};
const link = (u: string | null | undefined) => {
  if (!u) return null;
  const r = sanitizeCaptureUrl(u);
  return r.ok ? r.url : null;
};
const imageLink = (u: string | null | undefined) => {
  if (!u) return null;
  try {
    const p = new URL(u);
    if (p.protocol !== "https:" && p.protocol !== "http:") return null;
    if (p.username || p.password) return null;
    if (/^(localhost|127\.|10\.|192\.168\.)|\.(local|internal)$/i.test(p.hostname)) return null;
    return `${p.protocol}//${p.host}${p.pathname}`.slice(0, 1000);
  } catch {
    return null;
  }
};

export interface FilteredCapture {
  capture: BrowserCapture;
  url: string;
  domain: string;
  origins: Record<string, FieldOrigin>;
  unavailable: string[];
  confidence: number;
}

export function filterCapture(c: BrowserCapture): { ok: true; value: FilteredCapture } | { ok: false; reason: string } {
  const safe = sanitizeCaptureUrl(c.source.url);
  if (!safe.ok) return { ok: false, reason: safe.reason };
  const product = c.product
    ? {
        ...c.product,
        title: txt(c.product.title, 300),
        url: link(c.product.url) ?? safe.url,
        brand: txt(c.product.brand, 120),
        model: txt(c.product.model, 120), mpn: txt(c.product.mpn, 120), colour: txt(c.product.colour, 80), size: txt(c.product.size, 80), material: txt(c.product.material, 120),
        category: txt(c.product.category, 300),
        imageUrl: imageLink(c.product.imageUrl),
        availabilityText: personal(c.product.availabilityText, 200),
        deliveryEstimate: personal(c.product.deliveryEstimate, 200),
        seller: txt(c.product.seller, 160),
        sellerRating: txt(c.product.sellerRating, 80),
        variation: txt(c.product.variation, 200),
        features: c.product.features.map((f) => txt(f, 300)).filter((f): f is string => Boolean(f)),
        salesIndicator: txt(c.product.salesIndicator, 120),
      }
    : null;
  const listing = c.listing ? { ...c.listing, title: txt(c.listing.title, 300), condition: txt(c.listing.condition, 80), seller: txt(c.listing.seller, 160), soldIndicator: txt(c.listing.soldIndicator, 120), availableIndicator: txt(c.listing.availableIndicator, 120) } : null;
  const reviews = c.reviews
    ? {
        ...c.reviews,
        excerpts: c.reviews.excerpts.map((e) => personal(e, 500)).filter((e): e is string => Boolean(e)),
        positiveThemes: c.reviews.positiveThemes.map((e) => txt(e, 160)).filter((e): e is string => Boolean(e)),
        complaints: c.reviews.complaints.map((e) => txt(e, 160)).filter((e): e is string => Boolean(e)),
        recurringProblems: c.reviews.recurringProblems.map((e) => txt(e, 160)).filter((e): e is string => Boolean(e)),
      }
    : null;
  const supplier = c.supplier ? { ...c.supplier, name: txt(c.supplier.name, 120), url: link(c.supplier.url), deliveryEstimate: personal(c.supplier.deliveryEstimate, 200), variation: txt(c.supplier.variation, 200) } : null;
  const trend = c.trend ? { ...c.trend, query: txt(c.trend.query, 200), region: txt(c.trend.region, 60), period: txt(c.trend.period, 60), relatedQueries: c.trend.relatedQueries.map((e) => txt(e, 120)).filter((e): e is string => Boolean(e)), relatedTopics: c.trend.relatedTopics.map((e) => txt(e, 120)).filter((e): e is string => Boolean(e)) } : null;
  // results pages: titles/sellers/notes are free text; links re-sanitised; nothing personal is on them
  const results = c.results
    ? {
        ...c.results,
        query: txt(c.results.query, 200),
        items: c.results.items
          .map((i) => ({ ...i, title: txt(i.title, 300) ?? "", url: link(i.url), condition: txt(i.condition, 80), seller: txt(i.seller, 160), identifiers: i.identifiers ? { brand: txt(i.identifiers.brand, 120), model: txt(i.identifiers.model, 120), mpn: txt(i.identifiers.mpn, 120), gtin: i.identifiers.gtin ?? null } : undefined, endedText: txt(i.endedText, 80), quantitySoldText: txt(i.quantitySoldText, 60) }))
          .filter((i) => i.title),
      }
    : null;
  // supplier list pages: product titles only; links rebuilt from the ASIN on the page's own store; images stripped of query strings
  const sourceList = c.sourceList
    ? {
        ...c.sourceList,
        store: txt(c.sourceList.store, 60),
        query: txt(c.sourceList.query, 200),
        listName: txt(c.sourceList.listName, 200),
        items: c.sourceList.items
          .map((i) => ({ ...i, title: txt(i.title, 300) ?? "", url: link(i.url) ?? `https://${safe.domain.startsWith("amazon.") ? `www.${safe.domain}` : safe.domain}/dp/${i.asin}`, badge: txt(i.badge, 60), salesIndicator: txt(i.salesIndicator, 120), imageUrl: imageLink(i.imageUrl) }))
          .filter((i) => i.title),
      }
    : null;
  const capture: BrowserCapture = {
    ...c,
    results,
    sourceList,
    source: { url: safe.url, domain: safe.domain, pageTitle: txt(c.source.pageTitle, 300) },
    product,
    listing,
    reviews,
    supplier,
    trend,
    notes: personal(c.notes, 1000),
  };
  const sections = { product, listing, reviews, supplier, trend, results, sourceList } as Parameters<typeof fieldValue>[0];
  const userOnly = c.captureMethod === "manual_entry" || c.captureMethod === "paste";
  const origins: Record<string, FieldOrigin> = {};
  for (const [path, origin] of Object.entries(c.fieldOrigins)) {
    if (!/^(product|listing|reviews|supplier|trend|results|sourceList)\.[A-Za-z]+$/.test(path)) continue;
    const v = fieldValue(sections, path);
    if (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length)) continue;
    origins[path] = userOnly ? "user_supplied" : origin;
  }
  if (userOnly) {
    for (const sec of ["product", "listing", "reviews", "supplier", "trend"] as const) {
      const o = capture[sec] as Record<string, unknown> | null;
      if (!o) continue;
      for (const [k, v] of Object.entries(o)) if (v !== null && v !== "" && !(Array.isArray(v) && !v.length)) origins[`${sec}.${k}`] = "user_supplied";
    }
  }
  const comp = completeness(sections, c.pageType);
  const unavailable = [...new Set([...comp.missing, ...c.unavailable.filter((p) => /^(product|listing|reviews|supplier|trend|results|sourceList)\.[A-Za-z]+$/.test(p) && (fieldValue(sections, p) === null || fieldValue(sections, p) === undefined))])];
  return { ok: true, value: { capture, url: safe.url, domain: safe.domain, origins, unavailable, confidence: comp.confidence } };
}
