import "server-only";
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type Db } from "@/lib/db/client";
import { realEvidence } from "@/lib/data-policy";
import { AppError } from "@/lib/api/errors";
import { checkUpdate, planFulfilment, type FulfilmentMethod, type FulfilmentPlan, type FulfilmentRecord, type FulfilmentState, type OrderLine, type SourceOption } from "@/lib/orders/fulfilment";
import { getSniperView } from "../supplier/sniper-service";
import { loadUserSettings } from "../request-cache";

const WINDOW_DAYS = 120;
const MAX_ORDERS = 200;
const MAX_PRODUCTS = 20;

export interface OrderView {
  order: OrderLine;
  productTitle: string | null;
  record: FulfilmentRecord | null;
  plan: FulfilmentPlan;
}

/** Sources Arbitra holds for each product: Product Sniper's same-product offers plus the product's own source page. */
async function sourcesFor(db: Db, userId: string, productIds: string[], now: Date): Promise<Map<string, SourceOption[]>> {
  const out = new Map<string, SourceOption[]>();
  const ids = [...new Set(productIds)].slice(0, MAX_PRODUCTS);
  if (!ids.length) return out;
  const products = await db.select({ id: schema.products.id, sourceUrl: schema.products.sourceUrl, sourceMarketplace: schema.products.sourceMarketplace, title: schema.products.title, updatedAt: schema.products.updatedAt }).from(schema.products).where(and(eq(schema.products.userId, userId), inArray(schema.products.id, ids), realEvidence(schema.products.isDemo)));
  let next = 0;
  const worker = async () => {
    while (next < products.length) {
      const p = products[next++];
      const list: SourceOption[] = [];
      try {
        const v = await getSniperView(userId, p.id, { db, now });
        for (const r of v?.result.sources ?? []) {
          list.push({ supplier: r.offer.supplier, title: r.offer.title, url: r.offer.url, supplierType: r.offer.supplierType, dropship: r.offer.dropship, stock: r.offer.stock, observedAt: r.offer.observedAt, unitPrice: r.offer.price, delivery: r.offer.postage, deliveryDaysMax: r.offer.deliveryDaysMax, match: r.cls === "IDENTICAL" ? "IDENTICAL" : "LIKELY_SAME" });
        }
        // the product's own source page (e.g. the Amazon page it was researched from)
        if (v && p.sourceUrl && !list.some((s) => s.url === p.sourceUrl)) {
          let host = "";
          try { host = new URL(p.sourceUrl).hostname.replace(/^www\./, ""); } catch { host = p.sourceMarketplace; }
          list.push({ supplier: host || p.sourceMarketplace, title: p.title, url: p.sourceUrl, supplierType: null, dropship: null, stock: "unknown", observedAt: p.updatedAt.toISOString(), unitPrice: v.target.currentSupplierCost, delivery: null, deliveryDaysMax: null, match: "PRODUCT SOURCE PAGE" });
        }
      } catch {
        /* a product whose case can't be built just has no sources listed */
      }
      out.set(p.id, list);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return out;
}

export async function listOrders(userId: string, opts: { db?: Db; now?: Date } = {}): Promise<{ orders: OrderView[]; windowDays: number; postageSet: boolean }> {
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000);
  const s = schema.ownSales;
  const [rows, settings] = await Promise.all([
    db.select().from(s).where(and(eq(s.userId, userId), gte(s.saleDate, since))).orderBy(desc(s.saleDate)).limit(MAX_ORDERS),
    loadUserSettings(db, userId),
  ]);
  const saleIds = rows.map((r) => r.id);
  const productIds = rows.map((r) => r.productId).filter((x): x is string => Boolean(x));
  const [records, titles, sources] = await Promise.all([
    saleIds.length ? db.select().from(schema.orderFulfilments).where(and(eq(schema.orderFulfilments.userId, userId), inArray(schema.orderFulfilments.saleId, saleIds))) : Promise.resolve([]),
    productIds.length ? db.select({ id: schema.products.id, title: schema.products.title }).from(schema.products).where(and(eq(schema.products.userId, userId), inArray(schema.products.id, [...new Set(productIds)]))) : Promise.resolve([]),
    sourcesFor(db, userId, productIds, now),
  ]);
  const bySale = new Map(records.map((r) => [r.saleId, r]));
  const titleOf = new Map(titles.map((t) => [t.id, t.title]));
  const orders = rows.map((r): OrderView => {
    const f = bySale.get(r.id);
    const record: FulfilmentRecord | null = f ? { state: f.state as FulfilmentState, method: (f.method as FulfilmentMethod | null) ?? null, supplier: f.supplier, supplierRef: f.supplierRef, supplierCost: f.supplierCost === null ? null : Number(f.supplierCost), updatedAt: f.updatedAt.toISOString() } : null;
    const order: OrderLine = {
      id: r.id, saleDate: r.saleDate.toISOString(), orderRef: r.orderRef, itemId: r.itemId, sku: r.sku, title: r.title, quantity: r.quantity,
      unitPrice: r.unitPrice === null ? null : Number(r.unitPrice), postageCharged: r.postageCharged === null ? null : Number(r.postageCharged), totalPrice: r.totalPrice === null ? null : Number(r.totalPrice),
      ebayFees: r.ebayFees === null ? null : Number(r.ebayFees), adFees: r.adFees === null ? null : Number(r.adFees), currency: r.currency, productId: r.productId, dispatchedAt: r.dispatchedAt?.toISOString() ?? null,
    };
    return { order, productTitle: r.productId ? titleOf.get(r.productId) ?? null : null, record, plan: planFulfilment(order, { sources: r.productId ? sources.get(r.productId) ?? [] : [], record, fees: settings.fees, now }) };
  });
  return { orders, windowDays: WINDOW_DAYS, postageSet: settings.fees.postageCostPerOrder !== null };
}

const updateSchema = z.object({
  saleId: z.uuid(),
  to: z.enum(["new", "ordered", "dispatched", "delivered", "issue", "cancelled"]),
  method: z.enum(["own_stock", "supplier_to_buyer", "supplier_to_me"]).nullable().optional(),
  supplier: z.string().trim().max(120).nullable().optional(),
  supplierRef: z.string().trim().max(80).nullable().optional(),
  supplierCost: z.number().finite().min(0).max(100_000).nullable().optional(),
});

/** Record the user's own progress on an order. Arbitra never contacts the supplier or eBay. */
export async function updateFulfilment(userId: string, raw: unknown, opts: { db?: Db; now?: Date } = {}) {
  const u = updateSchema.parse(raw);
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  const [sale] = await db.select({ id: schema.ownSales.id, dispatchedAt: schema.ownSales.dispatchedAt }).from(schema.ownSales).where(and(eq(schema.ownSales.id, u.saleId), eq(schema.ownSales.userId, userId))).limit(1);
  if (!sale) throw new AppError("NOT_FOUND", "Order not found.");
  const t = schema.orderFulfilments;
  const [cur] = await db.select().from(t).where(and(eq(t.userId, userId), eq(t.saleId, u.saleId))).limit(1);
  const current: FulfilmentState = (cur?.state as FulfilmentState | undefined) ?? (sale.dispatchedAt ? "dispatched" : "new");
  const method = u.method !== undefined ? u.method : ((cur?.method as FulfilmentMethod | null) ?? null);
  const supplier = u.supplier !== undefined ? u.supplier || null : cur?.supplier ?? null;
  const check = checkUpdate(current, u.to, { method, supplier });
  if (!check.ok) throw new AppError("VALIDATION", check.reason);
  const events = [...((cur?.events as Array<{ state: string; at: string }>) ?? []), { state: u.to, at: now.toISOString() }].slice(-30);
  const values = {
    state: u.to,
    method: u.to === "new" ? null : method,
    supplier: u.to === "new" ? null : supplier,
    supplierRef: u.supplierRef !== undefined ? u.supplierRef || null : cur?.supplierRef ?? null,
    supplierCost: u.supplierCost !== undefined ? u.supplierCost : cur?.supplierCost === undefined || cur?.supplierCost === null ? null : Number(cur.supplierCost),
    events,
    updatedAt: now,
  };
  await db.insert(t).values({ userId, saleId: u.saleId, ...values }).onConflictDoUpdate({ target: [t.userId, t.saleId], set: values });
  return { saleId: u.saleId, state: u.to };
}
