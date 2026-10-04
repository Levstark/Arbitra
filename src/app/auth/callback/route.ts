import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { authMode } from "@/lib/env";

/**
 * Supabase Auth email links (sign-up confirmation, magic links) land here.
 *  - PKCE flow (default for @supabase/ssr): `?code=…` → exchangeCodeForSession
 *  - Token-hash email templates: `?token_hash=…&type=email` → verifyOtp
 * The session cookies are written by the server client, then we redirect into the app.
 * https://supabase.com/docs/guides/auth/server-side/nextjs
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const nextParam = params.get("next");
  const next = nextParam && nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/dashboard";

  if (authMode() !== "supabase") redirect("/login");

  const { createSupabaseServerClient } = await import("@/lib/auth/supabase-server");
  const supabase = await createSupabaseServerClient();
  const code = params.get("code");
  const tokenHash = params.get("token_hash");
  const type = params.get("type") as EmailOtpType | null;

  let ok = false;
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    ok = !error;
  } else if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    ok = !error;
  }
  redirect(ok ? next : "/login?error=link");
}
