import { readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { companionRoute } from "@/lib/api/companion-handler";
import { burstLimit } from "@/lib/security/rate-limit";
import { processBrowserCapture } from "@/lib/services/companion/capture-service";

export const maxDuration = 60;

/**
 * POST /api/companion/capture — ONE user-initiated Browser Companion capture (contract v1).
 * Auth: personal capture token (extension) or the signed-in session (web forms). Validated,
 * privacy-filtered, de-duplicated and saved with provenance; intelligence refreshes afterwards.
 */
export const POST = companionRoute(async ({ req, caller }) => {
  if (!burstLimit(`companion-capture:${caller.userId}`, 20, 0.5) || (caller.tokenId && !burstLimit(`companion-token:${caller.tokenId}`, 20, 0.5))) {
    throw new AppError("RATE_LIMITED", "Too many captures in a row — wait a moment and try again.");
  }
  return processBrowserCapture(caller.userId, await readJson(req), { tokenId: caller.tokenId });
});
