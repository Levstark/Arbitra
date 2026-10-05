import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { verifyCompanionToken } from "@/lib/services/companion/token-service";
import { AppError, toAppError } from "./errors";

/**
 * Auth for Browser Companion endpoints: a personal capture token (`Authorization: Bearer arbc_…`,
 * sent by the extension) or the signed-in Arbitra session (web forms). A bearer header that is
 * present but invalid is rejected — it never falls back to the cookie. No CORS headers are set,
 * so ordinary web pages can't read these responses; bearer tokens aren't sent automatically by
 * browsers, so there is no cross-site request forgery path.
 */
export interface CompanionCaller {
  userId: string;
  tokenId: string | null;
  via: "token" | "session";
  email: string;
}

export function companionRoute(handler: (args: { req: NextRequest; caller: CompanionCaller }) => Promise<unknown>) {
  return async (req: NextRequest) => {
    try {
      const auth = req.headers.get("authorization");
      let caller: CompanionCaller | null = null;
      if (auth !== null) {
        const m = auth.match(/^Bearer\s+(\S+)$/i);
        const t = m ? await verifyCompanionToken(m[1]) : null;
        if (!t) throw new AppError("UNAUTHENTICATED", "This companion token isn't valid any more — create a new one in Arbitra → Browser Companion.");
        caller = { userId: t.userId, tokenId: t.tokenId, via: "token", email: t.email };
      } else {
        const user = await getCurrentUser();
        if (!user) throw new AppError("UNAUTHENTICATED", "Please sign in to continue.");
        caller = { userId: user.id, tokenId: null, via: "session", email: user.email };
      }
      const data = await handler({ req, caller });
      return NextResponse.json(data ?? { ok: true }, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      const e = toAppError(err);
      return NextResponse.json({ error: { code: e.code, message: e.message, details: e.details ?? null } }, { status: e.status, headers: { "Cache-Control": "no-store" } });
    }
  };
}
