import { apiRoute } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { getProductDetail } from "@/lib/services/analysis-service";
import { explainAnalysis } from "@/lib/services/explain-service";
import { burstLimit, recordUsage } from "@/lib/security/rate-limit";

export const maxDuration = 45;

/** POST /api/products/:id/explain — plain-English explanation (Claude if configured). */
export const POST = apiRoute<{ id: string }>(async ({ user, params }) => {
  if (!burstLimit(`explain:${user.id}`, 4, 0.1)) throw new AppError("RATE_LIMITED", "Please wait a few seconds before asking again.");
  const detail = await getProductDetail(user.id, params.id);
  if (!detail?.result) throw new AppError("NOT_FOUND", "No analysis found for this product.");
  const out = await explainAnalysis(detail.result);
  if (out.generatedBy === "ai") await recordUsage(user.id, "ai");
  return out;
});
