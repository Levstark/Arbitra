import { apiRoute } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { exactAndAlternativeMatches } from "@/lib/services/supplier-match-service";

export const maxDuration = 60;

/** GET /api/listings/:id/supplier-matches — Exact Product Match + Alternative Product Finder for an eBay listing. */
export const GET = apiRoute<{ id: string }>(async ({ user, params }) => {
  if (!burstLimit(`supplier:${user.id}`, 5, 0.1)) throw new AppError("RATE_LIMITED", "Please wait a few seconds and try again.");
  return exactAndAlternativeMatches(user.id, decodeURIComponent(params.id));
});
