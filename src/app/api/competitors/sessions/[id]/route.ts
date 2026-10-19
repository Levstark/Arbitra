import { apiRoute } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { getResearchSession, sessionCsv } from "@/lib/services/competitors/competitor-db-service";

/** GET /api/competitors/sessions/:id — a saved competitor research session (?format=csv to export). */
export const GET = apiRoute<{ id: string }>(async ({ req, user, params }) => {
  const s = await getResearchSession(user.id, params.id);
  if (!s) throw new AppError("NOT_FOUND", "Research session not found.");
  if (req.nextUrl.searchParams.get("format") !== "csv") return s;
  return new Response(sessionCsv(s.results), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="arbitra-competitor-research.csv"` } });
});
