import { apiRoute, readJson } from "@/lib/api/handler";
import { analyseProduct } from "@/lib/services/analysis-service";
import { analyseProductSchema } from "@/lib/validation/schemas";

export const maxDuration = 60;

/** POST /api/analyse-product — Amazon URL (+ optional manual details) → full analysis. */
export const POST = apiRoute(async ({ req, user }) => {
  const input = analyseProductSchema.parse(await readJson(req));
  const out = await analyseProduct(user.id, {
    url: input.url,
    manual: input.manual
      ? { ...input.manual, shipping: input.manual.shipping ?? null }
      : undefined,
    overrides: input.overrides,
  });
  return { productId: out.productId, analysisId: out.analysisId, mode: out.mode, warnings: out.warnings, verdict: out.result.verdict, opportunity: out.result.opportunity };
});
