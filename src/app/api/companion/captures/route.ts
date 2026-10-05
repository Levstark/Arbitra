import { apiRoute } from "@/lib/api/handler";
import { listCaptures } from "@/lib/services/companion/capture-service";

/** GET /api/companion/captures?productId= — the signed-in user's capture history. */
export const GET = apiRoute(async ({ req, user }) => {
  const sp = req.nextUrl.searchParams;
  return { captures: await listCaptures(user.id, { productId: sp.get("productId") ?? undefined, limit: Number(sp.get("limit") ?? 100) || 100 }) };
});
