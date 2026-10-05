import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { AppError } from "@/lib/api/errors";
import { getDb, schema, type Db } from "@/lib/db/client";
import { isUuid } from "@/lib/validation/ids";

/**
 * Browser Companion capture tokens.
 *
 * The extension never sees the user's password or session cookie. Instead the user creates a
 * personal token in Arbitra and pastes it into the extension. Only a SHA-256 hash is stored;
 * the token is shown once. Tokens can ONLY send captures (scope "capture"), expire after 180
 * days and can be revoked at any time.
 */

export const TOKEN_PREFIX = "arbc_";
const TOKEN_RE = /^arbc_[A-Za-z0-9_-]{43}$/;
const MAX_ACTIVE_TOKENS = 10;
const TOKEN_LIFETIME_DAYS = 180;

export const hashToken = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

export interface CompanionTokenView {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  active: boolean;
}

function view(r: typeof schema.companionTokens.$inferSelect, now = new Date()): CompanionTokenView {
  return {
    id: r.id,
    name: r.name,
    prefix: r.tokenPrefix,
    createdAt: r.createdAt.toISOString(),
    lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
    expiresAt: r.expiresAt?.toISOString() ?? null,
    revokedAt: r.revokedAt?.toISOString() ?? null,
    active: !r.revokedAt && (!r.expiresAt || r.expiresAt > now),
  };
}

export async function createCompanionToken(userId: string, name: string, db?: Db): Promise<{ token: string; info: CompanionTokenView }> {
  const d = db ?? (await getDb());
  const label = name.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 60) || "Browser companion";
  const now = new Date();
  const existing = await d.select().from(schema.companionTokens).where(and(eq(schema.companionTokens.userId, userId), isNull(schema.companionTokens.revokedAt)));
  if (existing.filter((r) => !r.expiresAt || r.expiresAt > now).length >= MAX_ACTIVE_TOKENS) throw new AppError("VALIDATION", `You already have ${MAX_ACTIVE_TOKENS} active companion tokens — revoke one first.`);
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  const [row] = await d
    .insert(schema.companionTokens)
    .values({ userId, name: label, tokenHash: hashToken(token), tokenPrefix: token.slice(0, 10), scopes: ["capture"], expiresAt: new Date(now.getTime() + TOKEN_LIFETIME_DAYS * 86_400_000) })
    .returning();
  return { token, info: view(row, now) };
}

export async function listCompanionTokens(userId: string, db?: Db): Promise<CompanionTokenView[]> {
  const d = db ?? (await getDb());
  const rows = await d.select().from(schema.companionTokens).where(eq(schema.companionTokens.userId, userId)).orderBy(desc(schema.companionTokens.createdAt)).limit(50);
  return rows.map((r) => view(r));
}

export async function revokeCompanionToken(userId: string, tokenId: string, db?: Db): Promise<{ revoked: true }> {
  const d = db ?? (await getDb());
  if (!isUuid(tokenId)) throw new AppError("NOT_FOUND", "Token not found.");
  const rows = await d
    .update(schema.companionTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(schema.companionTokens.id, tokenId), eq(schema.companionTokens.userId, userId)))
    .returning({ id: schema.companionTokens.id });
  if (!rows.length) throw new AppError("NOT_FOUND", "Token not found.");
  return { revoked: true };
}

/** Resolve a bearer token to its user. Unknown, malformed, revoked and expired tokens → null. */
export async function verifyCompanionToken(raw: string | null | undefined, db?: Db, now = new Date()): Promise<{ userId: string; tokenId: string; email: string } | null> {
  if (!raw || !TOKEN_RE.test(raw)) return null;
  const d = db ?? (await getDb());
  const h = hashToken(raw);
  const [row] = await d
    .select({ id: schema.companionTokens.id, userId: schema.companionTokens.userId, tokenHash: schema.companionTokens.tokenHash, revokedAt: schema.companionTokens.revokedAt, expiresAt: schema.companionTokens.expiresAt, lastUsedAt: schema.companionTokens.lastUsedAt, scopes: schema.companionTokens.scopes, email: schema.users.email })
    .from(schema.companionTokens)
    .innerJoin(schema.users, eq(schema.users.id, schema.companionTokens.userId))
    .where(eq(schema.companionTokens.tokenHash, h))
    .limit(1);
  if (!row) return null;
  if (!timingSafeEqual(Buffer.from(row.tokenHash, "hex"), Buffer.from(h, "hex"))) return null;
  if (row.revokedAt || (row.expiresAt && row.expiresAt <= now)) return null;
  if (!Array.isArray(row.scopes) || !(row.scopes as unknown[]).includes("capture")) return null;
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > 5 * 60_000) {
    await d.update(schema.companionTokens).set({ lastUsedAt: now }).where(eq(schema.companionTokens.id, row.id));
  }
  return { userId: row.userId, tokenId: row.id, email: row.email };
}
