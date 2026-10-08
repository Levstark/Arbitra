import { z } from "zod";
import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { checkOpenAI, openAIStatus, setOpenAIEnabled } from "@/lib/services/analyst/openai";
export const GET = apiRoute(async ({ user }) => ({ openai: await openAIStatus(user.id) }));
export const POST = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`openai-check:${user.id}`, 3, 0.05)) throw new AppError("RATE_LIMITED", "Wait a moment before checking again.");
  const input = z.discriminatedUnion("action", [z.object({ action: z.literal("check") }), z.object({ action: z.literal("enable"), enabled: z.boolean() })]).parse(await readJson(req));
  return { openai: input.action === "check" ? await checkOpenAI(user.id) : await setOpenAIEnabled(user.id, input.enabled) };
});
