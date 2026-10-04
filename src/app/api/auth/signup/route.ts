import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { signUpLocal } from "@/lib/auth/session";
import { authMode } from "@/lib/env";
import { authSchema } from "@/lib/validation/schemas";

export const POST = apiRoute(
  async ({ req }) => {
    if (authMode() !== "local") throw new AppError("FORBIDDEN", "Sign-up is handled by Supabase Auth in this deployment.");
    const input = authSchema.parse(await readJson(req));
    await signUpLocal(input);
    return { ok: true };
  },
  { auth: false },
);
