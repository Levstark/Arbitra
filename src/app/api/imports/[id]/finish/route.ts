import { apiRoute } from "@/lib/api/handler";
import { finishImport } from "@/lib/services/ingestion/import-service";

export const maxDuration = 60;

/** POST /api/imports/:id/finish — close the import and refresh intelligence for affected (non-demo) products. */
export const POST = apiRoute<{ id: string }>(async ({ user, params }) => finishImport(user.id, params.id));
