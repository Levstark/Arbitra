import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { runMultiAgent } from "@/lib/services/agents/engine";
import { listRuns } from "@/lib/services/agents/run-service";

/**
 * POST /api/agents/runs { objective, productIds?, sellerKeys?, conversationId? } → { runId, result }
 *   ARBITRA CORE selects the specialist agents the objective needs, runs them on your own
 *   Arbitra evidence (read-only, deterministic, no paid AI), audits their claims and returns one
 *   grounded verdict. Session-only, per user.
 * GET  /api/agents/runs → your previous runs (newest first).
 */
export const POST = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`agent-run:${user.id}`, 10, 0.5)) throw new AppError("RATE_LIMITED", "Too many runs — wait a moment and try again.");
  return runMultiAgent(user.id, await readJson(req));
});

export const GET = apiRoute(async ({ user }) => ({ runs: await listRuns(user.id) }));
