import { apiRoute } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { getScan } from "@/lib/services/scan-service";

const SORTS = ["opportunity", "sold", "margin", "price", "recent"] as const;

/** GET /api/scans/:id — progress + results (poll while running). */
export const GET = apiRoute<{ id: string }>(async ({ req, user, params }) => {
  const s = req.nextUrl.searchParams.get("sort");
  const sort = (SORTS as readonly string[]).includes(s ?? "") ? (s as (typeof SORTS)[number]) : "opportunity";
  const data = await getScan(user.id, params.id, sort);
  if (!data) throw new AppError("NOT_FOUND", "Scan not found.");
  return data;
});
