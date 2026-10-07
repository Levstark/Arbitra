import "server-only";
import { eq } from "drizzle-orm";
import { schema, getDb, type Db } from "@/lib/db/client";
import { isConfigured, missingSettings } from "@/lib/external/config";
import { externalFreshness } from "@/lib/external/contract";
import { runtimeState } from "@/lib/external/http";
import { placeholderStatus } from "@/lib/external/connectors/placeholders";
import { CONNECTORS } from "@/lib/external/registry";
import { EXTERNAL_PROVIDERS, EXTERNAL_PROVIDER_IDS, LIVE_CONNECTORS, type ConnectorStatus, type ConnectorStatusView, type ExternalErrorCode, type ExternalProviderId, type LiveConnectorId } from "@/lib/external/types";
import { lastSuccessByProvider } from "./observation-service";

/**
 * Connector status for Settings and GET /api/external/status — ONLY:
 * CONNECTED / NOT CONFIGURED / ERROR / RATE LIMITED / OPTIONAL, plus secret-free detail, the
 * NAMES of the settings involved, your own last successful request and its freshness.
 * Never a credential, never a partial credential, never "set by" information.
 */

const isLive = (id: ExternalProviderId): id is LiveConnectorId => (LIVE_CONNECTORS as readonly string[]).includes(id);

export async function recordProviderOutcome(db: Db, provider: ExternalProviderId, outcome: { status: ConnectorStatus; code: ExternalErrorCode | null; success: boolean; rateLimitedUntil?: Date | null; checked?: boolean }, now = new Date()) {
  const values = {
    provider,
    lastStatus: outcome.status,
    lastCheckedAt: outcome.checked ? now : undefined,
    lastSuccessAt: outcome.success ? now : undefined,
    lastErrorAt: outcome.success ? undefined : now,
    lastErrorCode: outcome.success ? null : (outcome.code ?? null),
    rateLimitedUntil: outcome.rateLimitedUntil ?? null,
    updatedAt: now,
  };
  try {
    await db
      .insert(schema.externalProviderStatus)
      .values({ ...values, lastCheckedAt: values.lastCheckedAt ?? null, lastSuccessAt: values.lastSuccessAt ?? null, lastErrorAt: values.lastErrorAt ?? null })
      .onConflictDoUpdate({ target: schema.externalProviderStatus.provider, set: Object.fromEntries(Object.entries(values).filter(([k, v]) => k !== "provider" && v !== undefined)) });
  } catch {
    /* status is best effort; it never breaks a request */
  }
}

function statusFrom(provider: LiveConnectorId, stored: typeof schema.externalProviderStatus.$inferSelect | undefined, now: Date): { status: ConnectorStatus; detail: string; code: ExternalErrorCode | null; rateLimitedUntil: string | null } {
  const meta = EXTERNAL_PROVIDERS[provider];
  if (!isConfigured(provider)) {
    return { status: "NOT_CONFIGURED", detail: `Not configured — set ${missingSettings(provider).join(", ")} in the server environment (never in a NEXT_PUBLIC_ variable). Arbitra works without it.`, code: "NOT_CONFIGURED", rateLimitedUntil: null };
  }
  const rt = runtimeState(provider);
  const rlUntil = Math.max(rt.rateLimitedUntil ?? 0, stored?.rateLimitedUntil?.getTime() ?? 0);
  if (rlUntil > now.getTime()) return { status: "RATE_LIMITED", detail: `${meta.label} is rate-limiting requests until ${new Date(rlUntil).toISOString().slice(11, 16)} UTC — stored observations are still used.`, code: "RATE_LIMITED", rateLimitedUntil: new Date(rlUntil).toISOString() };
  const lastErr = Math.max(rt.lastErrorAt ?? 0, stored?.lastErrorAt?.getTime() ?? 0);
  const lastOk = Math.max(rt.lastSuccessAt ?? 0, stored?.lastSuccessAt?.getTime() ?? 0);
  const code = (rt.lastErrorAt && rt.lastErrorAt >= (stored?.lastErrorAt?.getTime() ?? 0) ? rt.lastErrorCode : (stored?.lastErrorCode as ExternalErrorCode | null)) ?? null;
  if (lastErr > lastOk && code && code !== "NOT_FOUND" && code !== "INVALID_INPUT") {
    const why: Partial<Record<ExternalErrorCode, string>> = { AUTH_FAILED: "the provider rejected the server's key", ACCESS_DENIED: "the provider refused access for this key", UNAVAILABLE: "the provider was unreachable", TIMEOUT: "the provider timed out", BAD_RESPONSE: "the provider returned an unreadable response" };
    return { status: "ERROR", detail: `Last request failed — ${why[code] ?? code.toLowerCase().replace(/_/g, " ")}. Stored observations are still used.`, code, rateLimitedUntil: null };
  }
  if (lastOk) return { status: "CONNECTED", detail: meta.envKeys.length ? "Server key present; last request succeeded." : "No key needed; last request succeeded.", code: null, rateLimitedUntil: null };
  // CONNECTED only after a real successful request — never assumed
  return { status: "OPTIONAL", detail: meta.envKeys.length ? "Server key present — not used yet. Use Check connection to verify it." : "No key needed — not contacted yet. Use Check connection to verify it.", code: null, rateLimitedUntil: null };
}

export async function getExternalStatus(userId: string, opts: { db?: Db; now?: Date } = {}): Promise<ConnectorStatusView[]> {
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  const readStatus = async () => {
    try {
      return await db.select().from(schema.externalProviderStatus);
    } catch {
      return [] as Array<typeof schema.externalProviderStatus.$inferSelect>;
    }
  };
  const [stored, mine] = await Promise.all([readStatus(), lastSuccessByProvider(db, userId)]);
  const byId = new Map(stored.map((s) => [s.provider, s]));
  return EXTERNAL_PROVIDER_IDS.map((id) => {
    const meta = EXTERNAL_PROVIDERS[id];
    const s = isLive(id) ? statusFrom(id, byId.get(id), now) : { ...placeholderStatus(id as Exclude<ExternalProviderId, LiveConnectorId>), rateLimitedUntil: null };
    const last = mine[id] ?? null;
    return {
      id,
      label: meta.label,
      purpose: meta.purpose,
      consumers: meta.consumers,
      live: meta.live,
      optional: meta.optional,
      status: s.status,
      detail: s.detail,
      settings: [...meta.envKeys],
      needsKey: meta.envKeys.length > 0,
      lastSuccessAt: last,
      freshness: externalFreshness(id, last, now),
      rateLimitedUntil: s.rateLimitedUntil,
      lastErrorCode: s.code,
      provenanceLabel: meta.provenanceLabel,
      docsUrl: meta.docsUrl,
    };
  });
}

/** Runs a connector's cheap connection check and records the outcome. Status only — no data, no secret. */
export async function checkConnection(userId: string, provider: ExternalProviderId, opts: { db?: Db; now?: Date; deps?: Parameters<(typeof CONNECTORS)["fx"]["check"]>[0]["deps"] } = {}): Promise<ConnectorStatusView> {
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  if (isLive(provider) && isConfigured(provider)) {
    const r = await CONNECTORS[provider].check({ now, deps: opts.deps, noCache: true });
    const rt = runtimeState(provider);
    await recordProviderOutcome(db, provider, { status: r.status, code: r.code, success: r.status === "CONNECTED", rateLimitedUntil: rt.rateLimitedUntil ? new Date(rt.rateLimitedUntil) : null, checked: true }, now);
    if (r.status === "CONNECTED") {
      rt.lastSuccessAt = now.getTime();
    }
  }
  const all = await getExternalStatus(userId, { db, now });
  return all.find((s) => s.id === provider)!;
}

/** Tests / admin: forget a provider's stored status. */
export async function clearProviderStatus(db: Db, provider: ExternalProviderId) {
  await db.delete(schema.externalProviderStatus).where(eq(schema.externalProviderStatus.provider, provider));
}
