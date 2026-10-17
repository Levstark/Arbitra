import type { AnalysedListing, AnalysisResult } from "@/lib/domain/analysis";
import { formatMoney } from "@/lib/domain/format";
import { DEFAULT_SETTINGS, type ResearchSettings } from "@/lib/domain/settings";
import { SOLD_HISTORY_SOURCES, SOURCE_LABELS, type DataSource } from "@/lib/domain/types";
import { HISTORICAL_SALES_UNAVAILABLE, computeConfidence, insufficient, median, providerReliability, round1, round2, type Confidence } from "./core";
import { minViablePrice } from "./context";
import type { SeasonalPhase } from "./seasonal";

/**
 * Product Autopsy — "why might this product be underperforming?"
 *
 * Pure and offline. Works from the latest stored analysis plus, optionally, figures the
 * user types in about THEIR OWN listing (labelled "User supplied"), an observed trend and
 * the product's seasonal window. Each category is a hypothesis with a status, the evidence
 * behind it (numbers + where they came from) and what to check next.
 *
 * Rules: never claim causation ("may", "is consistent with", "check"), never infer low
 * demand from missing sold data (→ UNKNOWN + HISTORICAL SALES DATA UNAVAILABLE), and when
 * almost nothing is known say INSUFFICIENT DATA rather than guess.
 */

export const AUTOPSY_HEADLINE = "WHY THIS PRODUCT MAY BE UNDERPERFORMING";
export const AUTOPSY_CAVEAT =
  "This is a diagnostic checklist, not proof. It shows which explanations the available data is consistent with — check each item before changing your listing, price or supplier.";
export const USER_SUPPLIED = SOURCE_LABELS.user;

export const AUTOPSY_CATEGORIES = [
  "LOW_DEMAND",
  "LISTING_PROBLEM",
  "PRICING_PROBLEM",
  "COMPETITION_PROBLEM",
  "TIMING_PROBLEM",
  "SUPPLIER_PROBLEM",
  "INSUFFICIENT_DATA",
] as const;
export type AutopsyCategory = (typeof AUTOPSY_CATEGORIES)[number];
export type AutopsyStatus = "LIKELY" | "POSSIBLE" | "NOT_INDICATED" | "UNKNOWN";

export const AUTOPSY_CATEGORY_LABELS: Record<AutopsyCategory, string> = {
  LOW_DEMAND: "Low demand",
  LISTING_PROBLEM: "Listing problem",
  PRICING_PROBLEM: "Pricing problem",
  COMPETITION_PROBLEM: "Competition problem",
  TIMING_PROBLEM: "Timing problem",
  SUPPLIER_PROBLEM: "Supplier problem",
  INSUFFICIENT_DATA: "Insufficient data",
};

export const AUTOPSY_STATUS_LABELS: Record<AutopsyStatus, string> = {
  LIKELY: "LIKELY",
  POSSIBLE: "POSSIBLE",
  NOT_INDICATED: "NOT INDICATED",
  UNKNOWN: "NEEDS EVIDENCE",
};

/** Arbitra's listing guidelines (judgement calls, not eBay rules). */
export const LISTING_BASICS = {
  /** eBay UK title limit. */
  titleMaxChars: 80,
  titleMinChars: 50,
  minImages: 4,
  minItemSpecifics: 5,
  /** Views needed before conversion is worth judging. */
  minViewsForConversion: 100,
} as const;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** The user's own listing performance. Every field optional; labelled "User supplied". */
export interface ListingPerformance {
  /** Your listing price (item + any postage you charge). */
  price?: number | null;
  title?: string | null;
  itemSpecificsCount?: number | null;
  imageCount?: number | null;
  views?: number | null;
  watchers?: number | null;
  sales?: number | null;
  daysListed?: number | null;
  returns?: number | null;
}

export interface AutopsyTrend {
  /** Change in the number of matched competitor listings since an earlier observation. */
  competitorChange: number | null;
  supplierPriceChangePct: number | null;
  /** Change in estimated margin, percentage points. */
  marginChangePts: number | null;
}

export interface AutopsySeasonalContext {
  name: string;
  phase: SeasonalPhase;
  daysRemaining: number;
}

/** eBay Product Research the user imported for this product (query-level — may include similar items). */
export interface AutopsyResearch {
  query: string;
  sold30: number | null;
  sellThroughPct: number | null;
  sellerCount: number | null;
  observedAt: string;
}

export interface AutopsyInput {
  analysis?: AnalysisResult | null;
  research?: AutopsyResearch | null;
  performance?: ListingPerformance | null;
  trend?: AutopsyTrend | null;
  /** `undefined` = not checked; `null` = checked and no seasonal event matched (evergreen). */
  seasonal?: AutopsySeasonalContext | null;
  settings?: Partial<Pick<ResearchSettings, "currency" | "minSales" | "lowDemandMaxSales30" | "maxCompetitors" | "ratioThresholds">>;
  now?: Date;
}

export interface AutopsyDiagnosis {
  category: AutopsyCategory;
  label: string;
  status: AutopsyStatus;
  /** One careful sentence. */
  summary: string;
  /** Bullet points citing the numbers used and their sources. */
  evidence: string[];
  whatToCheck: string[];
  confidence: Confidence;
}

export interface AutopsyCause {
  category: AutopsyCategory;
  label: string;
  status: AutopsyStatus;
  summary: string;
}

export interface AutopsyResult {
  headline: typeof AUTOPSY_HEADLINE;
  summary: string;
  /** Up to three LIKELY/POSSIBLE causes, strongest first. */
  topCauses: AutopsyCause[];
  /** One entry per category, in AUTOPSY_CATEGORIES order. */
  diagnoses: AutopsyDiagnosis[];
  caveat: string;
  /** "HISTORICAL SALES DATA UNAVAILABLE …" when reported sold history is missing. */
  salesDataNote: string | null;
  /** Sales ÷ views × 100 for the user's listing (only when both supplied). */
  conversionRatePct: number | null;
  dataAvailability: { analysis: boolean; soldData: boolean; userPerformance: boolean; trend: boolean; seasonal: boolean };
  isDemo: boolean;
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

interface CleanPerformance {
  price: number | null;
  title: string | null;
  itemSpecificsCount: number | null;
  imageCount: number | null;
  views: number | null;
  watchers: number | null;
  sales: number | null;
  daysListed: number | null;
  returns: number | null;
}

interface Ctx {
  a: AnalysisResult | null;
  research: AutopsyResearch | null;
  p: CleanPerformance;
  hasPerf: boolean;
  trend: AutopsyTrend | null;
  seasonal: AutopsySeasonalContext | null | undefined;
  s: Pick<ResearchSettings, "currency" | "minSales" | "lowDemandMaxSales30" | "maxCompetitors" | "ratioThresholds">;
  money: (n: number | null) => string;
  ageHours: number | null;
  competitors: AnalysedListing[];
  compSource: DataSource | null;
  compLabel: string;
  sales30: number | null;
  salesReliable: boolean;
  breakEven: number | null;
  minViable: number | null;
  conversionPct: number | null;
}

interface Built {
  d: AutopsyDiagnosis;
  points: number;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const pl = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const pctText = (n: number) => `${Math.round(n)}%`;

function cleanPerformance(perf: ListingPerformance | null | undefined): CleanPerformance {
  const p = perf ?? {};
  const title = typeof p.title === "string" && p.title.trim() ? p.title.trim() : null;
  return {
    price: num(p.price),
    title,
    itemSpecificsCount: num(p.itemSpecificsCount),
    imageCount: num(p.imageCount),
    views: num(p.views),
    watchers: num(p.watchers),
    sales: num(p.sales),
    daysListed: num(p.daysListed),
    returns: num(p.returns),
  };
}

function cleanTrend(t: AutopsyTrend | null | undefined): AutopsyTrend | null {
  if (!t) return null;
  const f = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const out = { competitorChange: f(t.competitorChange), supplierPriceChangePct: f(t.supplierPriceChangePct), marginChangePts: f(t.marginChangePts) };
  return out.competitorChange === null && out.supplierPriceChangePct === null && out.marginChangePts === null ? null : out;
}

function cleanSeasonal(s: AutopsySeasonalContext | null | undefined): AutopsySeasonalContext | null | undefined {
  if (s === undefined || s === null) return s;
  if (typeof s.name !== "string" || !s.name.trim()) return undefined;
  return { name: s.name.trim(), phase: s.phase, daysRemaining: Math.max(0, Math.round(num(s.daysRemaining) ?? 0)) };
}

function buildCtx(input: AutopsyInput): Ctx {
  const a = input.analysis ?? null;
  const now = input.now ?? new Date();
  const s = { ...pick(DEFAULT_SETTINGS), ...stripUndefined(input.settings ?? {}) };
  const p = cleanPerformance(input.performance);
  const hasPerf = Object.values(p).some((v) => v !== null);
  const competitors = a ? a.listings.filter((l) => l.role === "competitor") : [];
  const compSource = competitors[0]?.listing.source ?? null;
  const calculated = a ? new Date(a.calculatedAt).getTime() : NaN;
  const ageHours = Number.isFinite(calculated) ? Math.max(0, (now.getTime() - calculated) / 3_600_000) : null;
  const sales30 = a ? num(a.sales.windows[30]?.value) : null;
  const salesSource = a?.sales.source ?? "unavailable";
  return {
    a,
    research: input.research ?? null,
    p,
    hasPerf,
    trend: cleanTrend(input.trend),
    seasonal: cleanSeasonal(input.seasonal),
    s,
    money: (n) => formatMoney(n, s.currency),
    ageHours,
    competitors,
    compSource,
    compLabel: compSource ? SOURCE_LABELS[compSource] : "no source",
    sales30,
    salesReliable: sales30 !== null && (SOLD_HISTORY_SOURCES.includes(salesSource) || (salesSource === "demo" && !a?.sales.isEstimated)),
    breakEven: a ? num(a.profit.targets?.breakEven ?? null) : null,
    minViable: a ? minViablePrice(a) : null,
    conversionPct: p.views !== null && p.views > 0 && p.sales !== null ? round2((p.sales / p.views) * 100) : null,
  };
}

function pick(d: ResearchSettings): Ctx["s"] {
  return { currency: d.currency, minSales: d.minSales, lowDemandMaxSales30: d.lowDemandMaxSales30, maxCompetitors: d.maxCompetitors, ratioThresholds: d.ratioThresholds };
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)) as Partial<T>;
}

function statusFromPoints(points: number, fallback: AutopsyStatus): AutopsyStatus {
  if (points >= 3) return "LIKELY";
  if (points >= 1) return "POSSIBLE";
  return fallback;
}

function diag(category: AutopsyCategory, status: AutopsyStatus, summary: string, evidence: string[], whatToCheck: string[], confidence: Confidence): AutopsyDiagnosis {
  return { category, label: AUTOPSY_CATEGORY_LABELS[category], status, summary, evidence, whatToCheck: [...new Set(whatToCheck)], confidence };
}

function shortDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : null;
}

/** Confidence for a non-UNKNOWN diagnosis. */
function confidenceFor(c: Ctx, supportingPoints: number, sources: Array<DataSource | null>, opts: { analysisBased: boolean; matchQuality?: number | null }): Confidence {
  const rel = sources.filter((x): x is DataSource => x !== null).map(providerReliability);
  return computeConfidence({
    freshnessHours: opts.analysisBased ? c.ageHours : null,
    supportingPoints,
    pointsForFullSupport: 4,
    providerReliability: rel.length ? Math.min(...rel) : 0,
    matchQuality: opts.matchQuality ?? undefined,
  });
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

function lowDemand(c: Ctx): Built {
  const cat = "LOW_DEMAND";
  const ev: string[] = [];
  const check: string[] = [];
  if (!c.a) {
    return {
      points: 0,
      d: diag(cat, "UNKNOWN", `Demand needs evidence — ${HISTORICAL_SALES_UNAVAILABLE}; no analysis is available.`, [`${HISTORICAL_SALES_UNAVAILABLE}.`, "No analysis available for this product."], ["Analyse the product to collect competitor data.", "Check eBay's sold listings (Advanced search → Sold items) for this product."], insufficient("No sold data or analysis")),
    };
  }
  const a = c.a;
  const r = c.research;
  if (c.sales30 === null && r && r.sold30 !== null) {
    // imported eBay Product Research: real sold data, but for a SEARCH — it can suggest, never prove, low demand
    let points = 0;
    ev.push(`eBay Product Research for “${r.query}”: ≈ ${Math.round(r.sold30)} sold per 30 days${r.sellThroughPct !== null ? `, ${Math.round(r.sellThroughPct)}% sell-through` : ""} (imported ${r.observedAt.slice(0, 10)}; a search, which may include similar items).`);
    if (r.sold30 <= c.s.lowDemandMaxSales30) {
      points += 2;
      ev.push(`At or below your low-demand threshold of ${pl(c.s.lowDemandMaxSales30, "sale")} in 30 days.`);
    } else if (r.sold30 < c.s.minSales) {
      points += 1;
      ev.push(`Below your minimum of ${pl(c.s.minSales, "sale")} in 30 days.`);
    } else ev.push(`Meets your minimum of ${pl(c.s.minSales, "sale")} in 30 days for the search.`);
    if (r.sellThroughPct !== null && r.sellThroughPct < 25) {
      points += 1;
      ev.push(`Low sell-through (${Math.round(r.sellThroughPct)}%) — most listings for the search didn't sell.`);
    }
    let status = statusFromPoints(points, "NOT_INDICATED");
    if (status === "LIKELY") status = "POSSIBLE"; // query-level data can't establish a cause on its own
    check.push(status === "NOT_INDICATED" ? "Demand for the search looks adequate — focus on the listing, price and competition categories." : "Confirm with eBay sold listings for this exact item before relisting; look for a variant with more sales.");
    const summary = status === "NOT_INDICATED" ? "Imported Product Research doesn't point to low demand for the search." : "Imported Product Research shows weak sales for the search — demand may be part of the picture.";
    return { points, d: diag(cat, status, summary, ev, check, { level: "MEDIUM", score: 55, reasons: ["Query-level eBay Product Research (may include similar items)"] }) };
  }
  if (c.sales30 === null) {
    ev.push(`${HISTORICAL_SALES_UNAVAILABLE} — demand can't be confirmed either way, so low demand is not assumed.`);
    if (c.p.views !== null && c.p.daysListed !== null && c.p.daysListed > 0) {
      ev.push(`Your listing: ${pl(c.p.views, "view")} in ${pl(c.p.daysListed, "day")} (${USER_SUPPLIED}). Low traffic can reflect low demand or low search visibility — without sold data the two can't be separated.`);
    }
    if (c.competitors.length) ev.push(`${pl(c.competitors.length, "closely matched competitor listing")} are live (${c.compLabel}) — live listings show supply, not sales.`);
    check.push("Check eBay's sold listings (Advanced search → Sold items) for this product over the last 30–90 days.", "Import sold data by CSV if you have it, so Arbitra can measure demand.");
    return { points: 0, d: diag(cat, "UNKNOWN", `Demand needs evidence — ${HISTORICAL_SALES_UNAVAILABLE}.`, ev, check, insufficient(HISTORICAL_SALES_UNAVAILABLE)) };
  }

  const source = a.sales.source;
  const kind = SOLD_HISTORY_SOURCES.includes(source) ? "reported" : source === "demo" ? "demo" : source === "observed" ? "observed" : "estimated";
  let points = 0;
  ev.push(`${c.sales30} ${kind} ${c.sales30 === 1 ? "sale" : "sales"} across ${pl(a.sales.listingsWithData, "matched listing")} in the last 30 days (${SOURCE_LABELS[source]}).`);
  if (!SOLD_HISTORY_SOURCES.includes(source) && source !== "demo") ev.push(`${HISTORICAL_SALES_UNAVAILABLE} — this figure is ${kind}, not reported sold history, so it can only suggest low demand.`);
  if (c.sales30 <= c.s.lowDemandMaxSales30) {
    points += 3;
    ev.push(`At or below your low-demand threshold of ${pl(c.s.lowDemandMaxSales30, "sale")} in 30 days.`);
  } else if (c.sales30 < c.s.minSales) {
    points += 1;
    ev.push(`Below your minimum of ${pl(c.s.minSales, "sale")} in 30 days.`);
  } else {
    ev.push(`Meets your minimum of ${pl(c.s.minSales, "sale")} in 30 days.`);
  }
  if (a.trend.code === "DECLINING") {
    points += 1;
    ev.push(`Sales trend: ${a.trend.reason} (${SOURCE_LABELS[source]}).`);
  }
  const since = num(a.sales.daysSinceLastSale.value);
  if (since !== null && since >= 14) {
    points += 1;
    ev.push(`Last recorded sale ${pl(Math.round(since), "day")} ago.`);
  }
  let status = statusFromPoints(points, "NOT_INDICATED");
  if (status === "LIKELY" && !c.salesReliable) status = "POSSIBLE";
  if (status !== "NOT_INDICATED") check.push("Compare with eBay's sold listings for the same product before relisting.", "Look for a variant, bundle or size with more sales.");
  else check.push("Market demand looks adequate in this data — focus on the other categories.");
  const summary =
    status === "LIKELY"
      ? "Recorded sales are low — this is consistent with low demand for the product."
      : status === "POSSIBLE"
        ? "Sales signals are weak — demand may be part of the picture."
        : "Recorded sales don't point to low demand.";
  return { points, d: diag(cat, status, summary, ev, check, confidenceFor(c, Math.max(1, a.sales.listingsWithData), [source], { analysisBased: true })) };
}

function competitorMedian(c: Ctx, count: (l: AnalysedListing) => number | null): { median: number; n: number } | null {
  const values = c.competitors.map(count).filter((v): v is number => v !== null && v > 0);
  if (values.length < 2) return null;
  return { median: Math.round(median(values)!), n: values.length };
}

function listingProblem(c: Ctx): Built {
  const cat = "LISTING_PROBLEM";
  const p = c.p;
  const ev: string[] = [];
  const check: string[] = [];
  const supplied = [p.title, p.itemSpecificsCount, p.imageCount, p.views, p.sales, p.watchers].filter((v) => v !== null).length;
  if (!supplied) {
    return {
      points: 0,
      d: diag(cat, "UNKNOWN", "Listing quality needs evidence — no details of your listing were supplied.", ["No title, images, item specifics, views or sales supplied for your listing."], ["Enter your listing's title, image count, item specifics count, views and sales under “Your listing performance”."], insufficient("No listing details supplied")),
    };
  }
  let points = 0;
  const sources: Array<DataSource | null> = ["user"];

  // Conversion
  if (p.views !== null && p.sales !== null) {
    if (p.views >= LISTING_BASICS.minViewsForConversion && p.sales === 0) {
      points += 3;
      ev.push(`${pl(p.views, "view")} and 0 sales (${USER_SUPPLIED}) — buyers are finding the listing but not buying, which is consistent with a listing or price issue.`);
      check.push("Compare your main photo, title and first lines of description with the best-selling competitor listings.");
    } else if (p.views >= LISTING_BASICS.minViewsForConversion && c.conversionPct !== null && c.conversionPct < 1) {
      points += 1;
      ev.push(`Conversion ${c.conversionPct.toFixed(2)}% (${p.sales} ÷ ${p.views} views, ${USER_SUPPLIED}) — under 1% of views turn into sales (Arbitra guideline).`);
      check.push("Check the photos, postage cost and returns policy shown above the fold.");
    } else if (p.views < LISTING_BASICS.minViewsForConversion) {
      ev.push(`Only ${pl(p.views, "view")} so far (${USER_SUPPLIED}) — too few to judge conversion.`);
    } else if (c.conversionPct !== null) {
      ev.push(`Conversion ${c.conversionPct.toFixed(2)}% (${p.sales} ÷ ${p.views} views, ${USER_SUPPLIED}).`);
    }
  }
  if (p.watchers !== null && p.watchers >= 5 && p.sales === 0) {
    points += 1;
    ev.push(`${pl(p.watchers, "watcher")} but no sales (${USER_SUPPLIED}) — interest without purchases is consistent with hesitation over price, postage or listing details.`);
    check.push("Consider a Send Offer to watchers, and check postage speed and returns terms.");
  }
  if (p.views !== null && p.daysListed !== null && p.daysListed >= 7 && p.views / p.daysListed < 1) {
    points += 1;
    ev.push(`${pl(p.views, "view")} in ${pl(p.daysListed, "day")} — under one a day (${USER_SUPPLIED}), so few buyers are seeing it.`);
    check.push("Check the title contains the terms buyers search for, and that the category is correct.");
  }

  // Images
  if (p.imageCount !== null) {
    const comp = competitorMedian(c, (l) => (Array.isArray(l.listing.images) ? l.listing.images.length : null));
    if (comp) sources.push(c.compSource);
    const target = Math.max(LISTING_BASICS.minImages, comp ? Math.min(comp.median, 12) : 0);
    if (p.imageCount === 0) {
      points += 2;
      ev.push(`No images on your listing (${USER_SUPPLIED}).`);
    } else if (p.imageCount < target) {
      points += 1;
      ev.push(
        comp && p.imageCount < comp.median
          ? `${pl(p.imageCount, "image")} on your listing (${USER_SUPPLIED}); matched competitors show a median of ${comp.median} (${c.compLabel}, ${pl(comp.n, "listing")}).`
          : `${pl(p.imageCount, "image")} on your listing (${USER_SUPPLIED}) — below Arbitra's listing basics of at least ${LISTING_BASICS.minImages}.`,
      );
    } else {
      ev.push(`${pl(p.imageCount, "image")} on your listing (${USER_SUPPLIED}) — meets the listing basics${comp ? ` and the competitor median of ${comp.median}` : ""}.`);
    }
    if (p.imageCount < target) check.push(`Add clear photos (aim for at least ${target}): the product alone on a plain background, scale, details and what's in the box.`);
  }

  // Item specifics
  if (p.itemSpecificsCount !== null) {
    const comp = competitorMedian(c, (l) => Object.keys(l.listing.aspects ?? {}).length);
    if (comp) sources.push(c.compSource);
    const target = Math.max(LISTING_BASICS.minItemSpecifics, comp ? comp.median : 0);
    if (p.itemSpecificsCount < target) {
      points += 1;
      ev.push(
        comp && p.itemSpecificsCount < comp.median
          ? `${pl(p.itemSpecificsCount, "item specific")} filled in (${USER_SUPPLIED}); matched competitors fill a median of ${comp.median} (${c.compLabel}, ${pl(comp.n, "listing")}).`
          : `${pl(p.itemSpecificsCount, "item specific")} filled in (${USER_SUPPLIED}) — below Arbitra's listing basics of ${LISTING_BASICS.minItemSpecifics}.`,
      );
      check.push("Fill in every relevant item specific (brand, model, MPN, colour, size, material) — buyers filter by them.");
    } else {
      ev.push(`${pl(p.itemSpecificsCount, "item specific")} filled in (${USER_SUPPLIED}) — meets the listing basics.`);
    }
  }

  // Title
  if (p.title !== null) {
    let titlePoints = 0;
    const len = p.title.length;
    const lower = p.title.toLowerCase();
    if (len > LISTING_BASICS.titleMaxChars) ev.push(`Title is ${len} characters — over eBay's ${LISTING_BASICS.titleMaxChars}-character limit; check it was entered correctly.`);
    else if (len < LISTING_BASICS.titleMinChars) {
      titlePoints += 1;
      ev.push(`Title uses ${len} of ${LISTING_BASICS.titleMaxChars} characters (${USER_SUPPLIED}) — unused characters are room for more search terms.`);
    } else ev.push(`Title uses ${len} of ${LISTING_BASICS.titleMaxChars} characters (${USER_SUPPLIED}).`);
    const brand = c.a?.product.brand?.trim();
    if (brand && !/^(unbranded|generic|no brand)$/i.test(brand) && !lower.includes(brand.toLowerCase())) {
      titlePoints += 1;
      ev.push(`Title doesn't include the brand “${brand}” (from the supplier listing, ${SOURCE_LABELS[c.a!.product.source]}).`);
    }
    const model = (c.a?.product.model ?? c.a?.product.mpn)?.trim();
    if (model && model.length >= 3 && !lower.includes(model.toLowerCase())) {
      titlePoints += 1;
      ev.push(`Title doesn't include the model/part number “${model}” (from the supplier listing).`);
    }
    points += Math.min(2, titlePoints);
    if (titlePoints) check.push("Rewrite the title: brand + product type + model + key attributes buyers search for, up to 80 characters.");
  }

  const status = statusFromPoints(points, "NOT_INDICATED");
  const summary =
    status === "LIKELY"
      ? "Your listing details are consistent with a listing problem — traffic or presentation may be holding sales back."
      : status === "POSSIBLE"
        ? "Some listing details fall short of the basics — worth checking."
        : "Nothing in the listing details you supplied points to a listing problem.";
  if (status === "NOT_INDICATED") check.push("Keep tracking views and sales — re-run the autopsy after a couple of weeks.");
  return { points, d: diag(cat, status, summary, ev, check, confidenceFor(c, supplied, sources, { analysisBased: false })) };
}

function pricingProblem(c: Ctx): Built {
  const cat = "PRICING_PROBLEM";
  const ev: string[] = [];
  const check: string[] = [];
  const price = c.p.price;
  const comp = c.a?.competition ?? null;
  const med = comp?.medianPrice ?? null;
  const low = comp?.lowestPrice ?? null;
  let points = 0;
  const sources: Array<DataSource | null> = [];

  if (price === null) {
    if (!c.a) {
      return { points: 0, d: diag(cat, "UNKNOWN", "Pricing needs evidence — no listing price or analysis.", ["No listing price supplied and no analysis available."], ["Enter your listing price under “Your listing performance”."], insufficient("No price data")) };
    }
    sources.push(c.compSource);
    if (med !== null && c.breakEven !== null && med < c.breakEven) {
      points += 2;
      ev.push(`The competitor median ${c.money(med)} (${c.compLabel}) is below your break-even of ${c.money(c.breakEven)} — matching market prices would lose money.`);
      check.push("Look for a cheaper supplier, or a bundle/variant that can sell above break-even.");
    } else if (med !== null && c.minViable !== null && med < c.minViable) {
      points += 1;
      ev.push(`The competitor median ${c.money(med)} (${c.compLabel}) is below your minimum viable price of ${c.money(c.minViable)} (meets your minimum profit and margin).`);
      check.push("Check whether a lower supplier price or lower costs would make the market price viable.");
    } else if (med !== null) {
      ev.push(`Competitor median ${c.money(med)} (${c.compLabel})${c.breakEven !== null ? `; your break-even is ${c.money(c.breakEven)}` : ""}.`);
    }
    ev.push("Your own listing price wasn't supplied, so it can't be compared with the market.");
    check.push("Enter your listing price under “Your listing performance”.");
    const status: AutopsyStatus = points >= 1 ? "POSSIBLE" : "UNKNOWN";
    return {
      points,
      d: diag(
        cat,
        status,
        status === "POSSIBLE" ? "Market prices leave little room above your costs — pricing may be a problem at any competitive price." : "Pricing needs evidence — enter your listing price.",
        ev,
        check,
        status === "UNKNOWN" ? insufficient("No listing price supplied") : confidenceFor(c, c.competitors.length, sources, { analysisBased: true, matchQuality: c.a.matchConfidence }),
      ),
    };
  }

  sources.push("user");
  let aboveMedianPct: number | null = null;
  if (med !== null && med > 0) {
    sources.push(c.compSource);
    aboveMedianPct = ((price - med) / med) * 100;
    const where = `the competitor median ${c.money(med)} (${c.compLabel}, ${pl(c.competitors.length, "matched listing")})`;
    if (aboveMedianPct >= 15) {
      points += 3;
      ev.push(`Your price ${c.money(price)} (${USER_SUPPLIED}) is ${pctText(aboveMedianPct)} above ${where}.`);
      check.push(`Test a price closer to the median (${c.money(med)})${c.minViable !== null ? `, staying above your minimum viable price of ${c.money(c.minViable)}` : ""}.`);
    } else if (aboveMedianPct >= 5) {
      points += 1;
      ev.push(`Your price ${c.money(price)} (${USER_SUPPLIED}) is ${pctText(aboveMedianPct)} above ${where}.`);
      check.push("Check whether your postage speed, returns terms or seller feedback justify the higher price.");
    } else if (aboveMedianPct <= -15) {
      ev.push(`Your price ${c.money(price)} (${USER_SUPPLIED}) is ${pctText(-aboveMedianPct)} below ${where} — you may be leaving margin on the table.`);
    } else {
      ev.push(`Your price ${c.money(price)} (${USER_SUPPLIED}) is within 5% of ${where}.`);
    }
    if (low !== null && price > low * 1.25 && c.competitors.length >= 3) ev.push(`The cheapest matched competitor is ${c.money(low)} (${c.compLabel}).`);
  } else {
    ev.push(c.a ? "No matched competitor prices to compare your price with." : "No analysis available to compare your price with the market.");
  }
  if (c.breakEven !== null) {
    if (price < c.breakEven) {
      points += 3;
      ev.push(`Your price ${c.money(price)} is below your break-even of ${c.money(c.breakEven)} (analysis, at your fee settings) — each sale may lose money.`);
      check.push(`Raise the price above ${c.money(c.breakEven)} or cut costs — check the Profit Intelligence page.`);
    } else if (c.minViable !== null && price < c.minViable) {
      points += 1;
      ev.push(`Your price is below your minimum viable price of ${c.money(c.minViable)} (meets your minimum profit and margin).`);
      check.push("Check the margin at this price in Profit Intelligence.");
    }
  }
  if (aboveMedianPct !== null && aboveMedianPct >= 5 && c.p.watchers !== null && c.p.watchers >= 5 && c.p.sales === 0) {
    points += 1;
    ev.push(`${pl(c.p.watchers, "watcher")} and no sales alongside an above-median price is consistent with price hesitation (${USER_SUPPLIED}).`);
  }
  const known = med !== null || c.breakEven !== null;
  const status = statusFromPoints(points, known ? "NOT_INDICATED" : "UNKNOWN");
  const summary =
    status === "LIKELY"
      ? "Your price is out of line with the market or your costs — this is consistent with a pricing problem."
      : status === "POSSIBLE"
        ? "Your price may be slightly out of line — worth testing."
        : status === "NOT_INDICATED"
          ? "Your price looks in line with the market and covers your costs."
          : "Pricing can't be judged — no market prices or costs to compare with.";
  return {
    points,
    d: diag(cat, status, summary, ev, check, status === "UNKNOWN" ? insufficient("No market prices or costs to compare with") : confidenceFor(c, 1 + c.competitors.length, sources, { analysisBased: med !== null, matchQuality: c.a?.matchConfidence ?? null })),
  };
}

function competitionProblem(c: Ctx): Built {
  const cat = "COMPETITION_PROBLEM";
  const ev: string[] = [];
  const check: string[] = [];
  if (!c.a) return { points: 0, d: diag(cat, "UNKNOWN", "Competition needs evidence — no analysis available.", ["No analysis available for this product."], ["Analyse the product to collect competitor listings."], insufficient("No analysis")) };
  const a = c.a;
  if (!a.listings.length) {
    const r = c.research;
    if (r && r.sellerCount !== null) {
      const crowded = r.sellerCount > c.s.maxCompetitors;
      return {
        points: crowded ? 1 : 0,
        d: diag(
          cat,
          crowded ? "POSSIBLE" : "NOT_INDICATED",
          crowded ? `Imported Product Research shows ${r.sellerCount} sellers for the search — more than your maximum of ${c.s.maxCompetitors}.` : `Imported Product Research shows ${r.sellerCount} sellers for the search — within your maximum of ${c.s.maxCompetitors}.`,
          [`${pl(r.sellerCount, "seller")} for “${r.query}” (eBay Product Research, imported ${r.observedAt.slice(0, 10)}; a search, which may include similar items).`, "No individual competitor listings are available (the official eBay API isn't connected), so prices and dominance can't be checked."],
          crowded ? ["Look for a variant, bundle or size with fewer sellers.", "Check the cheapest sellers' prices against your break-even."] : ["Search eBay for this exact item to check competitor prices against your break-even."],
          { level: "MEDIUM", score: 50, reasons: ["Query-level seller count"] },
        ),
      };
    }
    return { points: 0, d: diag(cat, "UNKNOWN", "Competition needs evidence — no eBay listings were returned.", ["No eBay listings were returned for this product's searches (the official eBay API isn't connected)."], ["Import eBay Product Research for this product's search to see the seller count."], insufficient("No listings returned")) };
  }
  const comp = a.competition;
  const n = c.competitors.length;
  if (n === 0) {
    const similar = a.listings.filter((l) => l.role === "similar").length;
    return {
      points: 0,
      d: diag(
        cat,
        "NOT_INDICATED",
        "No closely matched competitors were found — direct competition isn't indicated.",
        [`0 closely matched competitor listings and ${pl(similar, "similar listing")} (${SOURCE_LABELS[a.listings[0].listing.source]}). Matching can miss listings with unusual titles.`],
        ["Search eBay manually for the product to confirm there are no direct competitors."],
        confidenceFor(c, a.listings.length, [a.listings[0].listing.source], { analysisBased: true }),
      ),
    };
  }
  let points = 0;
  ev.push(`${pl(n, "closely matched listing")} from ${pl(comp.uniqueSellers, "seller")} (${c.compLabel}).`);
  if (comp.uniqueSellers > c.s.maxCompetitors) {
    points += 2;
    ev.push(`More sellers than your maximum of ${c.s.maxCompetitors}.`);
  }
  if (comp.priceConcentration !== null && comp.priceConcentration >= 0.6 && n >= 3) {
    points += 2;
    ev.push(`${pctText(comp.priceConcentration * 100)} of competitors are priced within 5% of the cheapest (${c.money(comp.lowestPrice)}) — consistent with a price war.`);
    check.push("Compete on something other than price: faster dispatch, a bundle, better photos or a variant others don't offer.");
  }
  if (comp.pricedBelowBreakEven > 0 && c.breakEven !== null) {
    points += comp.pricedBelowBreakEven >= 3 ? 2 : 1;
    ev.push(`${pl(comp.pricedBelowBreakEven, "competitor")} priced below your break-even of ${c.money(c.breakEven)} — matching them would lose money.`);
    check.push("Check whether those sellers have a cheaper source (wholesale, used, or a different variant).");
  }
  if (comp.topSellerShare !== null && comp.topSellerShare >= 0.5 && n >= 3) {
    points += 1;
    ev.push(`One seller has ${pctText(comp.topSellerShare * 100)} of the matched listings.`);
    check.push("Look at the dominant seller's feedback and dispatch times — buyers may default to them.");
  }
  if (comp.salesToCompetitionRatio !== null) {
    const est = a.sales.isEstimated ? " (based on estimated sales)" : "";
    if (comp.salesToCompetitionRatio < c.s.ratioThresholds.crowded) {
      points += 2;
      ev.push(`Sales-to-competition ratio ${comp.salesToCompetitionRatio.toFixed(2)}${est} — ${comp.ratioLabel?.toLowerCase() ?? "crowded"}.`);
    } else if (comp.salesToCompetitionRatio < c.s.ratioThresholds.moderate) {
      points += 1;
      ev.push(`Sales-to-competition ratio ${comp.salesToCompetitionRatio.toFixed(2)}${est} — ${comp.ratioLabel?.toLowerCase() ?? "crowded"}.`);
    }
  } else {
    ev.push(`Sales-to-competition ratio unavailable — ${HISTORICAL_SALES_UNAVAILABLE}.`);
  }
  if (c.trend?.competitorChange !== null && c.trend?.competitorChange !== undefined) {
    const ch = Math.round(c.trend.competitorChange);
    if (ch > 0) {
      points += 1;
      ev.push(`${pl(ch, "more competitor listing")} than at an earlier observation (${SOURCE_LABELS.observed}).`);
    } else if (ch < 0) ev.push(`${pl(-ch, "fewer competitor listing")} than at an earlier observation (${SOURCE_LABELS.observed}).`);
  }
  const status = statusFromPoints(points, "NOT_INDICATED");
  if (status !== "NOT_INDICATED") check.push("Open the cheapest few competitor listings and compare price, postage speed and seller feedback.");
  const summary =
    status === "LIKELY"
      ? "Competition looks heavy for this product — this is consistent with a competition problem."
      : status === "POSSIBLE"
        ? "Some competition signals are present — they may be limiting sales."
        : "Competition levels in the analysis don't point to a problem.";
  return { points, d: diag(cat, status, summary, ev, check, confidenceFor(c, n, [c.compSource], { analysisBased: true, matchQuality: a.matchConfidence })) };
}

function timingProblem(c: Ctx): Built {
  const cat = "TIMING_PROBLEM";
  const s = c.seasonal;
  const calendarNote = "Calendar-based timing (UK retail calendar) — not a demand figure.";
  const early = c.p.daysListed !== null && c.p.daysListed < 7 ? [`Listed for only ${pl(c.p.daysListed, "day")} (${USER_SUPPLIED}) — early days to judge.`] : [];
  const calConfidence = computeConfidence({ freshnessHours: 0, supportingPoints: 1, pointsForFullSupport: 1, providerReliability: 0.8 });
  if (s === undefined) {
    return { points: 0, d: diag(cat, "UNKNOWN", "Seasonal timing wasn't checked.", ["No seasonal context available.", ...early], ["Check the Seasonal Intelligence page for this product's events."], insufficient("Seasonal timing not checked")) };
  }
  if (s === null) {
    return {
      points: 0,
      d: diag(cat, "NOT_INDICATED", "No seasonal event matched — the product looks evergreen, so timing isn't indicated.", ["No seasonal keywords matched the title, category or features.", calendarNote, ...early], ["Keyword matching can miss seasonal products — sense-check whether it's a seasonal item."], calConfidence),
    };
  }
  const days = pl(s.daysRemaining, "day");
  switch (s.phase) {
    case "closed":
      return {
        points: 3,
        d: diag(cat, "LIKELY", `The ${s.name} selling window has closed — weak sales now are consistent with the season being over.`, [`${s.name}: selling window closed.`, calendarNote, ...early], ["Pause promotion and relist before next year's research window, or switch to an evergreen variant."], calConfidence),
      };
    case "closing":
      return {
        points: 1,
        d: diag(cat, "POSSIBLE", `The ${s.name} selling window closes in ${days} — timing may be limiting sales.`, [`${s.name}: ${days} of the selling window left.`, calendarNote, ...early], ["Avoid restocking for this event; plan for next year's window."], calConfidence),
      };
    case "upcoming":
    case "research":
      return {
        points: 1,
        d: diag(cat, "POSSIBLE", `${s.name}'s selling window hasn't opened yet — seasonal buyers may not be searching yet.`, [`${s.name}: ${s.phase === "research" ? "research window open" : "upcoming"}, selling window not yet open.`, calendarNote, ...early], ["Keep the listing ready and judge it once the selling window opens."], calConfidence),
      };
    default:
      return {
        points: 0,
        d: diag(cat, "NOT_INDICATED", `${s.name} is in its selling window (${days} left) — timing isn't indicated as a problem.`, [`${s.name}: selling window open, ${days} left.`, calendarNote, ...early], ["Make sure stock and dispatch times hold up through the peak."], calConfidence),
      };
  }
}

function supplierProblem(c: Ctx): Built {
  const cat = "SUPPLIER_PROBLEM";
  const ev: string[] = [];
  const check: string[] = [];
  let points = 0;
  let known = 0;
  const sources: Array<DataSource | null> = [];
  const a = c.a;
  if (a) {
    const av = a.product.availability;
    const checked = shortDate(av.observedAt ?? a.product.checkedAt);
    const srcLabel = `${SOURCE_LABELS[av.source]}${checked ? `, checked ${checked}` : ""}`;
    if (av.value === "out_of_stock") {
      points += 3;
      known++;
      sources.push(av.source);
      ev.push(`Supplier shows OUT OF STOCK (${srcLabel}) — if your listing ran out or was ended, sales would stop.`);
      check.push("Confirm supplier stock today and find a back-up supplier.");
    } else if (av.value === "limited") {
      points += 1;
      known++;
      sources.push(av.source);
      ev.push(`Supplier stock is limited (${srcLabel}).`);
      check.push("Line up a back-up supplier before stock runs out.");
    } else if (av.value === "in_stock") {
      known++;
      sources.push(av.source);
      ev.push(`Supplier shows in stock (${srcLabel}).`);
    } else {
      ev.push("Supplier availability unknown.");
    }
    if (a.profit.supplierPrice.value === null) ev.push("Supplier price unavailable.");
    const ph = a.priceHistory;
    if (ph.volatilityPct !== null && ph.observations >= 3) {
      known++;
      sources.push("observed");
      if (ph.volatilityPct >= 10) {
        points += 1;
        ev.push(`Supplier price varied ${round1(ph.volatilityPct)}% (coefficient of variation) across ${pl(ph.observations, "observation")} (${SOURCE_LABELS.observed}).`);
        check.push("Re-check the supplier price before each sale — a volatile price can wipe out the margin.");
      } else ev.push(`Supplier price stable across ${pl(ph.observations, "observation")} (${SOURCE_LABELS.observed}).`);
    }
    if (ph.change7dPct !== null) {
      known++;
      sources.push("observed");
      if (ph.change7dPct >= 10) {
        points += 1;
        ev.push(`Supplier price up ${round1(ph.change7dPct)}% in about 7 days (${SOURCE_LABELS.observed}).`);
        check.push("Re-run Profit Intelligence at the new supplier price.");
      }
    }
    if (ph.observations < 2) ev.push(`Only ${pl(ph.observations, "supplier price observation")} recorded — price stability can't be judged yet.`);
  }
  const t = c.trend;
  if (t?.supplierPriceChangePct !== null && t?.supplierPriceChangePct !== undefined) {
    known++;
    sources.push("observed");
    const ch = t.supplierPriceChangePct;
    if (ch >= 10) points += 2;
    else if (ch >= 5) points += 1;
    ev.push(`Supplier price ${ch >= 0 ? "up" : "down"} ${round1(Math.abs(ch))}% since an earlier observation (${SOURCE_LABELS.observed}).`);
  }
  if (t?.marginChangePts !== null && t?.marginChangePts !== undefined) {
    known++;
    sources.push("observed");
    const ch = t.marginChangePts;
    if (ch <= -5) points += 1;
    ev.push(`Estimated margin ${ch >= 0 ? "up" : "down"} ${round1(Math.abs(ch))} points since an earlier observation (${SOURCE_LABELS.observed}).`);
  }
  if (c.p.returns !== null && c.p.sales !== null && c.p.sales > 0) {
    known++;
    sources.push("user");
    const rate = (c.p.returns / c.p.sales) * 100;
    if (rate >= 10) {
      points += rate >= 20 ? 3 : 2;
      ev.push(`${pl(c.p.returns, "return")} from ${pl(c.p.sales, "sale")} (${pctText(rate)}, ${USER_SUPPLIED}).`);
      check.push("Check the reasons for returns, the supplier's product quality, and that your description matches what the supplier sends.");
    } else ev.push(`${pl(c.p.returns, "return")} from ${pl(c.p.sales, "sale")} (${pctText(rate)}, ${USER_SUPPLIED}).`);
  }
  const status = statusFromPoints(points, known ? "NOT_INDICATED" : "UNKNOWN");
  if (status === "UNKNOWN") {
    return { points: 0, d: diag(cat, "UNKNOWN", "Supplier reliability needs evidence — no stock, price history or returns data.", ev.length ? ev : ["No supplier stock, price history or returns data."], ["Re-check the supplier listing and record your returns."], insufficient("No supplier data")) };
  }
  const summary =
    status === "LIKELY"
      ? "Supplier signals are consistent with a supplier problem — stock, price or quality may be affecting sales."
      : status === "POSSIBLE"
        ? "Some supplier signals are worth checking."
        : "Supplier stock and price data don't point to a problem.";
  return { points, d: diag(cat, status, summary, ev, check, confidenceFor(c, known, sources, { analysisBased: !!a })) };
}

function insufficientData(c: Ctx, others: Built[]): Built {
  const cat = "INSUFFICIENT_DATA";
  const unknown = others.filter((o) => o.d.status === "UNKNOWN").length;
  const ev: string[] = [];
  const check: string[] = [];
  if (!c.a) {
    ev.push("No analysis available for this product.");
    check.push("Analyse the product (or refresh its analysis).");
  }
  if (c.sales30 === null && !(c.research && c.research.sold30 !== null)) {
    ev.push(`${HISTORICAL_SALES_UNAVAILABLE}.`);
    check.push("Check eBay's sold listings manually, or import eBay Product Research / your Seller Hub sales in the Data Inbox.");
  }
  if (!c.hasPerf) {
    ev.push("No listing performance supplied (views, watchers, sales).");
    check.push("Enter your listing's views, watchers and sales from eBay Seller Hub.");
  }
  const tooEarly = c.p.daysListed !== null && c.p.daysListed < 7;
  if (tooEarly) {
    ev.push(`Listed for only ${pl(c.p.daysListed!, "day")} (${USER_SUPPLIED}) — too early to draw conclusions.`);
    check.push("Give the listing at least a week or two before acting on this autopsy.");
  }
  if (c.ageHours !== null && c.ageHours > 24 * 14) {
    ev.push(`The analysis is ${pl(Math.round(c.ageHours / 24), "day")} old.`);
    check.push("Refresh the analysis for current competitor prices.");
  }
  if (c.a && c.a.dataConfidence.score < DEFAULT_SETTINGS.minDataConfidence) ev.push(`Analysis data confidence is ${Math.round(c.a.dataConfidence.score)}/100.`);
  ev.push(`${unknown} of ${others.length} categories can't be assessed with the data available.`);

  let status: AutopsyStatus;
  if ((!c.a && !c.hasPerf) || unknown >= 5) status = "LIKELY";
  else if (unknown >= 3 || tooEarly) status = "POSSIBLE";
  else status = "NOT_INDICATED";
  const summary =
    status === "LIKELY"
      ? "INSUFFICIENT DATA — too little is known to diagnose this product."
      : status === "POSSIBLE"
        ? "Important data is missing — treat the diagnosis as provisional."
        : "Enough data is available for a provisional diagnosis.";
  const confidence = computeConfidence({ freshnessHours: c.ageHours, supportingPoints: others.length - unknown, pointsForFullSupport: others.length, providerReliability: 0.8 });
  return { points: status === "LIKELY" ? 3 : status === "POSSIBLE" ? 1 : 0, d: diag(cat, status, summary, ev, check, confidence) };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

const STATUS_RANK: Record<AutopsyStatus, number> = { LIKELY: 3, POSSIBLE: 2, NOT_INDICATED: 1, UNKNOWN: 0 };

function joinLabels(labels: string[]): string {
  if (labels.length <= 1) return labels.join("");
  return `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
}

export function productAutopsy(input: AutopsyInput): AutopsyResult {
  const c = buildCtx(input ?? {});
  const others = [lowDemand(c), listingProblem(c), pricingProblem(c), competitionProblem(c), timingProblem(c), supplierProblem(c)];
  const insufficientBuilt = insufficientData(c, others);
  const all = [...others, insufficientBuilt];

  const ranked = others
    .filter((o) => o.d.status === "LIKELY" || o.d.status === "POSSIBLE")
    .sort((x, y) => STATUS_RANK[y.d.status] - STATUS_RANK[x.d.status] || y.points - x.points);
  const causes: Built[] = insufficientBuilt.d.status === "LIKELY" ? [insufficientBuilt, ...ranked] : ranked;
  const topCauses = causes.slice(0, 3).map(({ d }) => ({ category: d.category, label: d.label, status: d.status, summary: d.summary }));

  const likely = ranked.filter((o) => o.d.status === "LIKELY").map((o) => o.d.label.toLowerCase());
  const possible = ranked.filter((o) => o.d.status === "POSSIBLE").map((o) => o.d.label.toLowerCase());
  let summary: string;
  if (insufficientBuilt.d.status === "LIKELY") {
    summary = "INSUFFICIENT DATA — not enough is known to diagnose this product yet. Add your listing's performance (views, watchers, sales) and refresh the analysis, then check again.";
  } else if (likely.length) {
    summary = `The available data is most consistent with: ${joinLabels(likely)}. These are possibilities to check, not proven causes.`;
  } else if (possible.length) {
    summary = `No single cause stands out. Possible factors to check: ${joinLabels(possible)}.`;
  } else {
    summary = "Nothing in the available data points to a clear problem. Check the items below and keep collecting performance data.";
  }

  let salesDataNote: string | null = null;
  if ((!c.a || c.sales30 === null) && c.research && c.research.sold30 !== null) salesDataNote = `Demand comes from eBay Product Research for “${c.research.query}” — a search, which may include similar items.`;
  else if (!c.a || c.sales30 === null) salesDataNote = `${HISTORICAL_SALES_UNAVAILABLE} — demand is not measured yet — not low.`;
  else if (!SOLD_HISTORY_SOURCES.includes(c.a.sales.source) && c.a.sales.source !== "demo") {
    salesDataNote = `${HISTORICAL_SALES_UNAVAILABLE} — 30-day sales are ${c.a.sales.source === "observed" ? "observed" : "estimated"}, not reported sold history.`;
  }

  return {
    headline: AUTOPSY_HEADLINE,
    summary,
    topCauses,
    diagnoses: AUTOPSY_CATEGORIES.map((cat) => all.find((b) => b.d.category === cat)!.d),
    caveat: AUTOPSY_CAVEAT,
    salesDataNote,
    conversionRatePct: c.conversionPct,
    dataAvailability: { analysis: !!c.a, soldData: c.sales30 !== null, userPerformance: c.hasPerf, trend: c.trend !== null, seasonal: c.seasonal !== undefined },
    isDemo: c.a?.isDemo ?? false,
  };
}
