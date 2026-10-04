import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { importSalesCsv } from "@/lib/services/csv-import-service";
import { burstLimit } from "@/lib/security/rate-limit";
import { csvImportSchema } from "@/lib/validation/schemas";

/** POST /api/sales/import — import your own sold data as CSV (item_id, sold_date, quantity…). */
export const POST = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`csv:${user.id}`, 3, 0.02)) throw new AppError("RATE_LIMITED", "Please wait a moment before importing again.");
  const { csv } = csvImportSchema.parse(await readJson(req));
  return importSalesCsv(user.id, csv);
});
