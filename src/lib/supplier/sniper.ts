/**
 * PRODUCT SNIPER / SUPPLIER FINDER / PRODUCT SUBSTITUTION — pure engine.
 *
 * Start from a product that sells on eBay, compare every supplier offer Arbitra holds against it
 * attribute by attribute, cost each offer DELIVERED (supplier price + supplier delivery + your
 * postage + configured costs + fees) and recommend a competitive selling price that still meets
 * your minimums.
 *
 *  - IDENTICAL needs identifier evidence (GTIN or model match) AND a 90+ match with no known
 *    difference. Title similarity alone is never identity.
 *  - A different pack, size, model or colour is never silently "the same": it is a SUBSTITUTE
 *    with every difference listed, and a substitute must never be advertised as the original.
 *  - Unknown costs stay unknown: no supplier delivery, no postage setting → no profit figure.
 *  - Nothing is "verified": offers carry their provenance (capture, import, manual entry, API).
 */

import { extractColours, extractMeasurements, extractPack } from "@/lib/domain/attributes";
import { matchProducts, type MatchResult, type MatchSubject } from "@/lib/domain/matcher";
import { calculateProfit, solvePrice } from "@/lib/domain/profit";
import type { FeeSettings } from "@/lib/domain/settings";

export type OfferClass = "IDENTICAL" | "LIKELY_SAME" | "SUBSTITUTE" | "DIFFERENT";
export const OFFER_CLASS_LABELS: Record<OfferClass, string> = { IDENTICAL: "IDENTICAL — identifier match", LIKELY_SAME: "LIKELY SAME — confirm before buying", SUBSTITUTE: "SUBSTITUTE — not the same product", DIFFERENT: "DIFFERENT PRODUCT" };
export type OfferOrigin = "companion" | "import" | "manual" | "provider";
export const OFFER_ORIGIN_LABELS: Record<OfferOrigin, string> = { companion: "Browser Companion capture", import: "Imported supplier file", manual: "Entered manually", provider: "Supplier API" };
export type SupplierType = "wholesaler" | "distributor" | "manufacturer" | "dropshipper" | "retailer" | null;

export interface SupplierOffer {
  id: string;
  supplier: string;
  title: string;
  url: string | null;
  ref: string | null;
  brand: string | null;
  model: string | null;
  gtin: string | null;
  mpn: string | null;
  variation: string | null;
  imageUrl: string | null;
  price: number | null;
  /** Supplier delivery to you (or to your buyer). null = not shown — never treated as free. */
  postage: number | null;
  currency: string;
  stock: "in_stock" | "low_stock" | "out_of_stock" | "unknown";
  deliveryDaysMax: number | null;
  /** Minimum order quantity, only when the supplier stated it. */
  moq: number | null;
  supplierType: SupplierType;
  /** True / false only when the supplier said so; null = not stated. */
  dropship: boolean | null;
  observedAt: string;
  origin: OfferOrigin;
  attributes: Record<string, string>;
}

export interface SniperTarget {
  title: string;
  brand: string | null;
  model: string | null;
  mpn: string | null;
  gtin: string | null;
  colour: string | null;
  size: string | null;
  material: string | null;
  imageUrl: string | null;
  aspects: Record<string, string>;
  currency: string;
  /** What buyers paid (matched sold results / Product Research). null = no sold evidence. */
  typicalSold: number | null;
  typicalSoldIncludesPostage: boolean;
  /** Lowest current asking price of a matched listing. */
  lowestAsking: number | null;
  competitors: number | null;
  /** The supplier price the product currently uses (for substitution savings). */
  currentSupplierCost: number | null;
}

export interface Economics {
  salePrice: number | null;
  deliveredCost: number | null;
  profit: number | null;
  marginPct: number | null;
  /** Return on cost (profit ÷ total cost). */
  roiPct: number | null;
  breakEven: number | null;
  limitations: string[];
}

export interface ComparisonRow {
  key: string;
  label: string;
  ebay: string | null;
  supplier: string | null;
  status: "match" | "partial" | "mismatch" | "unknown";
}

export interface RankedOffer {
  offer: SupplierOffer;
  match: { score: number; label: string; matched: string[]; differences: string[] };
  cls: OfferClass;
  economics: Economics;
  comparison: ComparisonRow[];
}

export interface PriceRecommendation {
  price: number | null;
  basis: "competitive" | "typical_sold" | "minimums" | "none";
  explanation: string;
  /** The lowest price that still meets your minimum profit AND margin. */
  floor: number | null;
  breakEven: number | null;
  /** True when your minimums need more than buyers have been paying. */
  aboveMarket: boolean;
}

export interface SniperSettings {
  fees: FeeSettings;
  minProfit: number;
  minMarginPct: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (s: string | null | undefined) => {
  if (!s) return null;
  const n = Number(String(s).replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};
const bool = (s: string | null | undefined): boolean | null => {
  const v = (s ?? "").trim().toLowerCase();
  if (["yes", "y", "true", "1", "available"].includes(v)) return true;
  if (["no", "n", "false", "0", "not available"].includes(v)) return false;
  return null;
};

/** Supplier facts from an imported/captured row's attributes (only what was stated). */
export function offerFacts(attributes: Record<string, string>): Pick<SupplierOffer, "model" | "gtin" | "mpn" | "moq" | "supplierType" | "dropship"> {
  const a = (k: string) => attributes[k] ?? attributes[k.toLowerCase()] ?? null;
  const type = (a("Supplier type") ?? "").toLowerCase();
  return {
    model: a("Model"),
    gtin: a("GTIN") ?? a("EAN") ?? a("UPC") ?? a("Barcode"),
    mpn: a("MPN"),
    moq: num(a("MOQ")),
    supplierType: (["wholesaler", "distributor", "manufacturer", "dropshipper", "retailer"] as const).find((t) => type.includes(t)) ?? null,
    dropship: bool(a("Dropship")),
  };
}

export function subjectFromTarget(t: SniperTarget): MatchSubject {
  return { title: t.title, brand: t.brand, model: t.model, mpn: t.mpn, gtin: t.gtin, color: t.colour, size: t.size, material: t.material, aspects: t.aspects };
}

export function subjectFromOffer(o: SupplierOffer): MatchSubject {
  const aspects: Record<string, string> = { ...o.attributes };
  if (o.variation) aspects.Variation = o.variation;
  return { title: [o.title, o.variation].filter(Boolean).join(" "), brand: o.brand, model: o.model, mpn: o.mpn, gtin: o.gtin, aspects };
}

/** Identity class from the matcher's evidence. */
export function classifyOffer(m: MatchResult): OfferClass {
  if (m.isAccessory) return "DIFFERENT";
  const identifier = m.signals.some((s) => (s.key === "gtin" || s.key === "model") && s.status === "match");
  if (identifier && m.score >= 90 && m.differences.length === 0 && !m.variationConflict) return "IDENTICAL";
  if (!m.variationConflict && m.differences.length === 0 && m.score >= 75) return "LIKELY_SAME";
  if (m.score >= 35) return "SUBSTITUTE";
  return "DIFFERENT";
}

/** Delivered economics at a sale price. Missing costs → no profit, with the reason. */
export function offerEconomics(o: Pick<SupplierOffer, "price" | "postage" | "currency">, salePrice: number | null, targetCurrency: string, s: SniperSettings): Economics {
  const limitations: string[] = [];
  if (o.currency !== targetCurrency) limitations.push(`Quote is in ${o.currency}; currencies are never converted automatically.`);
  if (o.price === null) limitations.push("Supplier price not shown.");
  if (o.postage === null) limitations.push("Supplier delivery cost not shown — profit needs it.");
  if (s.fees.postageCostPerOrder === null) limitations.push("Set your postage cost in Settings — profit needs it.");
  if (salePrice === null) limitations.push("No selling price evidence.");
  const deliveredCost = o.price !== null && o.postage !== null && o.currency === targetCurrency ? r2(o.price + o.postage) : null;
  if (limitations.length || o.price === null || o.postage === null || salePrice === null || s.fees.postageCostPerOrder === null) {
    return { salePrice, deliveredCost, profit: null, marginPct: null, roiPct: null, breakEven: null, limitations };
  }
  const base = { supplierPrice: o.price, supplierShipping: o.postage, postageCharged: 0, shippingCost: s.fees.postageCostPerOrder, otherCosts: s.fees.otherCostsPerOrder, fees: s.fees };
  const p = calculateProfit({ ...base, salePrice });
  return { salePrice, deliveredCost, profit: p.profit, marginPct: p.marginPct, roiPct: p.roiPct, breakEven: solvePrice(base, { profit: 0 }), limitations };
}

/**
 * The selling price to aim for: undercut the lowest matched asking price by a penny when that is
 * still at or below what buyers have paid, never below the price that meets your minimums.
 */
export function recommendPrice(t: Pick<SniperTarget, "typicalSold" | "lowestAsking" | "currency">, offer: Pick<SupplierOffer, "price" | "postage" | "currency"> | null, s: SniperSettings): PriceRecommendation {
  const money = (n: number) => `${t.currency === "GBP" ? "£" : `${t.currency} `}${n.toFixed(2)}`;
  if (!offer || offer.price === null || offer.postage === null || s.fees.postageCostPerOrder === null || offer.currency !== t.currency) {
    return { price: null, basis: "none", explanation: "Needs a supplier price, supplier delivery cost and your postage setting before a safe price can be worked out.", floor: null, breakEven: null, aboveMarket: false };
  }
  const base = { supplierPrice: offer.price, supplierShipping: offer.postage, postageCharged: 0, shippingCost: s.fees.postageCostPerOrder, otherCosts: s.fees.otherCostsPerOrder, fees: s.fees };
  const forProfit = solvePrice(base, { profit: s.minProfit });
  const forMargin = solvePrice(base, { marginPct: s.minMarginPct });
  const floor = forProfit === null || forMargin === null ? null : Math.max(forProfit, forMargin);
  const breakEven = solvePrice(base, { profit: 0 });
  if (floor === null) return { price: null, basis: "none", explanation: "Your minimum margin can't be reached at any price with these fees.", floor: null, breakEven, aboveMarket: true };
  const anchor = t.typicalSold;
  if (anchor === null) return { price: r2(floor), basis: "minimums", explanation: `No sold-price evidence yet — ${money(floor)} is the lowest price that meets your minimum profit and margin. Capture eBay sold results to see what buyers pay.`, floor: r2(floor), breakEven, aboveMarket: false };
  const competitive = t.lowestAsking !== null && t.lowestAsking <= anchor ? r2(t.lowestAsking - 0.01) : null;
  const candidate = competitive ?? anchor;
  if (floor > anchor) return { price: r2(floor), basis: "minimums", explanation: `Buyers have been paying about ${money(anchor)}, but your minimums need at least ${money(floor)} — this supplier is too expensive to compete.`, floor: r2(floor), breakEven, aboveMarket: true };
  if (floor > candidate) return { price: r2(floor), basis: "minimums", explanation: `${competitive !== null ? `Undercutting the lowest matched listing (${money(t.lowestAsking!)}) would break your minimums` : "Your minimums sit above the typical price"}; ${money(floor)} is the lowest price that meets them, within what buyers paid (${money(anchor)}).`, floor: r2(floor), breakEven, aboveMarket: false };
  const price = r2(candidate);
  return competitive !== null
    ? { price, basis: "competitive", explanation: `A penny under the lowest matched listing (${money(t.lowestAsking!)}), within what buyers paid (${money(anchor)}), and above your minimum of ${money(floor)}.`, floor: r2(floor), breakEven, aboveMarket: false }
    : { price, basis: "typical_sold", explanation: `What buyers have been paying (${money(anchor)}), above your minimum of ${money(floor)}.`, floor: r2(floor), breakEven, aboveMarket: false };
}

/** The side-by-side rows: what each side shows, and whether they agree. */
export function comparisonRows(t: SniperTarget, o: SupplierOffer, m: MatchResult): ComparisonRow[] {
  const sig = (k: string) => m.signals.find((s) => s.key === k)?.status ?? "unknown";
  const measure = (s: string) => extractMeasurements(s).map((x) => x.display).join(", ") || null;
  const tPack = extractPack(t.title, t.aspects);
  const oPack = extractPack([o.title, o.variation].filter(Boolean).join(" "), o.attributes);
  const offerText = [o.title, o.variation].filter(Boolean).join(" ");
  return [
    { key: "brand", label: "Brand", ebay: t.brand, supplier: o.brand, status: sig("brand") },
    { key: "model", label: "Model / MPN", ebay: t.model ?? t.mpn, supplier: o.model ?? o.mpn, status: sig("model") },
    { key: "gtin", label: "EAN / GTIN / UPC", ebay: t.gtin, supplier: o.gtin, status: sig("gtin") },
    { key: "size", label: "Size / dimensions", ebay: t.size ?? measure(t.title), supplier: measure(offerText), status: sig("specs") },
    { key: "colour", label: "Colour", ebay: t.colour ?? (extractColours(t.title).join(", ") || null), supplier: extractColours(offerText).join(", ") || null, status: sig("colour") },
    { key: "pack", label: "Quantity / pack", ebay: tPack.explicit ? String(tPack.quantity) : null, supplier: oPack.explicit ? String(oPack.quantity) : null, status: sig("pack") },
    { key: "material", label: "Material", ebay: t.material, supplier: o.attributes.Material ?? null, status: sig("material") },
  ].map((row) => ({ ...row, status: row.ebay === null && row.supplier === null ? ("unknown" as const) : row.status }));
}

const STOCK_RANK = { in_stock: 0, low_stock: 1, unknown: 2, out_of_stock: 3 } as const;
const CLASS_RANK: Record<OfferClass, number> = { IDENTICAL: 0, LIKELY_SAME: 1, SUBSTITUTE: 2, DIFFERENT: 3 };

/** Rank every offer against the target (DIFFERENT products are dropped). */
export function rankOffers(t: SniperTarget, offers: SupplierOffer[], s: SniperSettings, salePrice: number | null = t.typicalSold): RankedOffer[] {
  const subject = subjectFromTarget(t);
  return offers
    .map((offer) => {
      const m = matchProducts(subject, subjectFromOffer(offer));
      return { offer, m, cls: classifyOffer(m) };
    })
    .filter((x) => x.cls !== "DIFFERENT")
    .map(({ offer, m, cls }) => ({ offer, cls, match: { score: m.score, label: m.label, matched: m.matched, differences: m.differences }, economics: offerEconomics(offer, salePrice, t.currency, s), comparison: comparisonRows(t, offer, m) }))
    .sort(
      (a, b) =>
        CLASS_RANK[a.cls] - CLASS_RANK[b.cls] ||
        STOCK_RANK[a.offer.stock] - STOCK_RANK[b.offer.stock] ||
        (a.economics.deliveredCost ?? Infinity) - (b.economics.deliveredCost ?? Infinity) ||
        (a.offer.deliveryDaysMax ?? 99) - (b.offer.deliveryDaysMax ?? 99) ||
        b.offer.observedAt.localeCompare(a.offer.observedAt),
    );
}

/**
 * Keep the newest observation of each supplier listing (same supplier + reference/url/title +
 * variation). A list tile without a variation never duplicates the product page of that listing.
 */
export function latestOffers(offers: SupplierOffer[]): SupplierOffer[] {
  const listing = (o: SupplierOffer) => `${o.supplier.toLowerCase()}|${(o.ref ?? o.url ?? o.title).toLowerCase()}`;
  const by = new Map<string, SupplierOffer>();
  for (const o of offers) {
    const key = `${listing(o)}|${(o.variation ?? "").toLowerCase()}`;
    const prev = by.get(key);
    if (!prev || o.observedAt > prev.observedAt) by.set(key, o);
  }
  const withVariation = new Set([...by.values()].filter((o) => o.variation).map(listing));
  return [...by.values()].filter((o) => o.variation || !withVariation.has(listing(o)));
}

export interface SniperResult {
  sources: RankedOffer[];
  substitutes: Array<RankedOffer & { saving: number | null }>;
  best: RankedOffer | null;
  recommendation: PriceRecommendation;
  limitations: string[];
}

/** The full Product Sniper answer for one target. */
export function snipe(t: SniperTarget, offers: SupplierOffer[], s: SniperSettings): SniperResult {
  const ranked = rankOffers(t, latestOffers(offers), s);
  const sources = ranked.filter((r) => r.cls === "IDENTICAL" || r.cls === "LIKELY_SAME");
  const best = sources.find((r) => r.offer.stock !== "out_of_stock" && r.economics.deliveredCost !== null) ?? sources[0] ?? null;
  const recommendation = recommendPrice(t, best?.offer ?? null, s);
  // re-cost the sources at the recommended price (what you would actually list at)
  const atPrice = (r: RankedOffer) => ({ ...r, economics: offerEconomics(r.offer, recommendation.price ?? t.typicalSold, t.currency, s) });
  const baseline = best?.economics.deliveredCost ?? (t.currentSupplierCost !== null ? t.currentSupplierCost : null);
  const substitutes = ranked
    .filter((r) => r.cls === "SUBSTITUTE")
    .map((r) => ({ ...atPrice(r), saving: baseline !== null && r.economics.deliveredCost !== null ? r2(baseline - r.economics.deliveredCost) : null }))
    // "cheaper" must be shown, not assumed: an alternative with an unknown delivered cost is left out
    .filter((r) => r.economics.deliveredCost !== null && (baseline === null || (r.saving !== null && r.saving > 0)))
    .sort((a, b) => (b.saving ?? -Infinity) - (a.saving ?? -Infinity))
    .slice(0, 12);
  const limitations: string[] = [];
  if (!offers.length) limitations.push("Arbitra holds no supplier offers yet — capture supplier pages with the Companion or import a supplier price list.");
  if (offers.length && !sources.length) limitations.push("No offer has the identifier or attribute evidence to count as the same product.");
  if (t.typicalSold === null) limitations.push("No eBay sold-price evidence: the price is based on your minimums only.");
  return { sources: sources.map(atPrice), substitutes, best: best ? atPrice(best) : null, recommendation, limitations };
}
