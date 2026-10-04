import { apiRoute } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { getProductDetail } from "@/lib/services/analysis-service";

/** GET /api/products/:id/competitors — matched and similar listings with match evidence. */
export const GET = apiRoute<{ id: string }>(async ({ user, params }) => {
  const detail = await getProductDetail(user.id, params.id);
  if (!detail?.result) throw new AppError("NOT_FOUND", "No analysis found for this product.");
  return {
    competition: detail.result.competition,
    listings: detail.result.listings.map((l) => ({
      role: l.role,
      excludedReason: l.excludedReason,
      match: { score: l.match.score, label: l.match.label, matched: l.match.matched, differences: l.match.differences },
      listing: l.listing,
      sales: l.sales,
      estimatedMarginPct: l.estimatedMarginPct,
    })),
  };
});
