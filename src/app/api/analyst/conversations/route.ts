import { apiRoute } from "@/lib/api/handler";
import { listConversations } from "@/lib/services/analyst/conversation-service";

/** GET /api/analyst/conversations → the signed-in user's analyst conversations (newest first). */
export const GET = apiRoute(async ({ user }) => ({ conversations: await listConversations(user.id) }));
