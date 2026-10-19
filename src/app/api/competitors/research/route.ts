import { z } from "zod";
import { apiRoute, readJson } from "@/lib/api/handler";
import { researchCompetitors } from "@/lib/services/competitors/competitor-db-service";

const schema = z.object({
  sellers: z.array(z.string().trim().min(1).max(80)).min(1).max(25),
  periodDays: z.number().int().min(1).max(365).default(30),
  name: z.string().trim().max(120).optional(),
});

/** POST /api/competitors/research — research up to 25 selected competitors from your stored captures and save the session. */
export const POST = apiRoute(async ({ req, user }) => {
  const input = schema.parse(await readJson(req));
  return researchCompetitors(user.id, input.sellers, input.periodDays, { name: input.name });
});
