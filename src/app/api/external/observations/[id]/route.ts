import { apiRoute } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { isUuid } from "@/lib/validation/ids";
import { getDb } from "@/lib/db/client";
import { deleteObservation } from "@/lib/services/external/observation-service";

/** DELETE /api/external/observations/:id — removes one of YOUR stored observations (another user's id → 404). */
export const DELETE = apiRoute<{ id: string }>(async ({ user, params }) => {
  if (!isUuid(params.id) || !(await deleteObservation(await getDb(), user.id, params.id))) throw new AppError("NOT_FOUND", "Observation not found.");
  return { deleted: true };
});
