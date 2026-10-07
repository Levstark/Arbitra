import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { lookupBarcode } from "@/lib/services/external/refresh-service";

/** POST /api/external/barcode { barcode, productId? } → Open Food Facts lookup (optional; community data). */
export const POST = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`external-barcode:${user.id}`, 6, 0.2)) throw new AppError("RATE_LIMITED", "Too many lookups — wait a moment.");
  return { run: await lookupBarcode(user.id, await readJson(req)) };
});
