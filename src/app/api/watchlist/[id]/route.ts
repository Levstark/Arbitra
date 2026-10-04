import { apiRoute } from "@/lib/api/handler";
import { removeFromWatchlist } from "@/lib/services/watchlist-service";

/** DELETE /api/watchlist/:id — accepts the watchlist item id or the product id. */
export const DELETE = apiRoute<{ id: string }>(async ({ user, params }) => {
  await removeFromWatchlist(user.id, params.id);
  return { ok: true };
});
