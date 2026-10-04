import { apiRoute } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { getProductDetail } from "@/lib/services/analysis-service";

/** GET /api/products/:id/sales — demand windows, trend and source price history. */
export const GET = apiRoute<{ id: string }>(async ({ user, params }) => {
  const detail = await getProductDetail(user.id, params.id);
  if (!detail?.result) throw new AppError("NOT_FOUND", "No analysis found for this product.");
  return { sales: detail.result.sales, trend: detail.result.trend, priceHistory: detail.result.priceHistory, observations: detail.priceHistory };
});
