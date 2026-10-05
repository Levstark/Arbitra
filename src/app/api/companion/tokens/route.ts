import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { createCompanionToken, listCompanionTokens } from "@/lib/services/companion/token-service";

/**
 * Companion capture tokens (signed-in session only — a token can never create tokens).
 * GET  /api/companion/tokens            → the user's tokens (never the token itself)
 * POST /api/companion/tokens { name }   → { token, info }: the token is shown ONCE
 */
export const GET = apiRoute(async ({ user }) => ({ tokens: await listCompanionTokens(user.id) }));

export const POST = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`companion-token-create:${user.id}`, 5, 0.05)) throw new AppError("RATE_LIMITED", "Too many tokens created — wait a moment.");
  const body = (await readJson(req)) as { name?: unknown };
  return createCompanionToken(user.id, typeof body.name === "string" ? body.name : "Browser companion");
});
