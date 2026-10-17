import "server-only";
import { canonicalProductUrl, sameProduct } from "@/lib/domain/product-identity";
import { realEvidence } from "@/lib/data-policy";
import { and, desc, eq } from "drizzle-orm";
import { AppError } from "@/lib/api/errors";
import { getDb, schema, type Db } from "@/lib/db/client";
import { browserCaptureSchema, captureCategory, type BrowserCapture, type ProvenanceCategory } from "@/lib/companion/contract";
import { filterCapture, type FilteredCapture } from "@/lib/companion/filter";
import { currencyFromDomain } from "@/lib/companion/adapters/dom";
import { productFromSupplierCapture, type CaptureExtras } from "@/lib/ingestion/capture-product";
import { validateRecords } from "@/lib/ingestion/schemas";
import { dedupeKey, parseDate } from "@/lib/ingestion/text";
import { trendDirection } from "@/lib/ingestion/trends";
import type { SupplierRecord, TrendRecord } from "@/lib/ingestion/types";
import { analyseReviews } from "@/lib/intelligence/reviews";
import type { OpportunityIntelligence } from "@/lib/intelligence/opportunity";
import { isUuid } from "@/lib/validation/ids";
import { analyseCaptureProduct, appendImportRecords, beginImport, finishImport, queryMatchesTitle } from "../ingestion/import-service";
import { marketQuery } from "@/lib/market/search-links";
import { DECISION_LABELS, STRENGTH_LABELS } from "@/lib/analyst/decision";
import { getProductIntelligence } from "../intelligence/intelligence-service";
import { loadUserSettings, recordImportObservation } from "../intelligence/observation-service";
import { addToWatchlist } from "../watchlist-service";
import { loadProductRow, storeMarketCapture } from "../market/market-capture";
import { sellerScopeOf } from "@/lib/market/seller-scope";
import { samePeer } from "@/lib/opportunity/cluster";

/**
 * Browser Companion captures → Arbitra.
 *
 * validate (zod) → privacy filter → idempotency (capture id) → duplicate check (same page, same
 * values, same day) → find or create the product → save the capture (history) → supplier,
 * review, listing and trend observations (with provenance) → refresh intelligence (a NEW
 * observation + signals; Market Pulse reads it) → optional watchlist. Demo products are never
 * blended with captured data. Browser data is never labelled as marketplace API data.
 */

export interface CaptureOutcome {
  captureRowId: string;
  captureId: string;
  status: "saved" | "duplicate";
  provenanceCategory: ProvenanceCategory;
  product: { id: string; title: string; isDemo: boolean; created: boolean } | null;
  refreshed: boolean;
  watchlisted: boolean;
  opportunity: { score: number | null; classification: string; confidence: string; headline: string; badges: string[] } | null;
  /** The product's ONE decision after this capture (the same one every Arbitra screen shows). */
  decision: { code: string; label: string; strength: string } | null;
  saved: { supplierObservation: boolean; reviewObservation: boolean; listingObservation: boolean; trendObservation: boolean; marketObservation?: boolean };
  /** Results pages: rows stored and how many are the same product (EXACT/STRONG) or only possible matches. */
  market?: { rows: number; matched: number; possible: number } | null;
  missing: string[];
  warnings: string[];
  links: { product: string | null; compare: string; history: string };
}

interface ProductRef {
  id: string;
  title: string;
  asin: string | null;
  gtin: string | null;
  brand: string | null;
  model: string | null;
  sourceProductId: string;
  sourceUrl: string;
  sourceMarketplace: string;
  isDemo: boolean;
}

const MAX_AGE_DAYS = 30;

async function loadProducts(db: Db, userId: string): Promise<ProductRef[]> {
  return db
    .select({ id: schema.products.id, title: schema.products.title, asin: schema.products.asin, gtin: schema.products.gtin, brand: schema.products.brand, model: schema.products.model, sourceProductId: schema.products.sourceProductId, sourceUrl: schema.products.sourceUrl, sourceMarketplace: schema.products.sourceMarketplace, isDemo: schema.products.isDemo })
    .from(schema.products)
    .where(and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)))
    .orderBy(desc(schema.products.updatedAt))
    .limit(2000);
}

function matchProduct(products: ProductRef[], f: FilteredCapture): ProductRef | null {
  const p = f.capture.product;
  const asin = p?.asin?.toUpperCase() ?? null;
  if (asin) {
    const hit = products.find((x) => x.asin?.toUpperCase() === asin || x.sourceProductId.toUpperCase() === asin || x.sourceProductId.toUpperCase().endsWith(`:${asin}`));
    if (hit) return hit;
  }
  if (p?.gtin) {
    const hit = products.find((x) => x.gtin === p.gtin);
    if (hit) return hit;
  }
  const byUrl = products.find((x) => sameProduct(x, p?.asin ?? p?.productId ?? null, f.url));
  if (byUrl) return byUrl;
  const sku = p?.sku ?? p?.productId ?? null;
  if (sku) {
    const hit = products.find((x) => x.sourceProductId.toUpperCase().endsWith(`:${sku.toUpperCase()}`));
    if (hit) return hit;
  }
  if (f.capture.pageType === "trend" && f.capture.trend?.query) {
    const hits = products.filter((x) => queryMatchesTitle(f.capture.trend!.query!, x.title));
    if (hits.length === 1) return hits[0];
  }
  if (f.capture.pageType === "search_results" && f.capture.results?.query) {
    // the search Arbitra generated for one of your products (GET EBAY MARKET DATA) links back to it
    const q = normQuery(f.capture.results.query);
    const generated = products.filter((x) => normQuery(marketQuery({ title: x.title, brand: x.brand, model: x.model })) === q);
    if (generated.length === 1) return generated[0];
    const hits = products.filter((x) => queryMatchesTitle(f.capture.results!.query!, x.title));
    if (hits.length === 1) return hits[0];
  }
  // A product you started from the Opportunity Radar without a supplier ("Supplier not chosen yet",
  // no source page): the supplier page for the SAME product (EXACT/STRONG, never a variant) completes it.
  if (["product", "supplier", "generic"].includes(f.capture.pageType) && p?.title) {
    const subject = { title: p.title, brand: p.brand ?? null, model: p.model ?? null, gtin: p.gtin ?? null, mpn: p.mpn ?? null };
    const ideas = products.filter((x) => !x.sourceUrl && !x.isDemo && samePeer({ title: x.title, brand: x.brand, model: x.model, gtin: x.gtin }, subject));
    if (ideas.length === 1) return ideas[0];
  }
  return null;
}

const normQuery = (q: string) => q.toLowerCase().replace(/[^a-z0-9/]+/g, " ").trim();

function captureProvenance(f: FilteredCapture, now: Date, kind: "supplier_observation" | "browser_observed" | "google_trends") {
  return {
    source: kind,
    label: "Browser companion capture",
    sourceType: "companion" as const,
    captureMethod: f.capture.captureMethod,
    adapter: f.capture.adapter,
    importedAt: now.toISOString(),
    observedAt: new Date(f.capture.capturedAt).toISOString(),
    confidence: f.confidence,
    rawRef: { fileName: null, row: null, fileHash: null, url: f.url },
    historical: true as const,
  };
}

/** The supplier side of a product / supplier / generic page (what it costs to buy from this site). */
export function supplierRecordFrom(f: FilteredCapture, now: Date, fallbackCurrency: string): { record: SupplierRecord; assumedCurrency: boolean } | null {
  const c = f.capture;
  if (!["product", "supplier", "generic"].includes(c.pageType)) return null;
  const p = c.product;
  const s = c.supplier;
  const title = p?.title ?? c.source.pageTitle;
  const price = s?.price ?? p?.price ?? null;
  const stock = s?.availability ?? p?.availability ?? "unknown";
  if (!title) return null;
  const observedAt = new Date(c.capturedAt).toISOString();
  const supplier = s?.name ?? f.domain;
  const ref = p?.asin ?? p?.sku ?? p?.productId ?? null;
  const currency = s?.currency ?? p?.currency ?? currencyFromDomain(f.domain);
  const variation = s?.variation ?? p?.variation ?? null;
  const record: SupplierRecord = {
    kind: "supplier_product",
    dedupeKey: dedupeKey("supplier_product", [supplier, ref ?? f.url, variation, observedAt.slice(0, 16), price, stock]),
    supplier,
    productUrl: canonicalProductUrl(f.url),
    supplierRef: ref,
    title,
    price,
    postage: s?.postage ?? p?.shippingCost ?? null,
    currency: currency ?? fallbackCurrency,
    deliveryEstimate: s?.deliveryEstimate ?? p?.deliveryEstimate ?? null,
    deliveryDaysMin: p?.deliveryDaysMin ?? null,
    deliveryDaysMax: s?.deliveryDaysMax ?? p?.deliveryDaysMax ?? null,
    stockStatus: stock,
    variation,
    brand: p?.brand ?? null,
    attributes: p?.category ? { Category: p.category } : {},
    productId: null,
    provenance: { ...captureProvenance(f, now, "supplier_observation"), source: "supplier_observation" },
  };
  return { record, assumedCurrency: !currency && price !== null };
}

function extrasFrom(c: BrowserCapture): CaptureExtras {
  return {
    model: c.product?.model, mpn: c.product?.mpn, colour: c.product?.colour, size: c.product?.size, material: c.product?.material,
    imageUrl: c.product?.imageUrl ?? null,
    category: c.product?.category ?? null,
    gtin: c.product?.gtin ?? null,
    features: c.product?.features ?? [],
    starRating: c.reviews?.averageRating ?? c.product?.starRating ?? null,
    reviewCount: c.reviews?.reviewCount ?? c.product?.reviewCount ?? null,
  };
}

/** Themes from the excerpts the user chose to capture (INFERRED by Arbitra's review analysis). */
export function themesFromExcerpts(excerpts: string[]): { positiveThemes: string[]; complaints: string[]; recurringProblems: string[] } {
  if (excerpts.length < 2) return { positiveThemes: [], complaints: [], recurringProblems: [] };
  const a = analyseReviews(excerpts.map((text, i) => ({ id: `x${i}`, text, rating: null, date: null, source: "Captured with the Arbitra companion" })));
  return {
    positiveThemes: a.customersLove.slice(0, 5).map((t) => t.label),
    complaints: a.customersComplainAbout.slice(0, 5).map((t) => t.label),
    recurringProblems: [...a.returnRiskSignals, ...a.customersComplainAbout].filter((t) => t.mentions >= 2).slice(0, 5).map((t) => t.label),
  };
}

function trendRecordFrom(f: FilteredCapture, now: Date, productId: string | null): TrendRecord | null {
  const t = f.capture.trend;
  if (!t?.query) return null;
  const points = t.values.map((v) => ({ date: parseDate(v.date), value: v.value })).filter((p): p is { date: string; value: number | null } => Boolean(p.date)).sort((a, b) => a.date.localeCompare(b.date));
  const observedAt = new Date(f.capture.capturedAt).toISOString();
  const dir = trendDirection(points);
  return {
    kind: "trend",
    dedupeKey: dedupeKey("trend", [t.query, t.region, points[0]?.date ?? observedAt.slice(0, 10), points.at(-1)?.date ?? observedAt.slice(0, 10), points.map((p) => p.value ?? "").join(",")]),
    keyword: t.query,
    geo: t.region,
    dateFrom: points[0]?.date ?? observedAt,
    dateTo: points.at(-1)?.date ?? observedAt,
    points,
    direction: dir.direction,
    changePct: dir.changePct,
    relatedTerms: [...t.relatedQueries, ...t.relatedTopics].slice(0, 50),
    productId,
    provenance: { ...captureProvenance(f, now, "google_trends"), source: "google_trends" },
  };
}

function opportunityOf(intel: OpportunityIntelligence | null | undefined): CaptureOutcome["opportunity"] {
  if (!intel) return null;
  return { score: intel.opportunity.score, classification: intel.classification.code, confidence: intel.confidence.level, headline: intel.headline, badges: intel.evidenceBadges };
}

async function outcomeForRow(db: Db, userId: string, row: typeof schema.companionCaptures.$inferSelect, extra: Partial<CaptureOutcome> = {}): Promise<CaptureOutcome> {
  const [p] = row.productId ? await db.select({ id: schema.products.id, title: schema.products.title, isDemo: schema.products.isDemo }).from(schema.products).where(and(eq(schema.products.id, row.productId), and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)))).limit(1) : [];
  return {
    captureRowId: row.id,
    captureId: row.captureId,
    status: row.status as CaptureOutcome["status"],
    provenanceCategory: row.provenanceCategory as ProvenanceCategory,
    product: p ? { ...p, created: false } : null,
    refreshed: false,
    watchlisted: false,
    opportunity: null,
    decision: null,
    saved: { supplierObservation: false, reviewObservation: false, listingObservation: false, trendObservation: false },
    missing: Array.isArray(row.unavailable) ? (row.unavailable as string[]) : [],
    warnings: [],
    links: { product: p ? `/products/${p.id}` : null, compare: `/companion/captures/${row.id}`, history: "/companion" },
    ...extra,
  };
}

export async function processBrowserCapture(userId: string, raw: unknown, opts: { tokenId?: string | null; db?: Db; now?: Date } = {}): Promise<CaptureOutcome> {
  const d = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  const parsed = browserCaptureSchema.parse(raw);
  const capturedAt = Date.parse(parsed.capturedAt);
  if (capturedAt > now.getTime() + 10 * 60_000) throw new AppError("VALIDATION", "Capture time is in the future — check your computer's clock.");
  if (capturedAt < now.getTime() - MAX_AGE_DAYS * 86_400_000) throw new AppError("VALIDATION", `Captures must be sent within ${MAX_AGE_DAYS} days.`);
  const filtered = filterCapture(parsed);
  if (!filtered.ok) throw new AppError("VALIDATION", `This page can't be captured: ${filtered.reason}`);
  const f = filtered.value;
  const c = f.capture;
  const category = captureCategory(c.captureMethod, f.origins);
  const warnings: string[] = [];

  // 1. idempotency: the same capture sent twice returns the first result
  const [again] = await d.select().from(schema.companionCaptures).where(and(eq(schema.companionCaptures.userId, userId), eq(schema.companionCaptures.captureId, c.captureId))).limit(1);
  if (again) return outcomeForRow(d, userId, again, { status: "duplicate", warnings: ["Already received — nothing new was saved."] });

  // 2. explicit product link must belong to the user
  const products = await loadProducts(d, userId);
  let target: ProductRef | null = null;
  if (c.options.productId) {
    if (!isUuid(c.options.productId)) throw new AppError("NOT_FOUND", "Product not found.");
    target = products.find((p) => p.id === c.options.productId) ?? null;
    if (!target) throw new AppError("NOT_FOUND", "Product not found.");
  } else {
    target = matchProduct(products, f);
  }
  // One seller's search page (`_ssn` / `_sasl`) is Seller Intelligence evidence. It is never linked to a
  // product: its listings would read as the product's whole market (one "competitor", one seller's sales).
  const sellerScope = c.pageType === "search_results" ? sellerScopeOf(f.url) : null;
  if (sellerScope?.scoped) target = null;

  // 3. duplicate: same page, same values, same day → recorded in history, no new observations
  const key = dedupeKey("browser_capture", [canonicalProductUrl(f.url), JSON.stringify(c.product), c.capturedAt.slice(0, 10), c.pageType, c.product?.price, c.product?.availability, c.product?.starRating, c.product?.reviewCount, c.listing?.price, c.listing?.postage, c.listing?.soldIndicator, c.reviews?.averageRating, c.reviews?.reviewCount, c.reviews?.excerpts.length, c.trend?.query, c.trend?.values.length, c.supplier?.price, c.results ? `${c.results.kind}|${c.results.query}|${c.results.pageNumber}|${c.results.totalResults}|${c.results.items.map((i) => `${i.itemId ?? i.title}:${i.price}:${i.endedAt ?? ""}`).join(",")}` : null, c.sourceList ? `${c.sourceList.kind}|${c.sourceList.pageNumber}|${c.sourceList.items.map((i) => `${i.asin}:${i.price}:${i.rank ?? ""}`).join(",")}` : null]);
  const [dup] = await d.select({ id: schema.companionCaptures.id, productId: schema.companionCaptures.productId }).from(schema.companionCaptures).where(and(eq(schema.companionCaptures.userId, userId), eq(schema.companionCaptures.dedupeKey, key), eq(schema.companionCaptures.status, "saved"))).limit(1);
  const baseRow = {
    userId,
    captureId: c.captureId,
    dedupeKey: key,
    sourceUrl: canonicalProductUrl(f.url),
    sourceDomain: f.domain,
    pageTitle: c.source.pageTitle,
    adapter: c.adapter.id,
    adapterVersion: c.adapter.version,
    pageType: c.pageType,
    captureMethod: c.captureMethod,
    provenanceCategory: category,
    capturedAt: new Date(c.capturedAt),
    tokenId: opts.tokenId ?? null,
    payload: { product: c.product, listing: c.listing, reviews: c.reviews, supplier: c.supplier, trend: c.trend, results: c.results, sourceList: c.sourceList, notes: c.notes },
    fieldOrigins: f.origins,
    unavailable: f.unavailable,
    confidence: f.confidence,
  };
  if (dup) {
    const productId = target?.id ?? dup.productId ?? null;
    const [row] = await d.insert(schema.companionCaptures).values({ ...baseRow, productId, status: "duplicate" }).returning();
    let watchlisted = false;
    if (c.options.addToWatchlist && productId) {
      await addToWatchlist(userId, productId, null, d);
      watchlisted = true;
    }
    return outcomeForRow(d, userId, row, { status: "duplicate", watchlisted, warnings: ["You already captured this page with the same values today — saved in your history, no new observation."] });
  }

  // 4. create a real (non-demo) product from the capture when nothing matches
  const settings = await loadUserSettings(d, userId);
  const sup = supplierRecordFrom(f, now, settings.currency);
  if (sup?.assumedCurrency) warnings.push(`The page didn't show a currency — ${settings.currency} (your settings) was assumed.`);
  const extras = extrasFrom(c);
  let created = false;
  if (!target && sup && c.options.createProduct !== false) {
    const sp = productFromSupplierCapture(sup.record, sup.record.provenance.observedAt, extras);
    await d
      .insert(schema.products)
      .values({ userId, sourceMarketplace: sp.sourceMarketplace, sourceUrl: sp.url || f.url, sourceProductId: sp.sourceProductId, asin: sp.asin, title: sp.title, brand: sp.brand, gtin: sp.gtin, category: sp.category, imageUrl: sp.imageUrl, specs: sp.specs, features: sp.features, dataSource: "supplier_observation", isDemo: false })
      .onConflictDoNothing({ target: [schema.products.userId, schema.products.sourceMarketplace, schema.products.sourceProductId] });
    const [row] = await d
      .select({ id: schema.products.id, title: schema.products.title, asin: schema.products.asin, gtin: schema.products.gtin, brand: schema.products.brand, model: schema.products.model, sourceProductId: schema.products.sourceProductId, sourceUrl: schema.products.sourceUrl, sourceMarketplace: schema.products.sourceMarketplace, isDemo: schema.products.isDemo })
      .from(schema.products)
      .where(and(and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)), eq(schema.products.sourceMarketplace, sp.sourceMarketplace), eq(schema.products.sourceProductId, sp.sourceProductId)))
      .limit(1);
    target = row ?? null;
    created = Boolean(row) && !products.some((p) => p.id === row.id);
  }
  if (!target && c.pageType === "listing") warnings.push("This listing isn't linked to one of your products — choose a product in the companion to compare it.");
  if (!target && c.pageType === "search_results")
    warnings.push(
      sellerScope?.scoped
        ? `Saved to Seller Intelligence${sellerScope.seller ? ` for ${sellerScope.seller}` : ""}. One seller's page is never counted as a product's market.`
        : "These results aren't linked to one of your products — choose the product in the companion so Arbitra can match them.",
    );

  // 5. capture history row
  const [captureRow] = await d.insert(schema.companionCaptures).values({ ...baseRow, productId: target?.id ?? null, status: "saved" }).returning();
  const saved = { supplierObservation: false, reviewObservation: false, listingObservation: false, trendObservation: false, marketObservation: false };
  let market: CaptureOutcome["market"] = null;
  let supplierImportId: string | null = null;

  // 6. supplier observation (through the import pipeline: validation, dedupe, provenance)
  if (sup) {
    const { importId } = await beginImport(userId, { kind: "supplier_products", sourceType: "companion", fileName: null, fileHash: null, summary: { rowsTotal: 1, rowsSkipped: 0, duplicates: 0, stale: false } }, d);
    const res = await appendImportRecords(userId, importId, { records: [JSON.parse(JSON.stringify(sup.record))], productId: target?.id ?? null, createProducts: false }, d, { reanalyseCaptureProducts: false });
    await finishImport(userId, importId, d, { refresh: false });
    supplierImportId = importId;
    saved.supplierObservation = res.inserted > 0;
  }

  // 6b. a supplier LIST page (Amazon search / Best Sellers): each priced product becomes a loose supplier
  //     observation for the Opportunity Radar — never a product, never eBay demand. A rank, badge or
  //     "bought in past month" is kept as the supplier's own text signal.
  if (c.pageType === "source_list" && c.sourceList?.items.length) {
    const list = c.sourceList;
    const observedAt = new Date(c.capturedAt).toISOString();
    const store = list.store ?? f.domain;
    const priced = list.items.filter((i) => i.price !== null).slice(0, 120);
    const records = priced.map((i) => ({
      kind: "supplier_product",
      dedupeKey: dedupeKey("supplier_list_item", [store, i.asin, observedAt.slice(0, 10), i.price]),
      supplier: store,
      productUrl: i.url,
      supplierRef: i.asin,
      title: i.title,
      price: i.price,
      postage: null,
      currency: i.currency ?? currencyFromDomain(f.domain) ?? settings.currency,
      deliveryEstimate: null,
      deliveryDaysMin: null,
      deliveryDaysMax: null,
      stockStatus: "unknown",
      variation: null,
      brand: null,
      attributes: Object.fromEntries(
        Object.entries({ List: list.listName, Rank: i.rank ? `#${i.rank}` : null, Rating: i.rating !== null ? String(i.rating) : null, Ratings: i.reviewCount !== null ? String(i.reviewCount) : null, Badge: i.badge, Bought: i.salesIndicator, Sponsored: i.sponsored ? "yes" : null, Image: i.imageUrl }).filter((e): e is [string, string] => Boolean(e[1])),
      ),
      productId: null,
      provenance: { ...captureProvenance(f, now, "supplier_observation"), source: "supplier_observation" },
    }));
    if (records.length) {
      const { importId } = await beginImport(userId, { kind: "supplier_products", sourceType: "companion", fileName: null, fileHash: null, summary: { rowsTotal: records.length, rowsSkipped: list.items.length - records.length, duplicates: 0, stale: false } }, d);
      const res = await appendImportRecords(userId, importId, { records: JSON.parse(JSON.stringify(records)), productId: null, createProducts: false }, d, { reanalyseCaptureProducts: false });
      await finishImport(userId, importId, d, { refresh: false });
      supplierImportId = importId;
      saved.supplierObservation = res.inserted > 0;
      warnings.push(`${res.inserted} product${res.inserted === 1 ? "" : "s"} from this list saved to your Opportunity Radar${list.items.length > priced.length ? ` (${list.items.length - priced.length} without a visible price skipped)` : ""}. Arbitra matches them to eBay demand it has seen — Amazon's ranking is never counted as eBay sales.`);
    } else {
      warnings.push("None of the products on this list showed a price, so nothing was saved.");
    }
  }

  // 7. review intelligence (summary + excerpts the user chose; themes inferred from excerpts when not supplied)
  const rv = c.reviews;
  const rating = rv?.averageRating ?? c.product?.starRating ?? null;
  const reviewCount = rv?.reviewCount ?? c.product?.reviewCount ?? null;
  if (rating !== null || reviewCount !== null || (rv && rv.excerpts.length)) {
    const supplied = rv && (rv.positiveThemes.length || rv.complaints.length || rv.recurringProblems.length);
    const themes = supplied ? { positiveThemes: rv.positiveThemes, complaints: rv.complaints, recurringProblems: rv.recurringProblems } : themesFromExcerpts(rv?.excerpts ?? []);
    const themesOrigin = supplied ? (f.origins["reviews.complaints"] ?? f.origins["reviews.recurringProblems"] ?? f.origins["reviews.positiveThemes"] ?? "user_supplied") : themes.positiveThemes.length || themes.complaints.length ? "inferred" : null;
    await d.insert(schema.reviewObservations).values({
      userId,
      productId: target?.id ?? null,
      captureRowId: captureRow.id,
      sourceUrl: canonicalProductUrl(f.url),
      sourceDomain: f.domain,
      averageRating: rating,
      reviewCount,
      distribution: rv?.distribution ?? null,
      excerpts: rv?.excerpts ?? [],
      positiveThemes: themes.positiveThemes,
      complaints: themes.complaints,
      recurringProblems: themes.recurringProblems,
      themesOrigin,
      observedAt: new Date(c.capturedAt),
      provenance: captureProvenance(f, now, "browser_observed"),
    });
    saved.reviewObservation = true;
  }

  // 8. a marketplace listing the user viewed (competitor research)
  const l = c.listing;
  if (l && (l.price !== null || l.title)) {
    await d.insert(schema.listingObservations).values({
      userId,
      productId: target?.id ?? null,
      captureRowId: captureRow.id,
      sourceUrl: canonicalProductUrl(f.url),
      sourceDomain: f.domain,
      listingId: l.listingId,
      title: l.title,
      price: l.price,
      postage: l.postage,
      currency: l.currency ?? currencyFromDomain(f.domain),
      condition: l.condition,
      seller: l.seller,
      sellerFeedbackScore: l.sellerFeedbackScore,
      sellerFeedbackPct: l.sellerFeedbackPct,
      soldIndicator: l.soldIndicator,
      soldCount: l.soldCount,
      observedAt: new Date(c.capturedAt),
      provenance: captureProvenance(f, now, "browser_observed"),
    });
    saved.listingObservation = true;
  }

  // 8b. market history: results pages and listing pages, identity-matched to the product (never overwritten)
  if (c.pageType === "search_results" || c.pageType === "listing") {
    const productRow = target ? await loadProductRow(d, target.id) : null;
    const stored = await storeMarketCapture(d, userId, captureRow.id, c, productRow, captureProvenance(f, now, "browser_observed"), canonicalProductUrl(f.url));
    if (stored.rows) {
      saved.marketObservation = true;
      market = { rows: stored.rows, matched: stored.matched, possible: stored.possible };
      if (c.pageType === "search_results" && target && stored.matched === 0) warnings.push(stored.possible ? `${stored.possible} result${stored.possible === 1 ? " looks" : "s look"} similar but none is confirmed as this exact product — try a search with its brand and model.` : "None of these results match this product — check the search term.");
    }
  }

  // 9. Google Trends values (only those the page/user supplied)
  const tr = trendRecordFrom(f, now, target?.id ?? null);
  if (tr) {
    const { importId } = await beginImport(userId, { kind: "google_trends", sourceType: "companion", fileName: null, fileHash: null, summary: { rowsTotal: 1, rowsSkipped: 0, duplicates: 0, stale: false } }, d);
    const res = await appendImportRecords(userId, importId, { records: [JSON.parse(JSON.stringify(tr))], productId: target?.id ?? null }, d);
    await finishImport(userId, importId, d, { refresh: false });
    saved.trendObservation = res.inserted > 0;
  }

  await d.update(schema.companionCaptures).set({ productId: target?.id ?? null, importId: supplierImportId }).where(eq(schema.companionCaptures.id, captureRow.id));

  // 10. refresh intelligence for a real product (never blend with demo)
  let refreshed = false;
  let opportunity: CaptureOutcome["opportunity"] = null;
  if (target && !target.isDemo && Object.values(saved).some(Boolean)) {
    if (sup) {
      const valid = validateRecords("supplier_products", [JSON.parse(JSON.stringify(sup.record))], now).valid[0];
      if (valid?.kind === "supplier_product") {
        const res = await analyseCaptureProduct(d, userId, valid, { id: target.id, sourceProductId: target.sourceProductId, sourceMarketplace: target.sourceMarketplace }, extras);
        refreshed = true;
        opportunity = opportunityOf((await getProductIntelligence(userId, target.id, res.result, d)).intel);
      }
    } else {
      const rec = await recordImportObservation(d, { userId, productId: target.id, importId: supplierImportId, settings, now });
      refreshed = Boolean(rec);
      opportunity = opportunityOf(rec?.intel);
    }
  } else if (target?.isDemo) {
    warnings.push("This product uses demo data — your capture is saved and shown on it, but never combined with demo values.");
  }

  // the one decision every screen shows (never the score classification's own word)
  let decision: CaptureOutcome["decision"] = null;
  if (refreshed && target && !target.isDemo) {
    try {
      const { getProductDecisions } = await import("../analyst/product-case-service");
      const s = (await getProductDecisions(userId, [target.id], now, d)).get(target.id);
      if (s) decision = { code: s.decision, label: DECISION_LABELS[s.decision], strength: STRENGTH_LABELS[s.strength] };
    } catch {
      // the capture is saved either way; Arbitra shows the decision on the product page
    }
  }

  // 11. watchlist
  let watchlisted = false;
  if (c.options.addToWatchlist && target) {
    await addToWatchlist(userId, target.id, null, d);
    watchlisted = true;
  } else if (c.options.addToWatchlist) warnings.push("Nothing to add to the watchlist — this capture isn't linked to a product.");

  return {
    captureRowId: captureRow.id,
    captureId: c.captureId,
    status: "saved",
    provenanceCategory: category,
    product: target ? { id: target.id, title: target.title, isDemo: target.isDemo, created } : null,
    refreshed,
    watchlisted,
    opportunity,
    decision,
    saved,
    market,
    missing: f.unavailable,
    warnings,
    links: { product: target ? `/products/${target.id}` : null, compare: `/companion/captures/${captureRow.id}`, history: "/companion" },
  };
}

// ---------------------------------------------------------------------------
// Read models (capture history + compare)
// ---------------------------------------------------------------------------

export interface CaptureRowView {
  id: string;
  captureId: string;
  sourceUrl: string;
  sourceDomain: string;
  pageTitle: string | null;
  adapter: string;
  pageType: string;
  captureMethod: string;
  provenanceCategory: ProvenanceCategory;
  capturedAt: string;
  status: string;
  productId: string | null;
  confidence: number;
  fieldOrigins: Record<string, string>;
  unavailable: string[];
  payload: Pick<BrowserCapture, "product" | "listing" | "reviews" | "supplier" | "trend" | "notes"> & { results?: BrowserCapture["results"]; sourceList?: BrowserCapture["sourceList"] };
}

function rowView(r: typeof schema.companionCaptures.$inferSelect): CaptureRowView {
  return {
    id: r.id,
    captureId: r.captureId,
    sourceUrl: r.sourceUrl,
    sourceDomain: r.sourceDomain,
    pageTitle: r.pageTitle,
    adapter: r.adapter,
    pageType: r.pageType,
    captureMethod: r.captureMethod,
    provenanceCategory: r.provenanceCategory as ProvenanceCategory,
    capturedAt: r.capturedAt.toISOString(),
    status: r.status,
    productId: r.productId,
    confidence: r.confidence,
    fieldOrigins: (r.fieldOrigins as Record<string, string>) ?? {},
    unavailable: Array.isArray(r.unavailable) ? (r.unavailable as string[]) : [],
    payload: r.payload as CaptureRowView["payload"],
  };
}

export async function listCaptures(userId: string, opts: { limit?: number; productId?: string } = {}, db?: Db): Promise<CaptureRowView[]> {
  const d = db ?? (await getDb());
  const conds = [eq(schema.companionCaptures.userId, userId)];
  if (opts.productId && isUuid(opts.productId)) conds.push(eq(schema.companionCaptures.productId, opts.productId));
  const rows = await d.select().from(schema.companionCaptures).where(and(...conds)).orderBy(desc(schema.companionCaptures.receivedAt)).limit(Math.min(500, opts.limit ?? 100));
  return rows.map(rowView);
}

/** One capture plus earlier captures of the same product / page (for COMPARE). */
export async function getCaptureComparison(userId: string, captureRowId: string, db?: Db): Promise<{ capture: CaptureRowView; earlier: CaptureRowView[]; product: { id: string; title: string; isDemo: boolean } | null } | null> {
  const d = db ?? (await getDb());
  if (!isUuid(captureRowId)) return null;
  const [row] = await d.select().from(schema.companionCaptures).where(and(eq(schema.companionCaptures.id, captureRowId), eq(schema.companionCaptures.userId, userId))).limit(1);
  if (!row) return null;
  const sameKey = row.productId ? eq(schema.companionCaptures.productId, row.productId) : eq(schema.companionCaptures.sourceUrl, row.sourceUrl);
  const others = await d.select().from(schema.companionCaptures).where(and(eq(schema.companionCaptures.userId, userId), sameKey)).orderBy(desc(schema.companionCaptures.capturedAt)).limit(30);
  const [p] = row.productId ? await d.select({ id: schema.products.id, title: schema.products.title, isDemo: schema.products.isDemo }).from(schema.products).where(and(eq(schema.products.id, row.productId), and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)))).limit(1) : [];
  return { capture: rowView(row), earlier: others.filter((o) => o.id !== row.id).map(rowView), product: p ?? null };
}
