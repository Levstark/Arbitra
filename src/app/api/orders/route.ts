import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { listOrders, updateFulfilment } from "@/lib/services/orders/order-service";

export const GET = apiRoute(async ({ user }) => listOrders(user.id));
export const PUT = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`orders:${user.id}`, 20, 1)) throw new AppError("RATE_LIMITED", "Wait a moment before updating more orders.");
  return updateFulfilment(user.id, await readJson(req));
});
