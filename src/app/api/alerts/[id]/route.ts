import { z } from "zod";
import { apiRoute, readJson } from "@/lib/api/handler";
import { deleteAlert, toggleAlert } from "@/lib/services/alert-service";

export const DELETE = apiRoute<{ id: string }>(async ({ user, params }) => {
  await deleteAlert(user.id, params.id);
  return { ok: true };
});

export const PATCH = apiRoute<{ id: string }>(async ({ req, user, params }) => {
  const { active } = z.object({ active: z.boolean() }).parse(await readJson(req));
  await toggleAlert(user.id, params.id, active);
  return { ok: true };
});
