import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { appendImportRecords } from "@/lib/services/ingestion/import-service";

export const maxDuration = 60;

/**
 * POST /api/imports/:id/records { records, productId?, createProducts? }
 * One ≤1 MB chunk of normalised records. Every record is validated again on the server:
 * unknown keys are dropped, free text has emails / phone numbers redacted, provenance is rebuilt.
 */
export const POST = apiRoute<{ id: string }>(async ({ req, user, params }) => {
  if (!burstLimit(`import-chunk:${user.id}`, 60, 2)) throw new AppError("RATE_LIMITED", "Too many upload chunks — wait a moment and try again.");
  return appendImportRecords(user.id, params.id, await readJson(req));
});
