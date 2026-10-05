import { apiRoute } from "@/lib/api/handler";
import { revokeCompanionToken } from "@/lib/services/companion/token-service";

/** DELETE /api/companion/tokens/:id — revoke a capture token immediately. */
export const DELETE = apiRoute<{ id: string }>(async ({ user, params }) => revokeCompanionToken(user.id, params.id));
