import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { linkCompany } from "@/lib/services/external/refresh-service";

/** POST /api/external/companies/link { companyNumber, productId?, query? } → stores the register record (registration ≠ reliability). */
export const POST = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`external-company-link:${user.id}`, 6, 0.2)) throw new AppError("RATE_LIMITED", "Too many requests — wait a moment.");
  return linkCompany(user.id, await readJson(req));
});
