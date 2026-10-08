import "server-only";
import { realEvidence } from "@/lib/data-policy";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db/client";
import { dedupeKeyFor, externalFreshness } from "@/lib/external/contract";
import type { ExternalBrief, ExternalEvidenceItem } from "@/lib/external/evidence";
import { EXTERNAL_PROVIDERS, type ExternalObservation, type ExternalProviderId, type StoredExternalObservation } from "@/lib/external/types";

/**
 * Stored external observations — per user, history kept, deduplicated on (user, dedupe key).
 * Every read is scoped to the signed-in user; products are checked for ownership before linking.
 */

type Row = typeof schema.externalObservations.$inferSelect;

export function toStored(r: Row): StoredExternalObservation {
  return {
    id: r.id,
    productId: r.productId,
    provider: r.provider as ExternalProviderId,
    sourceType: r.sourceType as StoredExternalObservation["sourceType"],
    signalClass: r.signalClass as StoredExternalObservation["signalClass"],
    sourceUrl: r.sourceUrl,
    sourceId: r.sourceId,
    capturedAt: r.capturedAt.toISOString(),
    observedAt: r.observedAt ? r.observedAt.toISOString() : null,
    query: r.query,
    region: r.region,
    metric: r.metric,
    metricLabel: r.metricLabel,
    rawValue: r.rawNumber ?? r.rawText ?? null,
    unit: r.unit,
    interpretation: r.interpretation,
    provenance: r.provenance as StoredExternalObservation["provenance"],
    provenanceLabel: r.provenanceLabel,
    confidence: r.confidence,
    missingFields: Array.isArray(r.missingFields) ? (r.missingFields as string[]) : [],
    origin: r.origin as StoredExternalObservation["origin"],
    details: (r.details ?? {}) as Record<string, unknown>,
    dedupeKey: r.dedupeKey,
    createdAt: r.createdAt.toISOString(),
  };
}

export async function ownsProduct(db: Db, userId: string, productId: string): Promise<boolean> {
  const [p] = await db.select({ id: schema.products.id }).from(schema.products).where(and(eq(schema.products.id, productId), and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)))).limit(1);
  return Boolean(p);
}

export interface SaveOutcome {
  saved: number;
  duplicates: number;
  ids: string[];
}

/** Stores validated observations for one user (optionally linked to one of their products). */
export async function saveObservations(db: Db, userId: string, productId: string | null, observations: ExternalObservation[]): Promise<SaveOutcome> {
  if (!observations.length) return { saved: 0, duplicates: 0, ids: [] };
  const rows = observations.map((o) => ({
    userId,
    productId,
    provider: o.provider,
    sourceType: o.sourceType,
    signalClass: o.signalClass,
    metric: o.metric,
    metricLabel: o.metricLabel,
    query: o.query,
    region: o.region,
    sourceUrl: o.sourceUrl,
    sourceId: o.sourceId,
    rawNumber: typeof o.rawValue === "number" ? o.rawValue : null,
    rawText: typeof o.rawValue === "string" ? o.rawValue : null,
    unit: o.unit,
    interpretation: o.interpretation,
    provenance: o.provenance,
    provenanceLabel: o.provenanceLabel,
    confidence: o.confidence,
    missingFields: o.missingFields,
    origin: o.origin,
    details: o.details,
    capturedAt: new Date(o.capturedAt),
    observedAt: o.observedAt ? new Date(o.observedAt) : null,
    dedupeKey: dedupeKeyFor(o, { productId }),
  }));
  const inserted = await db.insert(schema.externalObservations).values(rows).onConflictDoNothing({ target: [schema.externalObservations.userId, schema.externalObservations.dedupeKey] }).returning({ id: schema.externalObservations.id });
  return { saved: inserted.length, duplicates: rows.length - inserted.length, ids: inserted.map((r) => r.id) };
}

export async function listObservations(db: Db, userId: string, opts: { productId?: string | null; provider?: ExternalProviderId; limit?: number } = {}): Promise<StoredExternalObservation[]> {
  const conds = [eq(schema.externalObservations.userId, userId)];
  if (opts.productId !== undefined) conds.push(opts.productId === null ? isNull(schema.externalObservations.productId) : eq(schema.externalObservations.productId, opts.productId));
  if (opts.provider) conds.push(eq(schema.externalObservations.provider, opts.provider));
  const rows = await db
    .select()
    .from(schema.externalObservations)
    .where(and(...conds))
    .orderBy(desc(schema.externalObservations.capturedAt), desc(schema.externalObservations.createdAt))
    .limit(Math.min(500, opts.limit ?? 200));
  return rows.map(toStored);
}

/** A stored observation set for the same request that's still within the provider's cache window (avoids re-spending quota). */
export async function freshStored(db: Db, userId: string, productId: string | null, provider: ExternalProviderId, query: string, now: Date): Promise<StoredExternalObservation[] | null> {
  const since = new Date(now.getTime() - EXTERNAL_PROVIDERS[provider].cacheTtlMs);
  const rows = await db
    .select()
    .from(schema.externalObservations)
    .where(
      and(
        eq(schema.externalObservations.userId, userId),
        productId ? eq(schema.externalObservations.productId, productId) : isNull(schema.externalObservations.productId),
        eq(schema.externalObservations.provider, provider),
        sql`lower(${schema.externalObservations.query}) = ${query.trim().toLowerCase()}`,
        sql`${schema.externalObservations.capturedAt} >= ${since.toISOString()}`,
      ),
    )
    .orderBy(desc(schema.externalObservations.capturedAt));
  if (!rows.length) return null;
  const latest = rows[0].capturedAt.getTime();
  return rows.filter((r) => r.capturedAt.getTime() === latest).map(toStored);
}

/** Your own last successful request per provider (from your stored observations). */
export async function lastSuccessByProvider(db: Db, userId: string): Promise<Partial<Record<ExternalProviderId, string>>> {
  const rows = await db
    .select({ provider: schema.externalObservations.provider, at: sql<string>`max(${schema.externalObservations.capturedAt})` })
    .from(schema.externalObservations)
    .where(eq(schema.externalObservations.userId, userId))
    .groupBy(schema.externalObservations.provider);
  const out: Partial<Record<ExternalProviderId, string>> = {};
  for (const r of rows) if (r.at) out[r.provider as ExternalProviderId] = new Date(r.at).toISOString();
  return out;
}

/**
 * The analyst / agents view: for each product (plus your global FX rates), the LATEST observation
 * per provider + metric, with the previous value for history and freshness against the
 * provider's own stale window.
 */
export async function loadExternalBrief(db: Db, userId: string, productIds: string[], now: Date, opts: { includeGlobal?: boolean } = {}): Promise<ExternalBrief> {
  const scope = productIds.length ? inArray(schema.externalObservations.productId, productIds) : undefined;
  const where = and(eq(schema.externalObservations.userId, userId), opts.includeGlobal ? (scope ? or(scope, isNull(schema.externalObservations.productId)) : isNull(schema.externalObservations.productId)) : (scope ?? sql`false`));
  const rows = await db.select().from(schema.externalObservations).where(where).orderBy(desc(schema.externalObservations.capturedAt), desc(schema.externalObservations.createdAt)).limit(1000);
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const k = `${r.productId ?? "-"}|${r.provider}|${r.metric}|${r.provider === "fx" ? r.query : r.provider === "companies_house" ? r.sourceId : ""}`;
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  const items: ExternalEvidenceItem[] = [];
  for (const g of groups.values()) {
    const [latest, previous] = g;
    const s = toStored(latest);
    const prev = previous ? toStored(previous) : null;
    items.push({ ...s, previousValue: prev?.rawValue ?? null, previousCapturedAt: prev?.capturedAt ?? null, freshness: externalFreshness(s.provider, s.signalClass === "fx_reference" && s.observedAt ? s.observedAt : s.capturedAt, now) });
  }
  const collected = new Set(items.map((i) => i.provider));
  const notCollected = (["youtube", "gdelt"] as const).filter((p) => !collected.has(p)).map((p) => EXTERNAL_PROVIDERS[p].label);
  return { items: items.slice(0, 120), notCollected };
}

export async function deleteObservation(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db.delete(schema.externalObservations).where(and(eq(schema.externalObservations.id, id), eq(schema.externalObservations.userId, userId))).returning({ id: schema.externalObservations.id });
  return rows.length > 0;
}
