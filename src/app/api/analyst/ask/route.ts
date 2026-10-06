import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { askAnalyst } from "@/lib/services/analyst/engine";

/**
 * POST /api/analyst/ask { question, mode?, conversationId?, productIds?, sellerKeys? }
 * → { conversationId, messageId, answer, plan } — a grounded, evidence-cited answer from the
 * user's own Arbitra data (deterministic; no paid AI API needed). Session-only, per user.
 */
export const POST = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`analyst-ask:${user.id}`, 20, 1)) throw new AppError("RATE_LIMITED", "Too many analyst questions — wait a moment and try again.");
  return askAnalyst(user.id, await readJson(req));
});
