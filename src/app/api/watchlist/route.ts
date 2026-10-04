import { apiRoute, readJson } from "@/lib/api/handler";
import { addToWatchlist, listWatchlist } from "@/lib/services/watchlist-service";
import { watchlistSchema } from "@/lib/validation/schemas";

export const GET = apiRoute(async ({ user }) => ({ items: await listWatchlist(user.id) }));

/** POST /api/watchlist — save a product; current metrics become the comparison baseline. */
export const POST = apiRoute(async ({ req, user }) => {
  const input = watchlistSchema.parse(await readJson(req));
  return { item: await addToWatchlist(user.id, input.productId, input.note) };
});
