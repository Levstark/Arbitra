import { apiRoute, readJson } from "@/lib/api/handler";
import { createAlert, listAlertsPage } from "@/lib/services/alert-service";
import { alertSchema } from "@/lib/validation/schemas";

export const GET = apiRoute(async ({ user }) => listAlertsPage(user.id));

/** POST /api/alerts — e.g. { productId, type: "supplier_price_below", threshold: 9.99 } */
export const POST = apiRoute(async ({ req, user }) => {
  const input = alertSchema.parse(await readJson(req));
  return createAlert(user.id, input);
});
