import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { schema, type Db } from "@/lib/db/client";
import type { CaptureExtras } from "@/lib/ingestion/capture-product";

/**
 * Product facts from the user's latest browser captures (image, category, bullets, rating,
 * review count) — used when a capture-created product is re-analysed, so a later supplier
 * import doesn't drop what the companion observed.
 */
export async function captureExtrasFor(db: Db, userId: string, productId: string): Promise<CaptureExtras> {
  const [[review], [capture]] = await Promise.all([
    db
      .select({ averageRating: schema.reviewObservations.averageRating, reviewCount: schema.reviewObservations.reviewCount })
      .from(schema.reviewObservations)
      .where(and(eq(schema.reviewObservations.userId, userId), eq(schema.reviewObservations.productId, productId)))
      .orderBy(desc(schema.reviewObservations.observedAt))
      .limit(1),
    db
      .select({ payload: schema.companionCaptures.payload })
      .from(schema.companionCaptures)
      .where(and(eq(schema.companionCaptures.userId, userId), eq(schema.companionCaptures.productId, productId), eq(schema.companionCaptures.status, "saved")))
      .orderBy(desc(schema.companionCaptures.capturedAt))
      .limit(1),
  ]);
  const p = ((capture?.payload as { product?: Record<string, unknown> | null } | undefined)?.product ?? null) as Record<string, unknown> | null;
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  return {
    model: str(p?.model), mpn: str(p?.mpn), colour: str(p?.colour), size: str(p?.size), material: str(p?.material),
    imageUrl: str(p?.imageUrl),
    category: str(p?.category),
    gtin: str(p?.gtin),
    features: Array.isArray(p?.features) ? (p.features as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 12) : [],
    starRating: review?.averageRating ?? null,
    reviewCount: review?.reviewCount ?? null,
  };
}
