import { apiRoute } from "@/lib/api/handler";
import { refreshProduct } from "@/lib/services/analysis-service";

export const maxDuration = 60;

/** POST /api/products/:id/refresh — re-fetch supplier + marketplace data and re-score. */
export const POST = apiRoute<{ id: string }>(async ({ user, params }) => {
  const out = await refreshProduct(user.id, params.id);
  return { productId: out.productId, analysisId: out.analysisId, opportunity: out.result.opportunity, verdict: out.result.verdict, warnings: out.warnings };
});
