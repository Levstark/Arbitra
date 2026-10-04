import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { and, eq, gt, lt } from "drizzle-orm";
import { getDb, schema } from "@/lib/db/client";
import { authMode } from "@/lib/env";
import { hashPassword, newSessionToken, sessionTokenId, verifyPassword } from "@/lib/security/crypto";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";

export const SESSION_COOKIE = "arbitra_session";
const SESSION_DAYS = 30;

export interface CurrentUser {
  id: string;
  email: string;
  displayName: string | null;
  authProvider: "local" | "supabase";
}

/** Resolve the signed-in user for this request (memoised per request). */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  if (authMode() === "supabase") {
    const { getSupabaseUser } = await import("./supabase-server");
    return getSupabaseUser();
  }
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const db = await getDb();
  const rows = await db
    .select({ id: schema.users.id, email: schema.users.email, displayName: schema.users.displayName })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
    .where(and(eq(schema.sessions.id, sessionTokenId(token)), gt(schema.sessions.expiresAt, new Date())))
    .limit(1);
  const u = rows[0];
  return u ? { ...u, authProvider: "local" } : null;
});

export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) throw new AppError("UNAUTHENTICATED", "Please sign in to continue.");
  return user;
}

async function createSession(userId: string) {
  const db = await getDb();
  const token = newSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  const ua = (await headers()).get("user-agent")?.slice(0, 300) ?? null;
  await db.insert(schema.sessions).values({ id: sessionTokenId(token), userId, expiresAt, userAgent: ua });
  // opportunistic clean-up of expired sessions
  await db.delete(schema.sessions).where(lt(schema.sessions.expiresAt, new Date()));
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

async function clientKey(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "local";
}

export async function signUpLocal(input: { email: string; password: string; displayName?: string | null }) {
  if (!burstLimit(`signup:${await clientKey()}`, 5, 0.05)) throw new AppError("RATE_LIMITED", "Too many sign-up attempts. Please wait a few minutes.");
  const db = await getDb();
  const email = input.email.trim().toLowerCase();
  const existing = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email)).limit(1);
  if (existing.length) throw new AppError("CONFLICT", "An account with this email already exists. Sign in instead.");
  const [user] = await db
    .insert(schema.users)
    .values({ email, displayName: input.displayName?.trim() || null, passwordHash: await hashPassword(input.password), authProvider: "local" })
    .returning({ id: schema.users.id });
  await db.insert(schema.userSettings).values({ userId: user.id }).onConflictDoNothing();
  await createSession(user.id);
  return user;
}

export async function signInLocal(input: { email: string; password: string }) {
  const email = input.email.trim().toLowerCase();
  if (!burstLimit(`login:${await clientKey()}:${email}`, 8, 0.1)) {
    throw new AppError("RATE_LIMITED", "Too many sign-in attempts. Please wait a minute and try again.");
  }
  const db = await getDb();
  const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
  const ok = user?.passwordHash ? await verifyPassword(input.password, user.passwordHash) : false;
  if (!user || !ok) throw new AppError("UNAUTHENTICATED", "Email or password is incorrect.");
  await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, user.id));
  await createSession(user.id);
  return { id: user.id };
}

export async function signOutLocal() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    const db = await getDb();
    await db.delete(schema.sessions).where(eq(schema.sessions.id, sessionTokenId(token)));
  }
  jar.delete(SESSION_COOKIE);
}
