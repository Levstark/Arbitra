import { apiRoute, readJson } from "@/lib/api/handler";
import { saveConnection } from "@/lib/services/settings-service";
import { connectionSchema } from "@/lib/validation/schemas";

/** POST /api/settings/connections — store integration credentials encrypted (AES-256-GCM). */
export const POST = apiRoute(async ({ req, user }) => {
  const input = connectionSchema.parse(await readJson(req));
  return saveConnection(user.id, input);
});
