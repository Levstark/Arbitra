import { apiRoute, readJson } from "@/lib/api/handler";
import { analyseSeller } from "@/lib/services/seller-service";
import { sellerAnalyseSchema } from "@/lib/validation/schemas";

export const maxDuration = 60;

/** POST /api/sellers/analyse — a seller's listings with legitimately available sold data, filtered. */
export const POST = apiRoute(async ({ req, user }) => {
  const input = sellerAnalyseSchema.parse(await readJson(req));
  return analyseSeller(user.id, input);
});
