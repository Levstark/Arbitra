import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db/client";
import { isUuid } from "@/lib/validation/ids";
import { AppError } from "@/lib/api/errors";
import {
  compareProducts,
  explainScoreChange,
  findProducts,
  productsNeedingAttention,
  researchThisMonth,
  sellersBecomingStronger,
  type AnalystResult,
  type SellerSeries,
} from "@/lib/intelligence/analyst";
import { getPulseItems } from "./intelligence-service";
import { loadProductObservations, loadSignals } from "./observation-service";

/**
 * Tool registry for the future Arbitra AI Analyst. Each tool has a name, a description a model
 * can read, a Zod input schema and a handler that returns STRUCTURED data with evidence —
 * never a generated answer. A future LLM integration calls these and explains the results.
 */

const uuid = z.string().refine(isUuid, "Expected a product id");
const confidenceLevel = z.enum(["VERY_HIGH", "HIGH", "MEDIUM", "LOW", "INSUFFICIENT_DATA"]);

export const ANALYST_TOOLS = {
  explainScoreChange: {
    description: "Why did this product's score change? Compares the two latest stored observations and the signals detected between them.",
    input: z.object({ productId: uuid }),
  },
  researchThisMonth: {
    description: "What should I research this month? Seasonal windows open now or within 30 days, your products relevant to them, and your strongest opportunities.",
    input: z.object({}).default({}),
  },
  compareProducts: {
    description: "Compare several of the user's analysed products on opportunity, classification, margin, competition, momentum and confidence.",
    input: z.object({ productIds: z.array(uuid).min(2).max(10) }),
  },
  sellersBecomingStronger: {
    description: "Which sellers are becoming stronger? Feedback and listing growth from the user's seller research, and growing overlap with their products.",
    input: z.object({}).default({}),
  },
  productsNeedingAttention: {
    description: "Which products need attention? Recent warning/critical signals, watched products now classified AVOID/HIGH RISK, and stale data.",
    input: z.object({ staleDays: z.number().int().min(1).max(365).optional() }).default({}),
  },
  findProducts: {
    description: "Find products matching numeric criteria, e.g. supplier cost under £15 with margin above 25%. Missing data never counts as a match.",
    input: z.object({
      maxSupplierCost: z.number().nonnegative().optional(),
      minSupplierCost: z.number().nonnegative().optional(),
      minMarginPct: z.number().optional(),
      minOpportunity: z.number().min(0).max(100).optional(),
      maxCompetitors: z.number().int().nonnegative().optional(),
      classification: z.enum(["SELL", "INVESTIGATE", "AVOID", "HIGH_RISK", "INSUFFICIENT_DATA"]).optional(),
      category: z.string().max(200).optional(),
      minConfidence: confidenceLevel.optional(),
    }),
  },
} as const;

export type AnalystToolName = keyof typeof ANALYST_TOOLS;
export const ANALYST_TOOL_NAMES = Object.keys(ANALYST_TOOLS) as AnalystToolName[];

export function describeAnalystTools() {
  return ANALYST_TOOL_NAMES.map((name) => ({ name, description: ANALYST_TOOLS[name].description, inputSchema: z.toJSONSchema(ANALYST_TOOLS[name].input) }));
}

async function sellerSeries(userId: string): Promise<SellerSeries[]> {
  const db = await getDb();
  const obs = await db
    .select({ sellerUuid: schema.sellerObservations.sellerUuid, observedAt: schema.sellerObservations.observedAt, feedbackScore: schema.sellerObservations.feedbackScore, activeListingsSeen: schema.sellerObservations.activeListingsSeen, isDemo: schema.sellerObservations.isDemo })
    .from(schema.sellerObservations)
    .where(eq(schema.sellerObservations.userId, userId))
    .orderBy(asc(schema.sellerObservations.observedAt));
  const productObs = await db
    .select({ productId: schema.productObservations.productId, observedAt: schema.productObservations.observedAt, keys: schema.productObservations.competitorSellerKeys })
    .from(schema.productObservations)
    .where(eq(schema.productObservations.userId, userId))
    .orderBy(asc(schema.productObservations.observedAt));
  // per seller: running count of the user's products they competed on, at each observation time
  const appearances = new Map<string, Array<{ observedAt: string; products: number }>>();
  const latestByProduct = new Map<string, Set<string>>();
  for (const o of productObs) {
    latestByProduct.set(o.productId, new Set(Array.isArray(o.keys) ? (o.keys as unknown[]).filter((k): k is string => typeof k === "string") : []));
    const counts = new Map<string, number>();
    for (const keys of latestByProduct.values()) for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
    for (const [k, n] of counts) {
      const arr = appearances.get(k) ?? [];
      if (arr.at(-1)?.products !== n) arr.push({ observedAt: o.observedAt.toISOString(), products: n });
      appearances.set(k, arr);
    }
  }
  const keys = [...new Set([...obs.map((o) => o.sellerUuid), ...appearances.keys()])];
  if (!keys.length) return [];
  const sellers = await db.select({ id: schema.sellers.id, username: schema.sellers.username, isDemo: schema.sellers.isDemo }).from(schema.sellers).where(inArray(schema.sellers.id, keys.slice(0, 500)));
  return sellers.map((s) => ({
    sellerKey: s.id,
    username: s.username,
    isDemo: s.isDemo,
    observations: obs.filter((o) => o.sellerUuid === s.id).map((o) => ({ observedAt: o.observedAt.toISOString(), feedbackScore: o.feedbackScore, activeListingsSeen: o.activeListingsSeen })),
    competitorAppearances: appearances.get(s.id) ?? [],
  }));
}

/** Run one analyst tool for the signed-in user. */
export async function runAnalystTool(userId: string, tool: string, rawInput: unknown): Promise<AnalystResult<unknown>> {
  if (!(ANALYST_TOOL_NAMES as string[]).includes(tool)) throw new AppError("VALIDATION", `Unknown analyst tool "${tool}". Available: ${ANALYST_TOOL_NAMES.join(", ")}.`);
  const name = tool as AnalystToolName;
  const now = new Date();
  switch (name) {
    case "explainScoreChange": {
      const input = ANALYST_TOOLS.explainScoreChange.input.parse(rawInput);
      const db = await getDb();
      const [owned] = await db.select({ id: schema.products.id }).from(schema.products).where(and(eq(schema.products.id, input.productId), eq(schema.products.userId, userId))).limit(1);
      if (!owned) throw new AppError("NOT_FOUND", "Product not found.");
      const [obs, signals] = await Promise.all([loadProductObservations(db, userId, input.productId), loadSignals(db, userId, { productId: input.productId })]);
      return explainScoreChange(obs, signals, now);
    }
    case "researchThisMonth":
      ANALYST_TOOLS.researchThisMonth.input.parse(rawInput ?? {});
      return researchThisMonth(await getPulseItems(userId, undefined, now), now);
    case "compareProducts": {
      const input = ANALYST_TOOLS.compareProducts.input.parse(rawInput);
      return compareProducts(await getPulseItems(userId, undefined, now), input.productIds, now);
    }
    case "sellersBecomingStronger":
      ANALYST_TOOLS.sellersBecomingStronger.input.parse(rawInput ?? {});
      return sellersBecomingStronger(await sellerSeries(userId), now);
    case "productsNeedingAttention": {
      const input = ANALYST_TOOLS.productsNeedingAttention.input.parse(rawInput ?? {});
      return productsNeedingAttention(await getPulseItems(userId, undefined, now), now, input.staleDays);
    }
    case "findProducts": {
      const input = ANALYST_TOOLS.findProducts.input.parse(rawInput ?? {});
      return findProducts(await getPulseItems(userId, undefined, now), input, now);
    }
  }
}
