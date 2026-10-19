import { apiRoute } from "@/lib/api/handler";
import { getActionQueue } from "@/lib/services/actions/action-service";

export const GET = apiRoute(async ({ user }) => getActionQueue(user.id));
