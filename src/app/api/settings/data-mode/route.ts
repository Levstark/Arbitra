import { apiRoute, readJson } from "@/lib/api/handler";
import { setDataMode } from "@/lib/services/settings-service";
import { dataModeSchema } from "@/lib/validation/schemas";

export const PUT = apiRoute(async ({ req, user }) => {
  const { dataMode } = dataModeSchema.parse(await readJson(req));
  await setDataMode(user.id, dataMode);
  return { ok: true };
});
