import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type Db } from "@/lib/db/client";
import { AppError } from "@/lib/api/errors";
import { buildDossiers } from "@/lib/services/analyst/dossier-service";
import { loadUserSettings } from "@/lib/services/intelligence/observation-service";
import { factsFromAnalysis, marketContextFromAnalysis, withCapturedCompetitors } from "@/lib/intelligence/context";
import { loadMarketHistory } from "@/lib/services/market/market-intelligence-service";
import { researchReference } from "@/lib/domain/research-reference";
import { realEvidence, demoEnvironment } from "@/lib/data-policy";
import { assessDraft, createDraft, draftEditSchema, draftCsv, type DraftSource, type ListingDraftRecord } from "@/lib/listings/drafts";

const view = (r: typeof schema.listingDrafts.$inferSelect): ListingDraftRecord => ({ id: r.id, source: r.source as DraftSource, edit: draftEditSchema.parse(r.edit), status: r.status as ListingDraftRecord["status"], revision: r.revision, updatedAt: r.updatedAt.toISOString() });

export async function listDrafts(userId: string, dbIn?: Db) {
  const db = dbIn ?? await getDb();
  const rows = await db.select().from(schema.listingDrafts).where(eq(schema.listingDrafts.userId, userId)).orderBy(desc(schema.listingDrafts.updatedAt)).limit(500);
  return rows.map(view).filter((r) => demoEnvironment() || !r.source.isDemo);
}

export async function addDrafts(userId: string, input: unknown, dbIn?: Db) {
  const request = z.object({ references: z.array(z.string().trim().min(1).max(2048)).min(1).max(50) }).parse(input);
  const db = dbIn ?? await getDb();
  const settings = await loadUserSettings(db, userId);
  const products = await db.select().from(schema.products).where(and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo))).limit(2000);
  const resolved = request.references.map((ref) => {
    let parsed: ReturnType<typeof researchReference> | null = null;
    try { parsed = researchReference(ref, settings.ebayMarketplace); } catch { /* A stored SKU or product id can still resolve. */ }
    const p = products.find((p) => p.id === ref || p.sourceProductId.toLowerCase() === ref.toLowerCase() || p.asin?.toLowerCase() === ref.toLowerCase() || (parsed && (p.sourceUrl === parsed.canonicalUrl || p.asin === parsed.asin)));
    if (!p && !parsed) throw new AppError("VALIDATION", "Use a valid public product URL, ASIN, or an existing product's SKU.");
    return { ref, parsed, p };
  });
  const ids = resolved.flatMap((r) => r.p ? [r.p.id] : []);
  const now = new Date();
  const [bundle, history] = ids.length ? await Promise.all([buildDossiers(db, userId, { productIds: ids, limit: 50, now }), loadMarketHistory(db, userId, ids, now).catch(() => null)]) : [null, null];
  const sources: DraftSource[] = resolved.map(({ ref, parsed, p }) => {
    const result = p && bundle?.results.get(p.id);
    const dossier = bundle?.dossiers.find((d) => d.productId === p?.id);
    if (result) return {
      productId: p!.id, url: result.product.url, reference: result.product.asin ?? result.product.sourceProductId,
      supplier: dossier?.evidence?.supplier?.supplier ?? new URL(result.product.url || "https://unknown.invalid").hostname,
      provenance: result.product.source, observedAt: result.product.source === "unavailable" ? null : result.product.checkedAt,
      suggestedPrice: dossier?.profit.salePrice ?? null, priceBasis: dossier?.profit.salePriceBasis ?? "none",
      facts: factsFromAnalysis(result), supplierPrice: dossier?.profit.supplierPrice ?? result.product.price.value,
      supplierShipping: dossier?.evidence?.supplier?.postage ?? result.product.shipping.value,
      stock: dossier?.evidence?.supplier?.stockStatus ?? result.product.availability.value,
      currency: result.product.currency, market: result.isDemo ? marketContextFromAnalysis(result, settings) : withCapturedCompetitors(marketContextFromAnalysis(result, settings), history?.get(p!.id)?.rows ?? [], now), imageUrl: result.product.imageUrl, isDemo: result.isDemo,
    };
    return { productId: null, url: parsed!.canonicalUrl, reference: ref, supplier: new URL(parsed!.canonicalUrl).hostname,
      provenance: "unavailable", observedAt: null, facts: { title: "", brand: null, model: null, mpn: null, gtin: null, category: null, colour: null, size: null, material: null, specs: {}, features: [], source: "unavailable" },
      supplierPrice: null, supplierShipping: null, stock: null, currency: settings.currency, market: null, imageUrl: null, isDemo: false };
  });
  return db.transaction(async (tx) => {
    const rows = await tx.insert(schema.listingDrafts).values(sources.map((source) => ({ userId, source, edit: createDraft(source, { postageCostPerOrder: settings.fees.postageCostPerOrder, otherCostsPerOrder: settings.fees.otherCostsPerOrder }) }))).returning();
    await tx.insert(schema.listingDraftRevisions).values(rows.map((r) => ({ draftId: r.id, userId, revision: r.revision, edit: r.edit, status: r.status })));
    return rows.map(view);
  });
}

export async function updateDraft(userId: string, input: unknown, dbIn?: Db) {
  const { id, revision, edit, approve } = z.object({ id: z.uuid(), revision: z.number().int().positive(), edit: draftEditSchema, approve: z.boolean().default(false) }).parse(input);
  const db = dbIn ?? await getDb();
  const [row] = await db.select().from(schema.listingDrafts).where(and(eq(schema.listingDrafts.id, id), eq(schema.listingDrafts.userId, userId))).limit(1);
  if (!row || (!demoEnvironment() && (row.source as DraftSource).isDemo)) throw new AppError("NOT_FOUND", "Draft not found.");
  const source = row.source as DraftSource;
  const settings = await loadUserSettings(db, userId);
  const assessment = assessDraft(source, edit, settings.fees);
  if (approve && assessment.blocks.length) throw new AppError("VALIDATION", assessment.blocks.join(" "));
  return db.transaction(async (tx) => {
    const [saved] = await tx.update(schema.listingDrafts).set({ edit, status: approve ? "approved" : "draft", revision: revision + 1, updatedAt: new Date() }).where(and(eq(schema.listingDrafts.id, id), eq(schema.listingDrafts.userId, userId), eq(schema.listingDrafts.revision, revision))).returning();
    if (!saved) throw new AppError("CONFLICT", "This draft changed in another tab. Reload before saving.");
    // Preserve an older draft's initial snapshot as well as every new revision.
    await tx.insert(schema.listingDraftRevisions).values([{ draftId: id, userId, revision: row.revision, edit: row.edit, status: row.status, createdAt: row.updatedAt }, { draftId: id, userId, revision: saved.revision, edit, status: saved.status }]).onConflictDoNothing();
    return view(saved);
  });
}

export async function removeDrafts(userId: string, raw: unknown, dbIn?: Db) {
  const { ids } = z.object({ ids: z.array(z.uuid()).min(1).max(100) }).parse(raw);
  const db = dbIn ?? await getDb();
  const { inArray } = await import("drizzle-orm");
  const removed = await db.delete(schema.listingDrafts).where(and(eq(schema.listingDrafts.userId, userId), inArray(schema.listingDrafts.id, ids))).returning({ id: schema.listingDrafts.id });
  return { removed: removed.length };
}

export async function exportDrafts(userId: string, raw: unknown, dbIn?: Db) {
  const { ids } = z.object({ ids: z.array(z.uuid()).min(1).max(100) }).parse(raw);
  const db = dbIn ?? await getDb();
  const rows = (await listDrafts(userId, db)).filter((r) => ids.includes(r.id));
  if (rows.length !== new Set(ids).size) throw new AppError("NOT_FOUND", "One or more drafts were not found.");
  const settings = await loadUserSettings(db, userId);
  if (rows.some((r) => r.status !== "approved" || assessDraft(r.source, r.edit, settings.fees).blocks.length)) throw new AppError("VALIDATION", "Review and approve every selected draft before export.");
  return { csv: draftCsv(rows, settings.fees), count: rows.length };
}

export async function draftHistory(userId: string, id: string, dbIn?: Db) {
  z.uuid().parse(id);
  const db = dbIn ?? await getDb();
  const [draft] = await db.select().from(schema.listingDrafts).where(and(eq(schema.listingDrafts.id, id), eq(schema.listingDrafts.userId, userId))).limit(1);
  if (!draft || (!demoEnvironment() && (draft.source as DraftSource).isDemo)) throw new AppError("NOT_FOUND", "Draft not found.");
  const history = await db.select().from(schema.listingDraftRevisions).where(and(eq(schema.listingDraftRevisions.draftId, id), eq(schema.listingDraftRevisions.userId, userId))).orderBy(desc(schema.listingDraftRevisions.revision));
  return history.map((r) => ({ revision: r.revision, edit: draftEditSchema.parse(r.edit), status: r.status, savedAt: r.createdAt.toISOString() }));
}
