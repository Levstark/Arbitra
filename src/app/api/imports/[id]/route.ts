import { apiRoute } from "@/lib/api/handler";
import { deleteImport } from "@/lib/services/ingestion/import-service";

/** DELETE /api/imports/:id — remove an import and every record it created (observations keep their history). */
export const DELETE = apiRoute<{ id: string }>(async ({ user, params }) => deleteImport(user.id, params.id));
