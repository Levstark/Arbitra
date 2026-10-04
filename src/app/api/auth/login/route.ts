import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { signInLocal } from "@/lib/auth/session";
import { authMode } from "@/lib/env";
import { authSchema } from "@/lib/validation/schemas";

export const POST = apiRoute(
  async ({ req }) => {
    if (authMode() !== "local") throw new AppError("FORBIDDEN", "Sign-in is handled by Supabase Auth in this deployment.");
    const input = authSchema.pick({ email: true, password: true }).parse(await readJson(req));
    await signInLocal(input);
    return { ok: true };
  },
  { auth: false },
);
