import "server-only";
import { cache } from "react";
import { demoEnvironment } from "@/lib/data-policy";
import { AppError } from "@/lib/api/errors";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db/client";
import { resolveSettings, type ResearchSettings } from "@/lib/domain/settings";
import { decryptJson, encryptJson, maskSecret } from "@/lib/security/crypto";
import { getEbayAppToken } from "@/lib/providers/ebay/oauth";
import { integrationStatus, resolveProviders, type UserConnections } from "@/lib/providers/registry";
import type { ProviderSet } from "@/lib/providers/types";
import { csvLoader, snapshotLoader } from "./listing-repository";

export interface UserContext {
  userId: string;
  settings: ResearchSettings;
  dataMode: "auto" | "demo";
  connections: UserConnections;
}

/** The user's settings and connections — read once per render (layout and page share it). */
export const getUserContext = cache(async (userId: string): Promise<UserContext> => {
  const db = await getDb();
  const [[row], conns] = await Promise.all([
    db.select().from(schema.userSettings).where(eq(schema.userSettings.userId, userId)).limit(1),
    db.select().from(schema.apiConnections).where(eq(schema.apiConnections.userId, userId)),
  ]);
  if (!row) await db.insert(schema.userSettings).values({ userId }).onConflictDoNothing();
  const connections: UserConnections = {};
  for (const c of conns) {
    try {
      const data = decryptJson<Record<string, string>>(c.encryptedCredentials);
      if (c.provider === "ebay") connections.ebay = { clientId: data.clientId, clientSecret: data.clientSecret, environment: data.environment === "sandbox" ? "sandbox" : "production" };
      if (c.provider === "amazon_creators") connections.creators = { credentialId: data.credentialId, credentialSecret: data.credentialSecret, version: data.version, partnerTag: data.partnerTag };
      if (c.provider === "keepa") connections.keepa = { apiKey: data.apiKey };
    } catch {
      // Key rotated or corrupted — treat as not configured; Settings shows the error state.
    }
  }
  return {
    userId,
    settings: resolveSettings(row?.settings),
    dataMode: row?.dataMode === "demo" ? "demo" : "auto",
    connections,
  };
});

export function providersFor(ctx: UserContext): ProviderSet {
  return resolveProviders({
    marketplace: ctx.settings.ebayMarketplace,
    userDataMode: ctx.dataMode,
    connections: ctx.connections,
    loaders: { snapshots: snapshotLoader, csv: csvLoader(ctx.userId) },
  });
}

export async function updateSettings(userId: string, settings: ResearchSettings) {
  const db = await getDb();
  await db
    .insert(schema.userSettings)
    .values({ userId, settings, updatedAt: new Date() })
    .onConflictDoUpdate({ target: schema.userSettings.userId, set: { settings, updatedAt: new Date() } });
}

export async function setDataMode(userId: string, dataMode: "auto" | "demo") {
  if (dataMode === "demo" && !demoEnvironment()) throw new AppError("VALIDATION", "Sample data is available only in an explicit test environment.");
  const db = await getDb();
  await db
    .insert(schema.userSettings)
    .values({ userId, dataMode, updatedAt: new Date() })
    .onConflictDoUpdate({ target: schema.userSettings.userId, set: { dataMode, updatedAt: new Date() } });
}

type ConnectionInput =
  | { provider: "ebay"; clientId: string; clientSecret: string; environment: "production" | "sandbox" }
  | { provider: "amazon_creators"; credentialId: string; credentialSecret: string; version: string; partnerTag: string }
  | { provider: "keepa"; apiKey: string };

export async function saveConnection(userId: string, input: ConnectionInput) {
  const db = await getDb();
  const { provider, ...creds } = input;
  let status = "unverified";
  let lastError: string | null = null;
  if (input.provider === "ebay") {
    // Verify by requesting an application token — no listing data is fetched.
    try {
      await getEbayAppToken({ clientId: input.clientId, clientSecret: input.clientSecret, environment: input.environment });
      status = "ok";
    } catch (err) {
      status = "failed";
      lastError = err instanceof Error ? err.message : "Verification failed";
    }
  }
  const values = {
    userId,
    provider,
    encryptedCredentials: encryptJson(creds),
    status,
    lastError,
    lastVerifiedAt: status === "ok" ? new Date() : null,
    updatedAt: new Date(),
  };
  await db
    .insert(schema.apiConnections)
    .values(values)
    .onConflictDoUpdate({ target: [schema.apiConnections.userId, schema.apiConnections.provider], set: values });
  return { status, lastError };
}

export async function deleteConnection(userId: string, provider: string) {
  const db = await getDb();
  await db.delete(schema.apiConnections).where(and(eq(schema.apiConnections.userId, userId), eq(schema.apiConnections.provider, provider)));
}

/** Connection list for the UI — secrets are masked, never returned. */
export async function listConnections(userId: string) {
  const db = await getDb();
  const rows = await db.select().from(schema.apiConnections).where(eq(schema.apiConnections.userId, userId));
  return rows.map((r) => {
    let hint: string | null = null;
    try {
      const d = decryptJson<Record<string, string>>(r.encryptedCredentials);
      hint = maskSecret(d.clientId ?? d.credentialId ?? d.apiKey);
    } catch {
      hint = "unreadable — re-enter";
    }
    return { provider: r.provider, status: r.status, lastError: r.lastError, lastVerifiedAt: r.lastVerifiedAt, hint, updatedAt: r.updatedAt };
  });
}

export async function getSettingsPageData(userId: string) {
  const ctx = await getUserContext(userId);
  let mode: "demo" | "live" | "unavailable" = "unavailable";
  let modeReason = "";
  try {
    const p = providersFor(ctx);
    mode = p.mode;
    modeReason = p.warnings[0] ?? (p.mode === "live" ? "Real evidence from captures, imports, observations and optional official APIs" : "");
  } catch (err) {
    modeReason = err instanceof Error ? err.message : "No data source configured";
  }
  return {
    settings: ctx.settings,
    dataMode: ctx.dataMode,
    activeMode: mode,
    modeReason,
    integrations: integrationStatus(ctx.connections),
    connections: await listConnections(userId),
  };
}
