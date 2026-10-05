import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { describeAnalystTools, runAnalystTool } from "@/lib/services/intelligence/analyst-service";

/**
 * Structured data endpoints for the future Arbitra AI Analyst.
 * GET  /api/analyst                         → the tool catalogue (names, descriptions, JSON schemas)
 * POST /api/analyst { tool, input }          → structured data + evidence (no generated prose)
 */
export const GET = apiRoute(async () => ({ tools: describeAnalystTools() }));

export const POST = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`analyst:${user.id}`, 20, 1)) throw new AppError("RATE_LIMITED", "Too many analyst requests — wait a moment and try again.");
  const body = (await readJson(req)) as { tool?: unknown; input?: unknown };
  if (typeof body.tool !== "string") throw new AppError("VALIDATION", "Missing \"tool\".");
  return runAnalystTool(user.id, body.tool, body.input ?? {});
});
