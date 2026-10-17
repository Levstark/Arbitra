import { companionRoute } from "@/lib/api/companion-handler";
import { BROWSER_CAPTURE_VERSION } from "@/lib/companion/contract";
import { ADAPTERS } from "@/lib/companion/adapters";
import { and, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db/client";
import { realEvidence } from "@/lib/data-policy";

/** GET /api/companion/session — lets the extension check its token ("Test connection"). Reveals only a masked email. */
export const GET = companionRoute(async ({ caller }) => {
  const [name, domain] = caller.email.split("@");
  // your own recent products, so a results or listing page can be linked to the right one
  const db = await getDb();
  const products = await db
    .select({ id: schema.products.id, title: schema.products.title })
    .from(schema.products)
    .where(and(eq(schema.products.userId, caller.userId), realEvidence(schema.products.isDemo)))
    .orderBy(desc(schema.products.updatedAt))
    .limit(50);
  return {
    ok: true,
    app: "Arbitra",
    via: caller.via,
    account: `${name.slice(0, 2)}${"•".repeat(Math.max(1, name.length - 2))}@${domain ?? ""}`,
    contractVersion: BROWSER_CAPTURE_VERSION,
    adapters: ADAPTERS.map((a) => ({ id: a.id, label: a.label, version: a.version })),
    products: products.map((p) => ({ id: p.id, title: p.title.slice(0, 120) })),
  };
});
