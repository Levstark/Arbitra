import { companionRoute } from "@/lib/api/companion-handler";
import { BROWSER_CAPTURE_VERSION } from "@/lib/companion/contract";
import { ADAPTERS } from "@/lib/companion/adapters";
import { and, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db/client";
import { AppError } from "@/lib/api/errors";
import { z } from "zod";
import { realEvidence } from "@/lib/data-policy";
import { marketQuery } from "@/lib/market/search-links";

/** GET /api/companion/session — lets the extension check its token ("Test connection"). Reveals only a masked email. */
export const GET = companionRoute(async ({ req, caller }) => {
  const [name, domain] = caller.email.split("@");
  // your own recent products, so a results or listing page can be linked to the right one
  const db = await getDb();
  const products = await db
    .select({ id: schema.products.id, title: schema.products.title, brand: schema.products.brand, model: schema.products.model })
    .from(schema.products)
    .where(and(eq(schema.products.userId, caller.userId), realEvidence(schema.products.isDemo)))
    .orderBy(desc(schema.products.updatedAt))
    .limit(50);
  // A guided link may target an older product outside the recent 50. Never return a
  // cross-account or demo record merely because its ID appears in a public URL fragment.
  const requestedId = req.nextUrl.searchParams.get("productId");
  if (requestedId) {
    const parsed = z.string().uuid().safeParse(requestedId);
    if (!parsed.success) throw new AppError("VALIDATION", "Invalid product research link.");
    if (!products.some((p) => p.id === parsed.data)) {
      const [target] = await db.select({ id: schema.products.id, title: schema.products.title, brand: schema.products.brand, model: schema.products.model }).from(schema.products)
        .where(and(eq(schema.products.id, parsed.data), eq(schema.products.userId, caller.userId), realEvidence(schema.products.isDemo))).limit(1);
      if (target) products.unshift(target);
    }
  }
  return {
    ok: true,
    app: "Arbitra",
    via: caller.via,
    account: `${name.slice(0, 2)}${"•".repeat(Math.max(1, name.length - 2))}@${domain ?? ""}`,
    contractVersion: BROWSER_CAPTURE_VERSION,
    adapters: ADAPTERS.map((a) => ({ id: a.id, label: a.label, version: a.version })),
    // the eBay search Arbitra generates for each product, so a results page opened from it links back
    products: products.map((p) => ({ id: p.id, title: p.title.slice(0, 120), query: marketQuery({ title: p.title, brand: p.brand, model: p.model }) })),
  };
});
