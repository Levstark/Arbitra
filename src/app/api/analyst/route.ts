import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { getDb } from "@/lib/db/client";
import { burstLimit } from "@/lib/security/rate-limit";
import { ANALYST_TOOL_NAMES, describeAnalystTools, runAnalystTool } from "@/lib/services/intelligence/analyst-service";
import { describeNewAnalystTools, runNewAnalystTool, toolContext } from "@/lib/services/analyst/tools";
import { ANALYST_TOOL_IDS, type AnalystToolId } from "@/lib/analyst/planner";

/**
 * Structured data endpoints for the Arbitra AI Analyst (no generated prose here — see
 * /api/analyst/ask for grounded answers).
 * GET  /api/analyst                 → the tool catalogue (names, descriptions, JSON schemas)
 * POST /api/analyst { tool, input } → structured data + evidence with provenance
 * The original Commerce Intelligence tools keep their names and behaviour; the Phase 6 tools
 * are added alongside (a name present in both resolves to the original).
 */
export const GET = apiRoute(async () => {
  const original = describeAnalystTools();
  const names = new Set<string>(original.map((t) => t.name));
  return { tools: [...original, ...describeNewAnalystTools().filter((t) => !names.has(t.name))] };
});

export const POST = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`analyst:${user.id}`, 20, 1)) throw new AppError("RATE_LIMITED", "Too many analyst requests — wait a moment and try again.");
  const body = (await readJson(req)) as { tool?: unknown; input?: unknown };
  if (typeof body.tool !== "string") throw new AppError("VALIDATION", "Missing \"tool\".");
  if ((ANALYST_TOOL_NAMES as string[]).includes(body.tool)) return runAnalystTool(user.id, body.tool, body.input ?? {});
  if ((ANALYST_TOOL_IDS as readonly string[]).includes(body.tool)) {
    const ctx = await toolContext(await getDb(), user.id);
    return runNewAnalystTool(ctx, body.tool as AnalystToolId, body.input ?? {});
  }
  throw new AppError("VALIDATION", `Unknown analyst tool "${body.tool}".`);
});
