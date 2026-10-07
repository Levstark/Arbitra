import { apiRoute } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { fxConvert, fxQuerySchema } from "@/lib/services/external/refresh-service";

/** GET /api/external/fx?base=USD&quote=GBP&amount=10 → reference rate WITH its rate date (and the converted amount). */
export const GET = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`external-fx:${user.id}`, 20, 1)) throw new AppError("RATE_LIMITED", "Too many conversions — wait a moment.");
  const q = fxQuerySchema.parse(Object.fromEntries(req.nextUrl.searchParams));
  return { fx: await fxConvert(q.base, q.quote, q.amount ?? 1, { userId: user.id }) };
});
