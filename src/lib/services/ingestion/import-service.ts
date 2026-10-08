import "server-only";
import { realEvidence } from "@/lib/data-policy";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@/lib/api/errors";
import { getDb, schema, type Db } from "@/lib/db/client";
import type { PricePoint } from "@/lib/domain/price-history";
import type { DataSource } from "@/lib/domain/types";
import { analysisFromCapture, CAPTURE_MARKETPLACE, productFromSupplierCapture, type CaptureExtras } from "@/lib/ingestion/capture-product";
import type { AnalysisResult } from "@/lib/domain/analysis";
import { captureRequestSchema } from "@/lib/ingestion/companion";
import { computeOwnBusiness, type OwnBusinessIntelligence } from "@/lib/ingestion/own-business";
import { processFields } from "@/lib/ingestion/pipeline";
import { redactText } from "@/lib/ingestion/privacy";
import { importKindSchema, sourceTypeSchema, validateRecords, type ValidatedRecord } from "@/lib/ingestion/schemas";
import { IMPORT_KIND_LABELS, PRODUCT_RESEARCH_PROVENANCE, SOURCE_FOR_KIND, type ImportKind, type Provenance, type SourceType, type SupplierRecord } from "@/lib/ingestion/types";
import type { ImportOutcome } from "@/lib/ingestion/outcome";
import { isUuid } from "@/lib/validation/ids";
import { persistAnalysis } from "../analysis-service";
import { loadUserSettings, recordImportObservation } from "../intelligence/observation-service";
import { captureExtrasFor } from "../companion/extras";
import { ownSaleRowToSale } from "./evidence-service";

/**
 * Real Data Ingestion — persistence and intelligence refresh.
 *
 * Flow: the browser parses the file, strips buyer data and previews it → `beginImport`
 * (one row in data_imports) → `appendImportRecords` in ≤1 MB chunks (server re-validates every
 * record, rebuilds provenance, dedupes against earlier imports, links records to products)
 * → `finishImport` (new observations + signals for every affected non-demo product).
 * Nothing overwrites earlier observations; demo products never absorb imported data.
 */

const MAX_RECORDS_PER_IMPORT = 50_000;
const MAX_REFRESH_PER_IMPORT = 40;
const MAX_ISSUES_STORED = 200;

const issueSchema = z.object({ row: z.number().int().nullable(), severity: z.enum(["error", "warning"]), code: z.string().max(40), message: z.string().max(300) });

export const beginImportSchema = z.object({
  kind: importKindSchema,
  sourceType: sourceTypeSchema,
  fileName: z.string().max(200).nullable().optional(),
  fileHash: z.string().max(80).nullable().optional(),
  summary: z.object({
    rowsTotal: z.number().int().min(0).max(1_000_000),
    rowsSkipped: z.number().int().min(0).max(1_000_000),
    duplicates: z.number().int().min(0).max(1_000_000),
    warnings: z.array(z.string().max(300)).max(50).default([]),
    issues: z.array(issueSchema).max(MAX_ISSUES_STORED).default([]),
    piiColumnsRemoved: z.array(z.string().max(100)).max(100).default([]),
    ignoredColumns: z.array(z.string().max(100)).max(200).default([]),
    periodStart: z.string().nullable().optional(),
    periodEnd: z.string().nullable().optional(),
    currency: z.string().max(3).nullable().optional(),
    stale: z.boolean().default(false),
    confidence: z.object({ level: z.string().max(30), score: z.number().min(0).max(100), reasons: z.array(z.string().max(200)).max(20) }).optional(),
  }),
});
export type BeginImportInput = z.input<typeof beginImportSchema>;

export const appendRecordsSchema = z.object({
  records: z.array(z.unknown()).min(1).max(5_000),
  /** Link records without their own product to this product. */
  productId: z.string().uuid().nullable().optional(),
  /** Supplier captures with no matching product become new (non-demo) products. */
  createProducts: z.boolean().optional(),
});


const toDate = (s: string | null | undefined) => (s && !Number.isNaN(Date.parse(s)) ? new Date(s) : null);
const cleanIssue = (i: z.output<typeof issueSchema>) => ({ ...i, message: redactText(i.message) });

/** Server-built provenance (the client only supplies the row, observation time and confidence). */
function provenanceFor(kind: ImportKind, sourceType: SourceType, imp: { fileName: string | null; fileHash: string | null; importedAt: Date }, p: { observedAt: string; confidence: number; row: number | null }): Provenance {
  return {
    source: SOURCE_FOR_KIND[kind],
    label: kind === "product_research" ? PRODUCT_RESEARCH_PROVENANCE : IMPORT_KIND_LABELS[kind],
    sourceType,
    importedAt: imp.importedAt.toISOString(),
    observedAt: new Date(p.observedAt).toISOString(),
    confidence: Math.max(0, Math.min(1, p.confidence)),
    rawRef: { fileName: imp.fileName, row: p.row, fileHash: imp.fileHash },
    historical: true,
  };
}

async function loadImportRow(db: Db, userId: string, importId: string) {
  if (!isUuid(importId)) throw new AppError("NOT_FOUND", "Import not found.");
  const [row] = await db.select().from(schema.dataImports).where(and(eq(schema.dataImports.id, importId), eq(schema.dataImports.userId, userId))).limit(1);
  if (!row) throw new AppError("NOT_FOUND", "Import not found.");
  return row;
}

export async function beginImport(userId: string, raw: unknown, db?: Db): Promise<{ importId: string }> {
  const d = db ?? (await getDb());
  const input = beginImportSchema.parse(raw);
  const s = input.summary;
  const issues = [...s.issues.map(cleanIssue), ...s.warnings.map((w) => ({ row: null, severity: "warning" as const, code: "SUMMARY", message: redactText(w) }))].slice(0, MAX_ISSUES_STORED);
  const [row] = await d
    .insert(schema.dataImports)
    .values({
      userId,
      kind: input.kind,
      sourceType: input.sourceType,
      status: "open",
      fileName: input.fileName ? redactText(input.fileName) : null,
      fileHash: input.fileHash ?? null,
      rowsTotal: s.rowsTotal,
      rowsSkipped: s.rowsSkipped,
      duplicates: s.duplicates,
      warnings: s.issues.filter((i) => i.severity === "warning").length + s.warnings.length,
      piiColumnsRemoved: s.piiColumnsRemoved.map((c) => redactText(c)),
      ignoredColumns: s.ignoredColumns.map((c) => redactText(c)),
      issues,
      periodStart: toDate(s.periodStart),
      periodEnd: toDate(s.periodEnd),
      currency: s.currency ?? null,
      stale: s.stale,
      confidence: s.confidence ?? {},
    })
    .returning({ id: schema.dataImports.id });
  return { importId: row.id };
}

// ---------------------------------------------------------------------------
// Product linking
// ---------------------------------------------------------------------------

interface ProductRef {
  id: string;
  title: string;
  asin: string | null;
  sourceProductId: string;
  sourceUrl: string;
  sourceMarketplace: string;
  isDemo: boolean;
}

const STOP = new Set(["the", "and", "for", "with", "set", "pack", "new", "uk", "of", "in", "to", "a"]);
const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((t) => t.length >= 3 && !STOP.has(t));

/** A research query / trend keyword matches a product when every meaningful query word is in its title (2+ words). */
export function queryMatchesTitle(query: string, title: string): boolean {
  const q = [...new Set(tokens(query))];
  if (q.length < 2) return false;
  const t = new Set(tokens(title));
  return q.every((w) => t.has(w) || t.has(w.replace(/s$/, "")) || t.has(`${w}s`));
}

async function loadProductRefs(db: Db, userId: string): Promise<ProductRef[]> {
  return db
    .select({ id: schema.products.id, title: schema.products.title, asin: schema.products.asin, sourceProductId: schema.products.sourceProductId, sourceUrl: schema.products.sourceUrl, sourceMarketplace: schema.products.sourceMarketplace, isDemo: schema.products.isDemo })
    .from(schema.products)
    .where(and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)))
    .orderBy(desc(schema.products.updatedAt))
    .limit(2000);
}

function matchByRef(products: ProductRef[], ref: string | null, url: string | null): ProductRef | null {
  const r = ref?.toLowerCase() ?? null;
  return (
    products.find((p) => r && ((p.asin && p.asin.toLowerCase() === r) || p.sourceProductId.toLowerCase() === r || p.sourceProductId.toLowerCase().endsWith(`:${r}`))) ??
    products.find((p) => url && p.sourceUrl && p.sourceUrl === url) ??
    null
  );
}

function matchByQuery(products: ProductRef[], query: string): ProductRef | "ambiguous" | null {
  const hits = products.filter((p) => queryMatchesTitle(query, p.title));
  return hits.length === 1 ? hits[0] : hits.length > 1 ? "ambiguous" : null;
}

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

type Ctx = { userId: string; importId: string; kind: ImportKind; sourceType: SourceType; imp: { fileName: string | null; fileHash: string | null; importedAt: Date } };

async function insertRecords(db: Db, ctx: Ctx, records: ValidatedRecord[], productFor: (r: ValidatedRecord) => string | null): Promise<{ inserted: Array<{ id: string; productId: string | null; kind: ValidatedRecord["kind"] }> }> {
  const out: Array<{ id: string; productId: string | null; kind: ValidatedRecord["kind"] }> = [];
  const base = (r: ValidatedRecord) => ({ userId: ctx.userId, importId: ctx.importId, dedupeKey: r.dedupeKey, provenance: provenanceFor(ctx.kind, ctx.sourceType, ctx.imp, r.provenance) });
  const chunks = <T,>(arr: T[], n = 500) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

  const sales = records.filter((r): r is Extract<ValidatedRecord, { kind: "own_sale" }> => r.kind === "own_sale");
  for (const c of chunks(sales)) {
    const rows = await db
      .insert(schema.ownSales)
      .values(c.map((r) => ({ ...base(r), productId: productFor(r), itemId: r.itemId, sku: r.sku, title: r.title, quantity: r.quantity, unitPrice: r.unitPrice, postageCharged: r.postageCharged, totalPrice: r.totalPrice, ebayFees: r.ebayFees === null ? null : Math.abs(r.ebayFees), adFees: r.adFees === null ? null : Math.abs(r.adFees), soldViaPromoted: r.soldViaPromoted, currency: r.currency, saleDate: new Date(r.saleDate), variation: r.variation })))
      .onConflictDoNothing({ target: [schema.ownSales.userId, schema.ownSales.dedupeKey] })
      .returning({ id: schema.ownSales.id, productId: schema.ownSales.productId });
    out.push(...rows.map((x) => ({ ...x, kind: "own_sale" as const })));
  }
  const listings = records.filter((r): r is Extract<ValidatedRecord, { kind: "own_listing" }> => r.kind === "own_listing");
  for (const c of chunks(listings)) {
    const rows = await db
      .insert(schema.ownListingSnapshots)
      .values(c.map((r) => ({ ...base(r), productId: productFor(r), itemId: r.itemId, sku: r.sku, title: r.title, price: r.price, currency: r.currency, quantityAvailable: r.quantityAvailable, quantitySold: r.quantitySold, watchers: r.watchers, status: r.status, startDate: toDate(r.startDate), categoryName: r.categoryName, impressions: r.impressions, pageViews: r.pageViews, clickThroughPct: r.clickThroughPct, salesConversionPct: r.salesConversionPct, promotedStatus: r.promotedStatus, periodStart: toDate(r.periodStart), periodEnd: toDate(r.periodEnd), observedAt: new Date(r.provenance.observedAt) })))
      .onConflictDoNothing({ target: [schema.ownListingSnapshots.userId, schema.ownListingSnapshots.dedupeKey] })
      .returning({ id: schema.ownListingSnapshots.id, productId: schema.ownListingSnapshots.productId });
    out.push(...rows.map((x) => ({ ...x, kind: "own_listing" as const })));
  }
  const ads = records.filter((r): r is Extract<ValidatedRecord, { kind: "ad_stat" }> => r.kind === "ad_stat");
  for (const c of chunks(ads)) {
    const rows = await db
      .insert(schema.ownAdStats)
      .values(c.map((r) => ({ ...base(r), itemId: r.itemId, title: r.title, campaign: r.campaign, impressions: r.impressions, clicks: r.clicks, soldQuantity: r.soldQuantity, salesAmount: r.salesAmount, adFees: r.adFees, adRatePct: r.adRatePct, currency: r.currency, periodStart: toDate(r.periodStart), periodEnd: toDate(r.periodEnd) })))
      .onConflictDoNothing({ target: [schema.ownAdStats.userId, schema.ownAdStats.dedupeKey] })
      .returning({ id: schema.ownAdStats.id });
    out.push(...rows.map((x) => ({ ...x, productId: null, kind: "ad_stat" as const })));
  }
  const research = records.filter((r): r is Extract<ValidatedRecord, { kind: "product_research" }> => r.kind === "product_research");
  for (const c of chunks(research)) {
    const rows = await db
      .insert(schema.marketResearchObservations)
      .values(c.map((r) => ({ ...base(r), productId: productFor(r), query: r.query, marketplace: r.marketplace, periodLabel: r.periodLabel, periodDays: r.periodDays, avgSoldPrice: r.avgSoldPrice, soldPriceMin: r.soldPriceMin, soldPriceMax: r.soldPriceMax, sellThroughPct: r.sellThroughPct, totalSold: r.totalSold, sellerCount: r.sellerCount, avgShipping: r.avgShipping, freeShippingPct: r.freeShippingPct, trend: r.trend, filters: r.filters, notes: r.notes, currency: r.currency, observedAt: new Date(r.provenance.observedAt), provenanceLabel: PRODUCT_RESEARCH_PROVENANCE, confidence: r.provenance.confidence })))
      .onConflictDoNothing({ target: [schema.marketResearchObservations.userId, schema.marketResearchObservations.dedupeKey] })
      .returning({ id: schema.marketResearchObservations.id, productId: schema.marketResearchObservations.productId });
    out.push(...rows.map((x) => ({ ...x, kind: "product_research" as const })));
  }
  const suppliers = records.filter((r): r is Extract<ValidatedRecord, { kind: "supplier_product" }> => r.kind === "supplier_product");
  for (const c of chunks(suppliers)) {
    const rows = await db
      .insert(schema.supplierObservations)
      .values(c.map((r) => ({ ...base(r), productId: productFor(r), supplier: r.supplier, productUrl: r.productUrl, supplierRef: r.supplierRef, title: r.title, price: r.price, postage: r.postage, currency: r.currency, deliveryEstimate: r.deliveryEstimate, deliveryDaysMin: r.deliveryDaysMin, deliveryDaysMax: r.deliveryDaysMax, stockStatus: r.stockStatus, variation: r.variation, brand: r.brand, attributes: r.attributes, observedAt: new Date(r.provenance.observedAt), confidence: r.provenance.confidence })))
      .onConflictDoNothing({ target: [schema.supplierObservations.userId, schema.supplierObservations.dedupeKey] })
      .returning({ id: schema.supplierObservations.id, productId: schema.supplierObservations.productId });
    out.push(...rows.map((x) => ({ ...x, kind: "supplier_product" as const })));
  }
  const trends = records.filter((r): r is Extract<ValidatedRecord, { kind: "trend" }> => r.kind === "trend");
  for (const c of chunks(trends)) {
    const rows = await db
      .insert(schema.trendObservations)
      .values(c.map((r) => {
        const latest = [...r.points].reverse().find((p) => p.value !== null)?.value ?? null;
        return { ...base(r), productId: productFor(r), keyword: r.keyword, geo: r.geo, dateFrom: new Date(r.dateFrom), dateTo: new Date(r.dateTo), points: r.points, direction: r.direction, changePct: r.changePct, latestValue: latest === null ? null : Math.round(latest), relatedTerms: r.relatedTerms, observedAt: new Date(r.provenance.observedAt) };
      }))
      .onConflictDoNothing({ target: [schema.trendObservations.userId, schema.trendObservations.dedupeKey] })
      .returning({ id: schema.trendObservations.id, productId: schema.trendObservations.productId });
    out.push(...rows.map((x) => ({ ...x, kind: "trend" as const })));
  }
  return { inserted: out };
}

/** Create — or re-analyse — the provider-independent product for a supplier capture. */
export async function analyseCaptureProduct(
  db: Db,
  userId: string,
  rec: Extract<ValidatedRecord, { kind: "supplier_product" }>,
  existing: Pick<ProductRef, "id" | "sourceProductId"> | null,
  extrasIn?: CaptureExtras,
): Promise<{ id: string; title: string; created: boolean; result: AnalysisResult }> {
  const settings = await loadUserSettings(db, userId);
  const now = new Date();
  const record: SupplierRecord = { ...rec, provenance: { source: "supplier_observation", label: "Supplier observation", sourceType: "manual", importedAt: now.toISOString(), observedAt: rec.provenance.observedAt, confidence: rec.provenance.confidence, rawRef: null, historical: true } };
  const extras = extrasIn ?? (existing ? await captureExtrasFor(db, userId, existing.id) : {});
  const product = productFromSupplierCapture(record, rec.provenance.observedAt, extras);
  if (existing) product.sourceProductId = existing.sourceProductId; // keep the product identity stable
  const history: PricePoint[] = [];
  if (existing) {
    const snaps = await db
      .select({ capturedAt: schema.sourceProductSnapshots.capturedAt, price: schema.sourceProductSnapshots.price, source: schema.sourceProductSnapshots.dataSource })
      .from(schema.sourceProductSnapshots)
      .where(eq(schema.sourceProductSnapshots.productId, existing.id))
      .orderBy(asc(schema.sourceProductSnapshots.capturedAt))
      .limit(500);
    for (const s of snaps) if (s.price !== null) history.push({ capturedAt: s.capturedAt.toISOString(), price: s.price, source: s.source as DataSource });
  }
  if (product.price.value !== null) history.push({ capturedAt: product.checkedAt, price: product.price.value, source: "supplier_observation" });
  const result = analysisFromCapture(product, settings, history, now);
  const saved = await persistAnalysis(db, userId, product, result, { sales: new Map(), settings });
  return { id: saved.productId, title: product.title, created: !existing, result };
}

export async function appendImportRecords(
  userId: string,
  importId: string,
  raw: unknown,
  db?: Db,
  internal: { reanalyseCaptureProducts?: boolean } = {},
): Promise<{ received: number; inserted: number; duplicates: number; rejected: number; createdProducts: Array<{ id: string; title: string }>; linkedProductIds: string[] }> {
  const d = db ?? (await getDb());
  const imp = await loadImportRow(d, userId, importId);
  if (imp.status !== "open") throw new AppError("CONFLICT", "This import is already complete.");
  const input = appendRecordsSchema.parse(raw);
  if (imp.rowsImported + imp.duplicates + input.records.length > MAX_RECORDS_PER_IMPORT) throw new AppError("VALIDATION", `Imports are limited to ${MAX_RECORDS_PER_IMPORT.toLocaleString("en-GB")} records — split the file.`);
  const kind = imp.kind as ImportKind;
  const now = new Date();
  const { valid, rejected } = validateRecords(kind, input.records, now);

  const products = await loadProductRefs(d, userId);
  const owned = new Map(products.map((p) => [p.id, p]));
  const forced = input.productId && owned.has(input.productId) ? input.productId : null;
  if (input.productId && !forced) throw new AppError("NOT_FOUND", "Product not found.");
  const notes: string[] = [];
  let ambiguous = 0;
  const createdProducts: Array<{ id: string; title: string }> = [];
  const reanalysed = new Set<string>();

  // Supplier captures: link to a product (explicit → ASIN/ref/URL), or create a capture product.
  const supplierLinks = new Map<ValidatedRecord, string>();
  for (const r of valid) {
    if (r.kind !== "supplier_product") continue;
    let target = forced ?? (r.productId && owned.has(r.productId) ? r.productId : null) ?? matchByRef(products, r.supplierRef, r.productUrl)?.id ?? null;
    const targetRef = target ? owned.get(target) ?? null : null;
    const isCaptureProduct = targetRef?.sourceMarketplace === CAPTURE_MARKETPLACE;
    if ((!target && input.createProducts) || (isCaptureProduct && internal.reanalyseCaptureProducts !== false)) {
      if (createdProducts.length + reanalysed.size < 25) {
        const res = await analyseCaptureProduct(d, userId, r, targetRef);
        target = res.id;
        reanalysed.add(res.id);
        if (res.created) {
          createdProducts.push({ id: res.id, title: res.title });
          const ref: ProductRef = { id: res.id, title: res.title, asin: null, sourceProductId: "", sourceUrl: r.productUrl ?? "", sourceMarketplace: CAPTURE_MARKETPLACE, isDemo: false };
          products.unshift(ref);
          owned.set(res.id, ref);
        }
      } else notes.push("Only 25 supplier products are created or re-analysed per upload — import the rest separately");
    }
    if (target) supplierLinks.set(r, target);
  }

  const productFor = (r: ValidatedRecord): string | null => {
    if (r.kind === "supplier_product") return supplierLinks.get(r) ?? null;
    if (r.kind === "product_research" || r.kind === "trend") {
      if (forced) return forced;
      if (r.productId && owned.has(r.productId)) return r.productId;
      const m = matchByQuery(products, r.kind === "trend" ? r.keyword : r.query);
      if (m === "ambiguous") {
        ambiguous++;
        return null;
      }
      return m?.id ?? null;
    }
    if (r.kind === "own_sale" || r.kind === "own_listing") {
      if (forced) return forced;
      return matchByRef(products, r.sku, null)?.id ?? null;
    }
    return null;
  };

  const ctx: Ctx = { userId, importId, kind, sourceType: imp.sourceType as SourceType, imp: { fileName: imp.fileName, fileHash: imp.fileHash, importedAt: imp.importedAt } };
  const { inserted } = await insertRecords(d, ctx, valid, productFor);
  const duplicates = valid.length - inserted.length;
  if (ambiguous) notes.push(`${ambiguous} row(s) matched more than one of your products — open the product and link the capture there`);
  const newIssues = [
    ...rejected.slice(0, 50).map((x) => ({ row: null, severity: "error", code: "SERVER_REJECTED", message: redactText(`Record ${x.index + 1}: ${x.message}`).slice(0, 300) })),
    ...notes.map((n) => ({ row: null, severity: "warning", code: "LINKING", message: n })),
  ];
  const issues = [...((imp.issues as unknown[]) ?? []), ...newIssues].slice(0, MAX_ISSUES_STORED);
  const affected = [...new Set([...((imp.affectedProductIds as string[]) ?? []), ...inserted.map((x) => x.productId).filter((x): x is string => Boolean(x))])];
  // products re-analysed here already recorded a fresh observation — remember them so finish skips them
  const meta = { ...((imp.meta as Record<string, unknown>) ?? {}) };
  const prevReanalysed = Array.isArray(meta.reanalysed) ? (meta.reanalysed as string[]) : [];
  const prevCreated = Array.isArray(meta.created) ? (meta.created as Array<{ id: string; title: string }>) : [];
  await d
    .update(schema.dataImports)
    .set({
      rowsImported: sql`${schema.dataImports.rowsImported} + ${inserted.length}`,
      duplicates: sql`${schema.dataImports.duplicates} + ${duplicates}`,
      rowsSkipped: sql`${schema.dataImports.rowsSkipped} + ${rejected.length}`,
      warnings: sql`${schema.dataImports.warnings} + ${notes.length}`,
      issues,
      affectedProductIds: affected,
      meta: { ...meta, reanalysed: [...new Set([...prevReanalysed, ...reanalysed])], created: [...prevCreated, ...createdProducts] },
    })
    .where(eq(schema.dataImports.id, importId));
  return { received: input.records.length, inserted: inserted.length, duplicates, rejected: rejected.length, createdProducts, linkedProductIds: [...new Set(inserted.map((x) => x.productId).filter((x): x is string => Boolean(x)))] };
}

function outcomeFrom(row: typeof schema.dataImports.$inferSelect, products: ProductRef[], refreshed: Set<string>): ImportOutcome {
  const meta = (row.meta as Record<string, unknown>) ?? {};
  const conf = (row.confidence as Record<string, unknown>) ?? {};
  const byId = new Map(products.map((p) => [p.id, p]));
  const affected = ((row.affectedProductIds as string[]) ?? []).filter((id) => byId.has(id));
  const reanalysed = new Set(Array.isArray(meta.reanalysed) ? (meta.reanalysed as string[]) : []);
  return {
    importId: row.id,
    kind: row.kind as ImportKind,
    kindLabel: IMPORT_KIND_LABELS[row.kind as ImportKind] ?? row.kind,
    sourceType: row.sourceType,
    fileName: row.fileName,
    status: row.status as "open" | "completed",
    rowsTotal: row.rowsTotal,
    rowsImported: row.rowsImported,
    rowsSkipped: row.rowsSkipped,
    duplicates: row.duplicates,
    warnings: row.warnings,
    issues: ((row.issues as ImportOutcome["issues"]) ?? []).slice(0, MAX_ISSUES_STORED),
    piiColumnsRemoved: (row.piiColumnsRemoved as string[]) ?? [],
    stale: row.stale,
    confidence: typeof conf.level === "string" ? { level: conf.level, score: Number(conf.score ?? 0), reasons: Array.isArray(conf.reasons) ? (conf.reasons as string[]) : [] } : null,
    affectedProducts: affected.map((id) => ({ id, title: byId.get(id)!.title, isDemo: byId.get(id)!.isDemo, refreshed: refreshed.has(id) || reanalysed.has(id) })),
    createdProducts: Array.isArray(meta.created) ? (meta.created as Array<{ id: string; title: string }>) : [],
    importedAt: row.importedAt.toISOString(),
  };
}

/** Close the import and refresh intelligence for every affected NON-demo product. */
export async function finishImport(userId: string, importId: string, db?: Db, opts: { refresh?: boolean } = {}): Promise<ImportOutcome> {
  const d = db ?? (await getDb());
  const imp = await loadImportRow(d, userId, importId);
  const products = await loadProductRefs(d, userId);
  if (imp.status === "completed") return outcomeFrom(imp, products, new Set());
  const meta = (imp.meta as Record<string, unknown>) ?? {};
  const reanalysed = new Set(Array.isArray(meta.reanalysed) ? (meta.reanalysed as string[]) : []);
  const byId = new Map(products.map((p) => [p.id, p]));
  const settings = await loadUserSettings(d, userId);
  const refreshed = new Set<string>();
  const targets = opts.refresh === false ? [] : ((imp.affectedProductIds as string[]) ?? []).filter((id) => byId.has(id) && !byId.get(id)!.isDemo && !reanalysed.has(id));
  const now = new Date();
  for (const id of targets.slice(0, MAX_REFRESH_PER_IMPORT)) {
    try {
      const rec = await recordImportObservation(d, { userId, productId: id, importId, settings, now });
      if (rec) refreshed.add(id);
    } catch (err) {
      console.warn(JSON.stringify({ event: "import-refresh-failed", productId: id, error: err instanceof Error ? err.message : String(err) }));
    }
  }
  const extraIssues: ImportOutcome["issues"] = [];
  if (targets.length > MAX_REFRESH_PER_IMPORT) extraIssues.push({ row: null, severity: "warning", code: "REFRESH_LIMIT", message: `${targets.length - MAX_REFRESH_PER_IMPORT} more products will use this data the next time they are analysed` });
  const demoLinked = ((imp.affectedProductIds as string[]) ?? []).filter((id) => byId.get(id)?.isDemo).length;
  if (demoLinked) extraIssues.push({ row: null, severity: "warning", code: "DEMO_PRODUCT", message: `${demoLinked} linked product(s) use demo data — your imported data is shown on them but never combined with demo values` });
  const [row] = await d
    .update(schema.dataImports)
    .set({ status: "completed", issues: [...((imp.issues as unknown[]) ?? []), ...extraIssues].slice(0, MAX_ISSUES_STORED), warnings: imp.warnings + extraIssues.length })
    .where(eq(schema.dataImports.id, importId))
    .returning();
  return outcomeFrom(row, products, refreshed);
}

export async function listImports(userId: string, limit = 50, db?: Db): Promise<ImportOutcome[]> {
  const d = db ?? (await getDb());
  const [rows, products] = await Promise.all([
    d.select().from(schema.dataImports).where(eq(schema.dataImports.userId, userId)).orderBy(desc(schema.dataImports.importedAt)).limit(Math.min(200, limit)),
    loadProductRefs(d, userId),
  ]);
  return rows.map((r) => outcomeFrom(r, products, new Set()));
}

/** Delete an import and every record it created. Observations already recorded keep their history. */
export async function deleteImport(userId: string, importId: string, db?: Db): Promise<{ deleted: true }> {
  const d = db ?? (await getDb());
  await loadImportRow(d, userId, importId);
  await d.delete(schema.dataImports).where(and(eq(schema.dataImports.id, importId), eq(schema.dataImports.userId, userId)));
  return { deleted: true };
}

// ---------------------------------------------------------------------------
// Single captures (manual forms today, a user-initiated browser companion later)
// ---------------------------------------------------------------------------

export async function captureRecord(userId: string, raw: unknown, db?: Db): Promise<ImportOutcome & { recordIssues: Array<{ code: string; message: string }> }> {
  const d = db ?? (await getDb());
  const req = captureRequestSchema.parse(raw);
  const settings = await loadUserSettings(d, userId);
  const processed = processFields(req.kind, req.fields, { fileName: null, sourceType: req.sourceType, now: new Date(), defaultCurrency: settings.currency, marketplace: settings.ebayMarketplace, productId: req.productId ?? null });
  if (!processed.ok) throw new AppError("VALIDATION", processed.error);
  const p = processed.result;
  if (!p.records.length) {
    const msg = p.summary.issues.find((i) => i.severity === "error")?.message ?? "Nothing to save — fill in at least one value.";
    throw new AppError("VALIDATION", msg);
  }
  const { importId } = await beginImport(userId, { kind: req.kind, sourceType: req.sourceType, fileName: null, fileHash: null, summary: { ...p.summary, warnings: p.summary.warnings, issues: p.summary.issues } }, d);
  await appendImportRecords(userId, importId, { records: JSON.parse(JSON.stringify(p.records)), productId: req.productId ?? null, createProducts: req.kind === "supplier_products" ? (req.createProduct ?? true) : false }, d);
  const outcome = await finishImport(userId, importId, d);
  return { ...outcome, recordIssues: p.summary.issues.map((i) => ({ code: i.code, message: i.message })) };
}

// ---------------------------------------------------------------------------
// Read models
// ---------------------------------------------------------------------------

export async function getOwnBusiness(userId: string, db?: Db, now = new Date()): Promise<OwnBusinessIntelligence> {
  const d = db ?? (await getDb());
  const [sales, listings, ads, suppliers] = await Promise.all([
    d.select().from(schema.ownSales).where(eq(schema.ownSales.userId, userId)).orderBy(desc(schema.ownSales.saleDate)).limit(50_000),
    d.select().from(schema.ownListingSnapshots).where(eq(schema.ownListingSnapshots.userId, userId)).orderBy(desc(schema.ownListingSnapshots.observedAt)).limit(20_000),
    d.select().from(schema.ownAdStats).where(eq(schema.ownAdStats.userId, userId)).limit(20_000),
    d.select({ productId: schema.supplierObservations.productId, supplierRef: schema.supplierObservations.supplierRef, price: schema.supplierObservations.price, postage: schema.supplierObservations.postage, observedAt: schema.supplierObservations.observedAt }).from(schema.supplierObservations).where(eq(schema.supplierObservations.userId, userId)).orderBy(desc(schema.supplierObservations.observedAt)).limit(5_000),
  ]);
  // Unit costs only from the user's own supplier captures (latest per product / reference).
  const costByProduct = new Map<string, number>();
  const costByRef = new Map<string, number>();
  for (const s of suppliers) {
    if (s.price === null) continue;
    const cost = Math.round((s.price + (s.postage ?? 0)) * 100) / 100;
    if (s.productId && !costByProduct.has(s.productId)) costByProduct.set(s.productId, cost);
    if (s.supplierRef && !costByRef.has(s.supplierRef.toLowerCase())) costByRef.set(s.supplierRef.toLowerCase(), cost);
  }
  const unitCosts = new Map<string, number>();
  for (const s of sales) {
    const cost = (s.productId ? costByProduct.get(s.productId) : undefined) ?? (s.sku ? costByRef.get(s.sku.toLowerCase()) : undefined);
    if (cost === undefined) continue;
    if (s.itemId && !unitCosts.has(s.itemId)) unitCosts.set(s.itemId, cost);
    if (s.sku && !unitCosts.has(s.sku)) unitCosts.set(s.sku, cost);
  }
  return computeOwnBusiness({
    sales: sales.map(ownSaleRowToSale),
    listings: listings.map((l) => ({ itemId: l.itemId, sku: l.sku, title: l.title, price: l.price, currency: l.currency, quantityAvailable: l.quantityAvailable, quantitySold: l.quantitySold, watchers: l.watchers, status: l.status as "active" | "ended" | "unsold" | null, categoryName: l.categoryName, impressions: l.impressions, pageViews: l.pageViews, clickThroughPct: l.clickThroughPct, salesConversionPct: l.salesConversionPct, periodStart: l.periodStart?.toISOString() ?? null, periodEnd: l.periodEnd?.toISOString() ?? null, observedAt: l.observedAt.toISOString() })),
    ads: ads.map((a) => ({ itemId: a.itemId, title: a.title, campaign: a.campaign, impressions: a.impressions, clicks: a.clicks, soldQuantity: a.soldQuantity, salesAmount: a.salesAmount, adFees: a.adFees, currency: a.currency })),
    unitCosts,
    now,
  });
}

/** Imported records linked to one product, newest first (for the product page's evidence card). */
export async function getProductImports(userId: string, productId: string, db?: Db) {
  const d = db ?? (await getDb());
  if (!isUuid(productId)) return { research: [], supplier: [], trends: [] };
  const [research, supplier, trends] = await Promise.all([
    d.select().from(schema.marketResearchObservations).where(and(eq(schema.marketResearchObservations.userId, userId), eq(schema.marketResearchObservations.productId, productId))).orderBy(desc(schema.marketResearchObservations.observedAt)).limit(20),
    d.select().from(schema.supplierObservations).where(and(eq(schema.supplierObservations.userId, userId), eq(schema.supplierObservations.productId, productId))).orderBy(desc(schema.supplierObservations.observedAt)).limit(20),
    d.select().from(schema.trendObservations).where(and(eq(schema.trendObservations.userId, userId), eq(schema.trendObservations.productId, productId))).orderBy(desc(schema.trendObservations.observedAt)).limit(10),
  ]);
  return { research, supplier, trends };
}

/** Recent imported records of one type for the Data Inbox tabs. */
export async function listImportedRecords(userId: string, type: "research" | "supplier" | "trends", limit = 100, db?: Db) {
  const d = db ?? (await getDb());
  const n = Math.min(500, limit);
  if (type === "research") return d.select().from(schema.marketResearchObservations).where(eq(schema.marketResearchObservations.userId, userId)).orderBy(desc(schema.marketResearchObservations.observedAt)).limit(n);
  if (type === "supplier") return d.select().from(schema.supplierObservations).where(eq(schema.supplierObservations.userId, userId)).orderBy(desc(schema.supplierObservations.observedAt)).limit(n);
  return d.select().from(schema.trendObservations).where(eq(schema.trendObservations.userId, userId)).orderBy(desc(schema.trendObservations.observedAt)).limit(n);
}


/** The user's products for the Data Inbox "link to product" pickers (demo products are labelled). */
export async function listProductOptions(userId: string, db?: Db): Promise<Array<{ id: string; title: string; isDemo: boolean }>> {
  const d = db ?? (await getDb());
  return d
    .select({ id: schema.products.id, title: schema.products.title, isDemo: schema.products.isDemo })
    .from(schema.products)
    .where(and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)))
    .orderBy(desc(schema.products.updatedAt))
    .limit(300);
}
