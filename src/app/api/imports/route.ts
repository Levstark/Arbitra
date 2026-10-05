import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { beginImport, listImports } from "@/lib/services/ingestion/import-service";

/**
 * Data Inbox imports (Real Data Ingestion).
 * GET  /api/imports            → import history (newest first)
 * POST /api/imports { kind, sourceType, fileName, fileHash, summary } → { importId }
 *
 * Files are parsed and stripped of buyer personal data in the browser; the server re-validates
 * every record (see /api/imports/:id/records) and never receives the original file.
 */
export const GET = apiRoute(async ({ req, user }) => {
  const limit = Number(req.nextUrl.searchParams.get("limit") ?? 50);
  return { imports: await listImports(user.id, Number.isFinite(limit) ? limit : 50) };
});

export const POST = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`import-begin:${user.id}`, 10, 0.2)) throw new AppError("RATE_LIMITED", "Too many imports started — wait a moment and try again.");
  return beginImport(user.id, await readJson(req));
});
