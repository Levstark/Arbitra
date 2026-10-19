import "server-only";
import { realEvidence } from "@/lib/data-policy";
import { and, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db/client";
import type { AnalysisResult } from "@/lib/domain/analysis";
import type { ResearchSettings } from "@/lib/domain/settings";
import { isUuid } from "@/lib/validation/ids";
import type { MarketContext, ProductFacts } from "@/lib/intelligence/core";
import { factsFromAnalysis, marketContextFromAnalysis, withCapturedCompetitors } from "@/lib/intelligence/context";
import { loadMarketHistory } from "../market/market-intelligence-service";
import { getUserContext } from "../settings-service";

/**
 * Read models shared by the intelligence pages (Listing Studio, Creative Studio,
 * Product Autopsy, Profit Intelligence…). Always scoped to the signed-in user.
 */

export interface ResearchedProduct {
  productId: string;
  title: string;
  imageUrl: string | null;
  category: string | null;
  isDemo: boolean;
  opportunityScore: number | null;
  verdict: string;
  calculatedAt: string;
}

/** The user's analysed products, newest analysis first (one row per product). */
export async function listResearchedProducts(userId: string, limit = 200): Promise<ResearchedProduct[]> {
  const db = await getDb();
  const rows = await db
    .select({
      productId: schema.productAnalysis.productId,
      title: schema.products.title,
      imageUrl: schema.products.imageUrl,
      category: schema.products.category,
      isDemo: schema.productAnalysis.isDemo,
      opportunityScore: schema.productAnalysis.opportunityScore,
      verdict: schema.productAnalysis.verdict,
      calculatedAt: schema.productAnalysis.calculatedAt,
    })
    .from(schema.productAnalysis)
    .innerJoin(schema.products, eq(schema.productAnalysis.productId, schema.products.id))
    .where(and(eq(schema.productAnalysis.userId, userId), realEvidence(schema.productAnalysis.isDemo)))
    .orderBy(desc(schema.productAnalysis.calculatedAt))
    .limit(limit * 5);
  const seen = new Map<string, ResearchedProduct>();
  for (const r of rows) {
    if (seen.has(r.productId)) continue;
    seen.set(r.productId, { ...r, calculatedAt: r.calculatedAt.toISOString() });
    if (seen.size >= limit) break;
  }
  return [...seen.values()];
}

export interface ProductContext {
  productId: string;
  analysisId: string;
  title: string;
  imageUrl: string | null;
  result: AnalysisResult;
  facts: ProductFacts;
  market: MarketContext;
  settings: ResearchSettings;
  overrides: { supplierPrice?: number; targetSalePrice?: number; shippingCost?: number; otherCosts?: number };
  isDemo: boolean;
}

/** Latest analysis of one of the user's products, adapted for the intelligence modules. */
export async function getProductContext(userId: string, productId: string | null | undefined): Promise<ProductContext | null> {
  if (!productId || !isUuid(productId)) return null;
  const db = await getDb();
  const [product] = await db
    .select()
    .from(schema.products)
    .where(and(eq(schema.products.id, productId), and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo))))
    .limit(1);
  if (!product) return null;
  const [analysis] = await db
    .select({ id: schema.productAnalysis.id, result: schema.productAnalysis.result })
    .from(schema.productAnalysis)
    .where(and(eq(schema.productAnalysis.productId, productId), and(eq(schema.productAnalysis.userId, userId), realEvidence(schema.productAnalysis.isDemo))))
    .orderBy(desc(schema.productAnalysis.calculatedAt))
    .limit(1);
  if (!analysis) return null;
  const now = new Date();
  const [ctx, history] = await Promise.all([getUserContext(userId), loadMarketHistory(db, userId, [productId], now).catch(() => null)]);
  const result = analysis.result as AnalysisResult;
  const baseMarket = marketContextFromAnalysis(result, ctx.settings);
  return {
    productId,
    analysisId: analysis.id,
    title: product.title,
    imageUrl: product.imageUrl,
    result,
    facts: factsFromAnalysis(result),
    // the user's captured eBay results for this product add competitor vocabulary
    market: result.isDemo ? baseMarket : withCapturedCompetitors(baseMarket, history?.get(productId)?.rows ?? [], now),
    settings: ctx.settings,
    overrides: (product.overrides ?? {}) as ProductContext["overrides"],
    isDemo: result.isDemo,
  };
}
