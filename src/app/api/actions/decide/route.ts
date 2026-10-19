import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { decideAction } from "@/lib/services/actions/action-service";

export const POST = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`actions:${user.id}`, 20, 1)) throw new AppError("RATE_LIMITED", "Wait a moment before deciding more actions.");
  return decideAction(user.id, await readJson(req));
});
