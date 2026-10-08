import { apiRoute, readJson } from "@/lib/api/handler";
import { addDrafts, listDrafts, removeDrafts, updateDraft } from "@/lib/services/listings/draft-service";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";

export const GET = apiRoute(async ({ user }) => ({ drafts: await listDrafts(user.id) }));
export const POST = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`drafts:${user.id}`, 6, 0.1)) throw new AppError("RATE_LIMITED", "Wait a moment before adding more drafts.");
  return { drafts: await addDrafts(user.id, await readJson(req)) };
});
export const PUT = apiRoute(async ({ req, user }) => ({ draft: await updateDraft(user.id, await readJson(req)) }));
export const DELETE = apiRoute(async ({ req, user }) => removeDrafts(user.id, await readJson(req)));
