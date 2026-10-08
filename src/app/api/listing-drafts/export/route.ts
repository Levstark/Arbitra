import { apiRoute, readJson } from "@/lib/api/handler";
import { exportDrafts } from "@/lib/services/listings/draft-service";
export const POST = apiRoute(async ({ req, user }) => exportDrafts(user.id, await readJson(req)));
