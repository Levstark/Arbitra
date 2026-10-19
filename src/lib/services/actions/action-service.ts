import "server-only";
import { and, desc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type Db } from "@/lib/db/client";
import { realEvidence } from "@/lib/data-policy";
import { AppError } from "@/lib/api/errors";
import { buildActionQueue, decide, queueCounts, type ActionDecision, type ActionProductInput, type OwnListingState, type QueueAction } from "@/lib/actions/queue";
import { assessDraft } from "@/lib/listings/drafts";
import { buildDossiers } from "../analyst/dossier-service";
import { monitoringFor } from "../monitoring/service";
import { listDrafts } from "../listings/draft-service";
import { loadUserSettings } from "../request-cache";
import { getWriteStatus } from "@/lib/marketplace/write-provider";

/** The newest products whose actions are computed per read (dossiers are built for at most 50). */
const PRODUCT_LIMIT = 50;

/** Latest own-listing report row per product (Seller Hub listings report, linked by item/SKU). */
async function latestOwnListings(db: Db, userId: string, productIds: string[]): Promise<Map<string, OwnListingState>> {
  const out = new Map<string, OwnListingState>();
  if (!productIds.length) return out;
  const o = schema.ownListingSnapshots;
  const rows = await db
    .selectDistinctOn([o.productId], { productId: o.productId, itemId: o.itemId, sku: o.sku, price: o.price, quantityAvailable: o.quantityAvailable, status: o.status, observedAt: o.observedAt, currency: o.currency })
    .from(o)
    .where(and(eq(o.userId, userId), isNotNull(o.productId), inArray(o.productId, productIds)))
    .orderBy(o.productId, desc(o.observedAt));
  for (const r of rows) {
    if (!r.productId) continue;
    out.set(r.productId, { itemId: r.itemId, sku: r.sku, price: r.price === null ? null : Number(r.price), quantityAvailable: r.quantityAvailable, status: r.status, observedAt: r.observedAt.toISOString(), currency: r.currency });
  }
  return out;
}

export interface ActionQueueView {
  actions: QueueAction[];
  counts: ReturnType<typeof queueCounts>;
  write: Awaited<ReturnType<typeof getWriteStatus>>;
  productsConsidered: number;
  generatedAt: string;
}

export async function getActionQueue(userId: string, opts: { db?: Db; now?: Date } = {}): Promise<ActionQueueView> {
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  const products = await db
    .select({ id: schema.products.id, title: schema.products.title })
    .from(schema.products)
    .where(and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)))
    .orderBy(desc(schema.products.updatedAt))
    .limit(PRODUCT_LIMIT);
  const ids = products.map((p) => p.id);
  const [bundle, monitoring, own, drafts, decisions, settings, write] = await Promise.all([
    ids.length ? buildDossiers(db, userId, { productIds: ids, limit: PRODUCT_LIMIT, now }) : Promise.resolve(null),
    monitoringFor(userId, ids, now, "30D", db),
    latestOwnListings(db, userId, ids),
    listDrafts(userId, db),
    db.select({ actionKey: schema.marketplaceActions.actionKey, state: schema.marketplaceActions.state, decidedAt: schema.marketplaceActions.decidedAt }).from(schema.marketplaceActions).where(eq(schema.marketplaceActions.userId, userId)).orderBy(desc(schema.marketplaceActions.decidedAt)).limit(2000),
    loadUserSettings(db, userId),
    getWriteStatus(userId),
  ]);
  // orders sold in the last 14 days with no fulfilment recorded (and not dispatched per the report), or marked as an issue
  const s = schema.ownSales;
  const f = schema.orderFulfilments;
  const orderRows = await db
    .select({ saleId: s.id, title: s.title, saleDate: s.saleDate, orderRef: s.orderRef, quantity: s.quantity, dispatchedAt: s.dispatchedAt, state: f.state })
    .from(s)
    .leftJoin(f, and(eq(f.saleId, s.id), eq(f.userId, userId)))
    .where(and(eq(s.userId, userId), gte(s.saleDate, new Date(now.getTime() - 14 * 86_400_000))))
    .orderBy(desc(s.saleDate))
    .limit(200);
  const issueRows = await db
    .select({ saleId: s.id, title: s.title, saleDate: s.saleDate, orderRef: s.orderRef, quantity: s.quantity })
    .from(f)
    .innerJoin(s, eq(f.saleId, s.id))
    .where(and(eq(f.userId, userId), eq(f.state, "issue")))
    .limit(100);
  const orders = [
    ...orderRows.filter((r) => r.state === null && r.dispatchedAt === null).map((r) => ({ saleId: r.saleId, title: r.title, saleDate: r.saleDate.toISOString(), orderRef: r.orderRef, quantity: r.quantity, state: "new" as const })),
    ...issueRows.map((r) => ({ saleId: r.saleId, title: r.title, saleDate: r.saleDate.toISOString(), orderRef: r.orderRef, quantity: r.quantity, state: "issue" as const })),
  ];
  const dossiers = new Map((bundle?.dossiers ?? []).map((d) => [d.productId, d]));
  const inputs: ActionProductInput[] = products.map((p) => {
    const d = dossiers.get(p.id);
    return {
      productId: p.id,
      title: p.title,
      currency: settings.currency,
      monitoring: monitoring.get(p.id) ?? null,
      minViable: d?.profit.minViable ?? null,
      breakEven: d?.profit.breakEven ?? null,
      netProfit: d?.profit.netProfit ?? null,
      marginPct: d?.profit.marginPct ?? null,
      missing: d?.profit.missing ?? [],
      ownListing: own.get(p.id) ?? null,
    };
  });
  const actions = buildActionQueue({
    products: inputs,
    drafts: drafts.map((r) => ({ id: r.id, title: r.edit.title, productId: r.source.productId, status: r.status, blocks: assessDraft(r.source, r.edit, settings.fees).blocks, updatedAt: r.updatedAt })),
    decisions: decisions.map((d) => ({ actionKey: d.actionKey, state: d.state as ActionDecision["state"], decidedAt: d.decidedAt.toISOString() })),
    now,
    orders,
  });
  return { actions, counts: queueCounts(actions), write, productsConsidered: products.length, generatedAt: now.toISOString() };
}

const decisionSchema = z.object({ key: z.string().min(3).max(200), to: z.enum(["approved", "dismissed", "done", "open"]), confirmDestructive: z.boolean().default(false) });

/**
 * Record the user's decision on one action from the CURRENT queue (an action that no longer
 * exists can't be decided). "open" reopens it. Approval never changes a marketplace.
 */
export async function decideAction(userId: string, raw: unknown, opts: { db?: Db; now?: Date } = {}) {
  const { key, to, confirmDestructive } = decisionSchema.parse(raw);
  const db = opts.db ?? (await getDb());
  const view = await getActionQueue(userId, { db, now: opts.now });
  const action = view.actions.find((a) => a.key === key);
  if (!action) throw new AppError("NOT_FOUND", "This action is no longer in your queue — the evidence changed. Reload to see the current proposal.");
  const check = decide(action, to, confirmDestructive);
  if (!check.ok) throw new AppError("VALIDATION", check.reason);
  const t = schema.marketplaceActions;
  if (to === "open") {
    await db.delete(t).where(and(eq(t.userId, userId), eq(t.actionKey, key)));
  } else {
    await db
      .insert(t)
      .values({ userId, actionKey: key, kind: action.kind, productId: action.productId, state: to, proposal: { headline: action.headline, change: action.change, instruction: action.instruction, destructive: action.destructive, confirmed: confirmDestructive } })
      .onConflictDoUpdate({ target: [t.userId, t.actionKey], set: { state: to, decidedAt: sql`now()` } });
  }
  return { key, state: to };
}

/** Compact counts for the Command Center (never throws — the dashboard must render). */
export async function actionQueueCounts(userId: string) {
  try {
    return (await getActionQueue(userId)).counts;
  } catch {
    return null;
  }
}
