import { apiRoute } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { deleteConversation, getConversation } from "@/lib/services/analyst/conversation-service";

/** GET / DELETE one of the signed-in user's analyst conversations (another user's id → 404). */
export const GET = apiRoute<{ id: string }>(async ({ user, params }) => {
  const c = await getConversation(user.id, params.id);
  if (!c) throw new AppError("NOT_FOUND", "Conversation not found.");
  return c;
});

export const DELETE = apiRoute<{ id: string }>(async ({ user, params }) => {
  if (!(await deleteConversation(user.id, params.id))) throw new AppError("NOT_FOUND", "Conversation not found.");
  return { ok: true };
});
