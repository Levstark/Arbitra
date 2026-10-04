import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { getProductDetail, rescoreProduct } from "@/lib/services/analysis-service";
import { overridesSchema } from "@/lib/validation/schemas";

/** GET /api/products/:id — product with its latest (or ?analysis=) analysis. */
export const GET = apiRoute<{ id: string }>(async ({ req, user, params }) => {
  const detail = await getProductDetail(user.id, params.id, req.nextUrl.searchParams.get("analysis"));
  if (!detail) throw new AppError("NOT_FOUND", "Product not found.");
  return detail;
});

/** PATCH /api/products/:id — save your own costs/prices and re-score without new API calls. */
export const PATCH = apiRoute<{ id: string }>(async ({ req, user, params }) => {
  const overrides = overridesSchema.parse(await readJson(req));
  const { result } = await rescoreProduct(user.id, params.id, overrides);
  return { opportunity: result.opportunity, verdict: result.verdict, profit: result.profit };
});
