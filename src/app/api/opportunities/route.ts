import { z } from "zod";
import { apiRoute, readJson } from "@/lib/api/handler";
import { getOpportunityRadar, promoteCandidate, rejectCandidate, restoreCandidate } from "@/lib/services/opportunity/radar-service";

/** GET /api/opportunities — the Opportunity Radar built from YOUR saved evidence (nothing is fetched). */
export const GET = apiRoute(async ({ user }) => getOpportunityRadar(user.id));

const key = z.string().trim().min(3).max(220);
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("promote"), id: key }),
  z.object({ action: z.literal("reject"), id: key, keys: z.array(key).max(80).optional(), title: z.string().max(300).optional(), reason: z.string().trim().max(300).optional() }),
  z.object({ action: z.literal("restore"), id: key, keys: z.array(key).max(80).optional() }),
]);

/**
 * POST /api/opportunities — your choice about one candidate:
 *   promote  RESEARCH THIS PRODUCT: create a normal product from what Arbitra already knows
 *   reject   not interested (hidden from the radar, with your reason)
 *   restore  bring a rejected candidate back
 */
export const POST = apiRoute(async ({ req, user }) => {
  const input = actionSchema.parse(await readJson(req));
  if (input.action === "promote") return promoteCandidate(user.id, input.id);
  if (input.action === "reject") {
    await rejectCandidate(user.id, input);
    return { ok: true };
  }
  await restoreCandidate(user.id, input);
  return { ok: true };
});
