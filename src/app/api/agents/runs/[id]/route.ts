import { apiRoute } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { deleteRun, getRun } from "@/lib/services/agents/run-service";

/** GET / DELETE one of the signed-in user's multi-agent runs (another user's id → 404). */
export const GET = apiRoute<{ id: string }>(async ({ user, params }) => {
  const r = await getRun(user.id, params.id);
  if (!r) throw new AppError("NOT_FOUND", "Run not found.");
  return r;
});

export const DELETE = apiRoute<{ id: string }>(async ({ user, params }) => {
  if (!(await deleteRun(user.id, params.id))) throw new AppError("NOT_FOUND", "Run not found.");
  return { ok: true };
});
