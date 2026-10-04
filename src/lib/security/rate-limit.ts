import "server-only";
import { and, count, eq, gte } from "drizzle-orm";
import { getDb, schema } from "@/lib/db/client";

/**
 * Two layers of abuse control for expensive endpoints:
 *  1. A short in-memory burst limiter (per user, per kind) — stops hammering.
 *  2. A database-backed hourly quota using usage_events — survives restarts and
 *     works across instances that share the database.
 */

const buckets = new Map<string, { tokens: number; updated: number }>();

export function burstLimit(key: string, capacity = 5, refillPerSecond = 0.5): boolean {
  const now = Date.now();
  const b = buckets.get(key) ?? { tokens: capacity, updated: now };
  b.tokens = Math.min(capacity, b.tokens + ((now - b.updated) / 1000) * refillPerSecond);
  b.updated = now;
  if (b.tokens < 1) {
    buckets.set(key, b);
    return false;
  }
  b.tokens -= 1;
  buckets.set(key, b);
  return true;
}

export async function hourlyUsage(userId: string, kind: string): Promise<number> {
  const db = await getDb();
  const since = new Date(Date.now() - 3_600_000);
  const [row] = await db
    .select({ n: count() })
    .from(schema.usageEvents)
    .where(and(eq(schema.usageEvents.userId, userId), eq(schema.usageEvents.kind, kind), gte(schema.usageEvents.createdAt, since)));
  return Number(row?.n ?? 0);
}

export async function recordUsage(userId: string, kind: string) {
  const db = await getDb();
  await db.insert(schema.usageEvents).values({ userId, kind });
}
