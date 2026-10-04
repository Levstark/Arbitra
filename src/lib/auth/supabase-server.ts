import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db/client";
import { env } from "@/lib/env";
import type { CurrentUser } from "./session";

/**
 * Supabase Auth (production auth mode). Follows Supabase's current SSR guide:
 * cookie-based sessions via @supabase/ssr with getAll/setAll.
 * https://supabase.com/docs/guides/auth/server-side/nextjs
 */

export async function createSupabaseServerClient() {
  const e = env();
  const cookieStore = await cookies();
  return createServerClient(e.NEXT_PUBLIC_SUPABASE_URL!, e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Called from a Server Component — the proxy refreshes the session instead.
        }
      },
    },
  });
}

/**
 * Verify the Supabase session server-side and make sure the user has a row in
 * our own `users` table (id = Supabase auth user id).
 */
export async function getSupabaseUser(): Promise<CurrentUser | null> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  const db = await getDb();
  const id = data.user.id;
  const email = (data.user.email ?? `${id}@users.supabase`).toLowerCase();
  const existing = await db.select().from(schema.users).where(eq(schema.users.id, id)).limit(1);
  if (!existing.length) {
    await db
      .insert(schema.users)
      .values({ id, email, authProvider: "supabase", displayName: (data.user.user_metadata?.display_name as string | undefined) ?? null })
      .onConflictDoNothing();
    await db.insert(schema.userSettings).values({ userId: id }).onConflictDoNothing();
  }
  return { id, email, displayName: existing[0]?.displayName ?? null, authProvider: "supabase" };
}
