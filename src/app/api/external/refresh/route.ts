import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { refreshProductExternal } from "@/lib/services/external/refresh-service";

/**
 * POST /api/external/refresh { productId, providers?, query? } → per-provider outcome.
 * Collects social interest (YouTube), news attention (GDELT), barcode reference (Open Food Facts)
 * and the supplier-currency FX rate for one of YOUR real products. Each provider is independent;
 * missing / down / rate-limited providers are reported, never fatal.
 */
export const POST = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`external-refresh:${user.id}`, 4, 0.05)) throw new AppError("RATE_LIMITED", "Too many external refreshes — wait a minute and try again.");
  return refreshProductExternal(user.id, await readJson(req));
});
