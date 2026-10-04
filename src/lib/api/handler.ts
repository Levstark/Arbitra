import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser, type CurrentUser } from "@/lib/auth/session";
import { AppError, toAppError } from "./errors";

/**
 * Wraps a route handler: authentication, JSON body parsing and consistent
 * error responses `{ error: { code, message, details } }`.
 */

type Ctx<P> = { params: Promise<P> };

export function apiRoute<P = Record<string, string>>(
  handler: (args: { req: NextRequest; user: CurrentUser; params: P }) => Promise<unknown>,
  opts: { auth?: boolean } = { auth: true },
) {
  return async (req: NextRequest, ctx: Ctx<P>) => {
    try {
      const user = await getCurrentUser();
      if (opts.auth !== false && !user) throw new AppError("UNAUTHENTICATED", "Please sign in to continue.");
      const params = ctx?.params ? await ctx.params : ({} as P);
      const data = await handler({ req, user: user as CurrentUser, params });
      if (data instanceof Response) return data;
      return NextResponse.json(data ?? { ok: true });
    } catch (err) {
      const e = toAppError(err);
      return NextResponse.json({ error: { code: e.code, message: e.message, details: e.details ?? null } }, { status: e.status });
    }
  };
}

export async function readJson(req: NextRequest): Promise<unknown> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) throw new AppError("VALIDATION", "Expected a JSON request body.");
  const text = await req.text();
  if (text.length > 1_000_000) throw new AppError("VALIDATION", "Request body is too large.");
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new AppError("VALIDATION", "Request body is not valid JSON.");
  }
}
