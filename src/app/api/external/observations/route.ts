import { z } from "zod";
import { apiRoute } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { isUuid } from "@/lib/validation/ids";
import { getDb } from "@/lib/db/client";
import { EXTERNAL_PROVIDER_IDS } from "@/lib/external/types";
import { listObservations, ownsProduct } from "@/lib/services/external/observation-service";

/** GET /api/external/observations?productId=&provider= → your stored external observations (newest first). */
export const GET = apiRoute(async ({ req, user }) => {
  const q = z
    .object({ productId: z.string().refine(isUuid, "Expected an id").optional(), provider: z.enum(EXTERNAL_PROVIDER_IDS).optional() })
    .parse(Object.fromEntries(req.nextUrl.searchParams));
  const db = await getDb();
  if (q.productId && !(await ownsProduct(db, user.id, q.productId))) throw new AppError("NOT_FOUND", "Product not found.");
  return { observations: await listObservations(db, user.id, { productId: q.productId, provider: q.provider, limit: 200 }) };
});
