import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { captureRecord } from "@/lib/services/ingestion/import-service";

export const maxDuration = 60;

/**
 * POST /api/ingest/capture — ONE user-initiated capture (contract v1, `userInitiated: true`).
 * Used by Arbitra's Product Research and supplier capture forms today, and by a future
 * user-initiated browser companion. There is no batch or background mode, and it is rate limited.
 */
export const POST = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`capture:${user.id}`, 20, 0.5)) throw new AppError("RATE_LIMITED", "Too many captures in a row — wait a moment and try again.");
  return captureRecord(user.id, await readJson(req));
});
