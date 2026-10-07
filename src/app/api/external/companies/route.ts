import { apiRoute } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { companySearch } from "@/lib/services/external/refresh-service";

/** GET /api/external/companies?q= → Companies House search results (public register; not stored until you link one). */
export const GET = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`external-companies:${user.id}`, 6, 0.2)) throw new AppError("RATE_LIMITED", "Too many company searches — wait a moment.");
  return { companies: await companySearch(req.nextUrl.searchParams.get("q") ?? "") };
});
