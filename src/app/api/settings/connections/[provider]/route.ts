import { apiRoute } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { deleteConnection } from "@/lib/services/settings-service";

export const DELETE = apiRoute<{ provider: string }>(async ({ user, params }) => {
  if (!["ebay", "amazon_creators", "keepa"].includes(params.provider)) throw new AppError("VALIDATION", "Unknown provider.");
  await deleteConnection(user.id, params.provider);
  return { ok: true };
});
