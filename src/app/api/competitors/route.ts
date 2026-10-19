import { apiRoute } from "@/lib/api/handler";
import { competitorsCsv, listCompetitors, type CompetitorSort } from "@/lib/services/competitors/competitor-db-service";

const SORTS: CompetitorSort[] = ["sold", "listings", "recent", "price", "products", "name"];

/**
 * GET /api/competitors — one page of your competitor database (sellers seen on the eBay pages you
 * captured). ?period=7|30|90|<1-365> &sort= &page= &search= &minSold= &overlap=1 &format=csv
 */
export const GET = apiRoute(async ({ req, user }) => {
  const p = req.nextUrl.searchParams;
  const sort = SORTS.find((s) => s === p.get("sort")) ?? "sold";
  const csv = p.get("format") === "csv";
  const page = await listCompetitors(user.id, {
    periodDays: Number(p.get("period") ?? 30),
    sort,
    page: csv ? 1 : Number(p.get("page") ?? 1),
    search: p.get("search") ?? undefined,
    minSold: Number(p.get("minSold") ?? 0) || undefined,
    overlapOnly: p.get("overlap") === "1",
  });
  if (!csv) return page;
  return new Response(competitorsCsv(page.rows, page.periodDays), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="arbitra-competitors-${page.periodDays}d.csv"` } });
});
