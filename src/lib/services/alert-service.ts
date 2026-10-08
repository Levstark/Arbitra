import "server-only";
import { realEvidence } from "@/lib/data-policy";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { getDb, schema, type Db } from "@/lib/db/client";
import type { AnalysisResult } from "@/lib/domain/analysis";
import { formatMoney } from "@/lib/domain/format";
import { AppError } from "@/lib/api/errors";

/**
 * Watchlist alerts. Evaluated every time a product is (re)analysed. An alert
 * fires when its condition becomes true and at most once per 24 hours while it
 * stays true.
 */

export type AlertType =
  | "supplier_price_below"
  | "opportunity_above"
  | "competitors_below"
  | "margin_above"
  | "out_of_stock"
  | "source_price_increase";

export const ALERT_LABELS: Record<AlertType, string> = {
  supplier_price_below: "Supplier price drops below",
  opportunity_above: "Opportunity score exceeds",
  competitors_below: "Competitor count falls below",
  margin_above: "Estimated margin exceeds (%)",
  out_of_stock: "Supplier goes out of stock",
  source_price_increase: "Supplier price increases",
};

export function checkAlert(
  type: AlertType,
  threshold: number | null,
  r: AnalysisResult,
  prev: AnalysisResult | null,
): { triggered: boolean; message: string; value: number | null } {
  const currency = r.product.currency;
  const price = r.profit.supplierPrice.value;
  switch (type) {
    case "supplier_price_below":
      return { triggered: price !== null && threshold !== null && price < threshold, message: `Supplier price is ${formatMoney(price, currency)} (below ${formatMoney(threshold, currency)})`, value: price };
    case "opportunity_above":
      return { triggered: r.opportunity !== null && threshold !== null && r.opportunity > threshold, message: `Opportunity score is ${r.opportunity}/100 (above ${threshold})`, value: r.opportunity };
    case "competitors_below":
      return {
        triggered: r.listings.length > 0 && threshold !== null && r.competition.uniqueSellers < threshold,
        message: `Only ${r.competition.uniqueSellers} closely matched competing seller(s) (below ${threshold})`,
        value: r.listings.length ? r.competition.uniqueSellers : null,
      };
    case "margin_above": {
      const m = r.profit.result?.marginPct ?? null;
      return { triggered: m !== null && threshold !== null && m > threshold, message: `Estimated margin is ${m?.toFixed(1)}% (above ${threshold}%)`, value: m };
    }
    case "out_of_stock":
      return { triggered: r.product.availability.value === "out_of_stock", message: "Supplier shows the product as out of stock", value: null };
    case "source_price_increase": {
      const before = prev?.profit.supplierPrice.value ?? null;
      return {
        triggered: price !== null && before !== null && price > before,
        message: `Supplier price increased ${formatMoney(before, currency)} → ${formatMoney(price, currency)}`,
        value: price,
      };
    }
  }
}

export async function evaluateAlerts(db: Db, userId: string, productId: string, result: AnalysisResult, previous: AnalysisResult | null) {
  const rows = await db.select().from(schema.alerts).where(and(eq(schema.alerts.userId, userId), eq(schema.alerts.productId, productId), eq(schema.alerts.active, true)));
  const now = new Date();
  for (const a of rows) {
    const check = checkAlert(a.type as AlertType, a.threshold, result, previous);
    if (!check.triggered) continue;
    if (a.lastTriggeredAt && now.getTime() - a.lastTriggeredAt.getTime() < 24 * 3_600_000) continue;
    await db.insert(schema.alertEvents).values({ alertId: a.id, userId, productId, message: check.message, value: check.value });
    await db.update(schema.alerts).set({ lastTriggeredAt: now }).where(eq(schema.alerts.id, a.id));
  }
}

export async function createAlert(userId: string, input: { productId: string; type: AlertType; threshold?: number | null }) {
  const db = await getDb();
  const [p] = await db.select({ id: schema.products.id }).from(schema.products).where(and(eq(schema.products.id, input.productId), and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)))).limit(1);
  if (!p) throw new AppError("NOT_FOUND", "Product not found.");
  const [row] = await db.insert(schema.alerts).values({ userId, productId: input.productId, type: input.type, threshold: input.threshold ?? null }).returning();
  // Evaluate immediately against the latest analysis so the user gets feedback straight away.
  const [latest] = await db
    .select({ result: schema.productAnalysis.result })
    .from(schema.productAnalysis)
    .where(eq(schema.productAnalysis.productId, input.productId))
    .orderBy(desc(schema.productAnalysis.calculatedAt))
    .limit(1);
  let triggeredNow: string | null = null;
  if (latest) {
    const check = checkAlert(input.type, input.threshold ?? null, latest.result as AnalysisResult, null);
    if (check.triggered && input.type !== "source_price_increase") {
      await db.insert(schema.alertEvents).values({ alertId: row.id, userId, productId: input.productId, message: check.message, value: check.value });
      await db.update(schema.alerts).set({ lastTriggeredAt: new Date() }).where(eq(schema.alerts.id, row.id));
      triggeredNow = check.message;
    }
  }
  return { alert: row, triggeredNow };
}

export async function deleteAlert(userId: string, alertId: string) {
  const db = await getDb();
  const res = await db.delete(schema.alerts).where(and(eq(schema.alerts.id, alertId), eq(schema.alerts.userId, userId))).returning({ id: schema.alerts.id });
  if (!res.length) throw new AppError("NOT_FOUND", "Alert not found.");
}

export async function toggleAlert(userId: string, alertId: string, active: boolean) {
  const db = await getDb();
  await db.update(schema.alerts).set({ active }).where(and(eq(schema.alerts.id, alertId), eq(schema.alerts.userId, userId)));
}

export async function listAlertsPage(userId: string) {
  const db = await getDb();
  const alertRows = await db
    .select({
      id: schema.alerts.id,
      type: schema.alerts.type,
      threshold: schema.alerts.threshold,
      active: schema.alerts.active,
      lastTriggeredAt: schema.alerts.lastTriggeredAt,
      createdAt: schema.alerts.createdAt,
      productId: schema.products.id,
      productTitle: schema.products.title,
      isDemo: schema.products.isDemo,
    })
    .from(schema.alerts)
    .innerJoin(schema.products, eq(schema.alerts.productId, schema.products.id))
    .where(and(eq(schema.alerts.userId, userId), realEvidence(schema.products.isDemo)))
    .orderBy(desc(schema.alerts.createdAt));
  const events = await db
    .select({
      id: schema.alertEvents.id,
      message: schema.alertEvents.message,
      triggeredAt: schema.alertEvents.triggeredAt,
      readAt: schema.alertEvents.readAt,
      productId: schema.products.id,
      productTitle: schema.products.title,
    })
    .from(schema.alertEvents)
    .innerJoin(schema.products, eq(schema.alertEvents.productId, schema.products.id))
    .where(and(eq(schema.alertEvents.userId, userId), realEvidence(schema.products.isDemo)))
    .orderBy(desc(schema.alertEvents.triggeredAt))
    .limit(100);
  return { alerts: alertRows, events };
}

export async function markEventsRead(userId: string) {
  const db = await getDb();
  await db.update(schema.alertEvents).set({ readAt: new Date() }).where(and(eq(schema.alertEvents.userId, userId), isNull(schema.alertEvents.readAt)));
}

export async function unreadAlertCount(userId: string): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.alertEvents)
    .innerJoin(schema.products, eq(schema.alertEvents.productId, schema.products.id))
    .where(and(eq(schema.alertEvents.userId, userId), isNull(schema.alertEvents.readAt), realEvidence(schema.products.isDemo)));
  return Number(row?.n ?? 0);
}
