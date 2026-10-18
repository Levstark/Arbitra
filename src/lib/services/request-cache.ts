import "server-only";
import { cache } from "react";
import { eq } from "drizzle-orm";
import { schema, type Db } from "@/lib/db/client";
import { resolveSettings, type ResearchSettings } from "@/lib/domain/settings";

/**
 * Request-scoped memoisation for loaders that several services call while rendering ONE page
 * (React `cache`: scoped to a single server render, never shared between requests or users;
 * outside a render it does not memoise). Values are read-only by convention.
 */

/** The user's stored settings row, read once per render. */
export const loadUserSettingsRow = cache(async (db: Db, userId: string): Promise<unknown> => {
  const [row] = await db.select({ settings: schema.userSettings.settings }).from(schema.userSettings).where(eq(schema.userSettings.userId, userId)).limit(1);
  return row?.settings ?? null;
});

/** Resolved research settings, read once per render. */
export const loadUserSettings = cache(async (db: Db, userId: string): Promise<ResearchSettings> => resolveSettings(await loadUserSettingsRow(db, userId)));

/**
 * One memo slot per (loader, db, user, key) inside a render. A slot is reused only when the
 * caller's clock is within a minute of the first caller's, so time windows never drift.
 */
const slotFor = cache((...key: [loader: string, db: Db, userId: string, key: string]) => {
  void key; // the arguments are the memo key
  return { at: 0, value: null as Promise<unknown> | null };
});

export function memoForRequest<T>(loader: string, db: Db, userId: string, key: string, now: number, run: () => Promise<T>): Promise<T> {
  const slot = slotFor(loader, db, userId, key);
  if (slot.value && Math.abs(now - slot.at) < 60_000) return slot.value as Promise<T>;
  const value = run();
  slot.at = now;
  slot.value = value;
  // a failed load is never reused
  value.catch(() => {
    if (slot.value === value) slot.value = null;
  });
  return value;
}
