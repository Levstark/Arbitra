import { apiRoute } from "@/lib/api/handler";
import { getExternalStatus } from "@/lib/services/external/status-service";

/**
 * GET /api/external/status → { connectors } — CONNECTED / NOT CONFIGURED / ERROR / RATE LIMITED /
 * OPTIONAL per external connector, with the NAMES of the settings involved and your own last
 * successful request. Never a credential or any part of one.
 */
export const GET = apiRoute(async ({ user }) => ({ connectors: await getExternalStatus(user.id) }));
