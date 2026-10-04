import { apiRoute } from "@/lib/api/handler";
import { cancelScan } from "@/lib/services/scan-service";

export const POST = apiRoute<{ id: string }>(async ({ user, params }) => {
  await cancelScan(user.id, params.id);
  return { ok: true };
});
