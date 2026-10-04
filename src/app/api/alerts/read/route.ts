import { apiRoute } from "@/lib/api/handler";
import { markEventsRead } from "@/lib/services/alert-service";

export const POST = apiRoute(async ({ user }) => {
  await markEventsRead(user.id);
  return { ok: true };
});
