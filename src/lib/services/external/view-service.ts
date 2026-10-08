import "server-only";
import { realEvidence } from "@/lib/data-policy";
import { and, eq } from "drizzle-orm";
import { schema, getDb, type Db } from "@/lib/db/client";
import type { ExternalEvidenceItem } from "@/lib/external/evidence";
import type { ConnectorStatusView, LiveConnectorId } from "@/lib/external/types";
import { loadExternalBrief } from "./observation-service";
import { externalQueryFor } from "./refresh-service";
import { getExternalStatus } from "./status-service";

export interface ProductExternalView {
  productId: string;
  isDemo: boolean;
  /** The category-level query used for social / news signals. */
  query: string;
  hasBarcode: boolean;
  /** Latest observation per provider + metric for this product, with the previous value (history). */
  items: ExternalEvidenceItem[];
  /** Status of the live connectors (status only — never a key). */
  connectors: ConnectorStatusView[];
}

const PRODUCT_CONNECTORS: LiveConnectorId[] = ["youtube", "gdelt", "companies_house", "fx", "open_food_facts"];

/** What the product page's External intelligence panel shows. Your own data only. */
export async function getProductExternalView(userId: string, productId: string, opts: { db?: Db; now?: Date } = {}): Promise<ProductExternalView | null> {
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  const [p] = await db.select().from(schema.products).where(and(eq(schema.products.id, productId), and(eq(schema.products.userId, userId), realEvidence(schema.products.isDemo)))).limit(1);
  if (!p) return null;
  const [brief, status] = await Promise.all([loadExternalBrief(db, userId, [p.id], now), getExternalStatus(userId, { db, now })]);
  return {
    productId: p.id,
    isDemo: p.isDemo,
    query: externalQueryFor(p),
    hasBarcode: Boolean((p.gtin ?? "").replace(/\D/g, "")),
    items: brief.items.filter((i) => i.productId === p.id),
    connectors: status.filter((c) => (PRODUCT_CONNECTORS as string[]).includes(c.id)),
  };
}
