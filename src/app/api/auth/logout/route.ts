import { apiRoute } from "@/lib/api/handler";
import { signOutLocal } from "@/lib/auth/session";
import { authMode } from "@/lib/env";

export const POST = apiRoute(
  async () => {
    if (authMode() === "supabase") {
      const { createSupabaseServerClient } = await import("@/lib/auth/supabase-server");
      await (await createSupabaseServerClient()).auth.signOut();
    } else {
      await signOutLocal();
    }
    return { ok: true };
  },
  { auth: false },
);
