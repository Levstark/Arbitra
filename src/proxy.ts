import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

/**
 * Route protection (Next.js 16 "proxy", formerly middleware).
 * This is a fast first gate only: every page and API route re-validates the
 * session server-side before touching data.
 */

// /api/ebay/account-deletion is called by eBay itself and authenticates with a signed header instead.
// /api/companion/capture and /api/companion/session authenticate with a personal capture token (Bearer) or the
// session, inside the route itself (see src/lib/api/companion-handler.ts).
const PUBLIC_PATHS = ["/manifest.webmanifest", "/sw.js", "/offline.html", "/login", "/signup", "/auth", "/api/auth", "/api/health", "/api/inngest", "/api/ebay/account-deletion", "/api/companion/capture", "/api/companion/session"];
const SESSION_COOKIE = "arbitra_session";

function isPublic(pathname: string) {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function deny(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: { code: "UNAUTHENTICATED", message: "Please sign in to continue.", details: null } }, { status: 401 });
  }
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = request.nextUrl.pathname === "/" ? "" : `?next=${encodeURIComponent(request.nextUrl.pathname + request.nextUrl.search)}`;
  return NextResponse.redirect(url);
}

export async function proxy(request: NextRequest) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const useSupabase = process.env.AUTH_MODE === "supabase" || (!process.env.AUTH_MODE && supabaseUrl && supabaseKey);

  // Supabase email links fall back to the Site URL (e.g. "/?code=…") when the redirect URL
  // isn't on the project's allow list — send those to the auth callback instead of /login.
  if (useSupabase && request.nextUrl.pathname === "/" && (request.nextUrl.searchParams.has("code") || request.nextUrl.searchParams.has("token_hash"))) {
    const url = request.nextUrl.clone();
    url.pathname = "/auth/callback";
    return NextResponse.redirect(url);
  }

  if (!useSupabase) {
    if (isPublic(request.nextUrl.pathname)) return NextResponse.next();
    return request.cookies.get(SESSION_COOKIE)?.value ? NextResponse.next() : deny(request);
  }

  // Supabase: refresh the auth session cookies on every request (per Supabase SSR guide).
  let response = NextResponse.next({ request });
  const supabase = createServerClient(supabaseUrl!, supabaseKey!, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims && !isPublic(request.nextUrl.pathname)) return deny(request);
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
