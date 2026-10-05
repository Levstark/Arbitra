import { apiRoute } from "@/lib/api/handler";
import { getOwnBusiness } from "@/lib/services/ingestion/import-service";

/** GET /api/own-business — OWN STORE VERIFIED DATA computed from the user's Seller Hub imports. */
export const GET = apiRoute(async ({ user }) => ({ ownBusiness: await getOwnBusiness(user.id) }));
