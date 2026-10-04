import { apiRoute, readJson } from "@/lib/api/handler";
import { createScan, listScans } from "@/lib/services/scan-service";
import { createScanSchema } from "@/lib/validation/schemas";

/** POST /api/scans — start a background scan (returns immediately). */
export const POST = apiRoute(async ({ req, user }) => {
  const input = createScanSchema.parse(await readJson(req));
  const scan = await createScan(user.id, input.type === "asin_list"
    ? { type: "asin_list", name: input.name, urls: input.urls, filters: input.filters }
    : input.type === "seller"
      ? { type: "seller", name: input.name, seller: input.seller, keyword: input.keyword, maxListings: input.maxListings, filters: input.filters }
      : { type: "discover", name: input.name, keyword: input.keyword, categoryId: input.categoryId, maxListings: input.maxListings, filters: input.filters });
  return { scanId: scan.id, status: scan.status };
});

export const GET = apiRoute(async ({ user }) => ({ scans: await listScans(user.id) }));
