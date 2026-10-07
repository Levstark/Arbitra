import { z } from "zod";
import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { EXTERNAL_PROVIDER_IDS } from "@/lib/external/types";
import { checkConnection } from "@/lib/services/external/status-service";

/** POST /api/external/check { provider } → that connector's status after a cheap connection check (status only). */
export const POST = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`external-check:${user.id}`, 4, 0.1)) throw new AppError("RATE_LIMITED", "Too many connection checks — wait a moment.");
  const { provider } = z.object({ provider: z.enum(EXTERNAL_PROVIDER_IDS) }).parse(await readJson(req));
  return { connector: await checkConnection(user.id, provider) };
});
