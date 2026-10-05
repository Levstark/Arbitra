import { z } from "zod";

/**
 * Future browser companion — typed ingestion contract (section 14). NOT an extension and NOT a
 * crawler: this only defines what a USER-INITIATED capture looks like, so a future companion
 * (or today's manual capture forms) can send one record at a time to `/api/ingest/capture`.
 *
 * Rules the contract enforces:
 *  - `userInitiated` must be literally `true` — every capture is a deliberate user action;
 *  - one record per request, a small fixed set of capture kinds, a bounded field map;
 *  - no buyer personal data fields exist in any capture kind;
 *  - captures are rate limited per user on the server; there is no batch / background mode.
 */

export const COMPANION_CONTRACT_VERSION = 1 as const;

export const CAPTURE_KINDS = ["product_research", "supplier_products"] as const;
export type CaptureKind = (typeof CAPTURE_KINDS)[number];

/** Canonical field names per capture kind (same names the import templates map to). */
export const CAPTURE_FIELDS: Record<CaptureKind, readonly string[]> = {
  product_research: ["query", "marketplace", "period", "periodDays", "avgSoldPrice", "soldPriceMin", "soldPriceMax", "soldPriceRange", "sellThrough", "totalSold", "sellerCount", "avgShipping", "freeShipping", "trend", "filters", "notes", "capturedAt", "currency"],
  supplier_products: ["supplier", "productUrl", "supplierRef", "title", "price", "postage", "delivery", "stock", "variation", "brand", "capturedAt", "currency", "notes"],
};

const fieldValue = z.union([z.string().max(2000), z.number().finite(), z.null()]);

export const captureRequestSchema = z
  .object({
    contractVersion: z.literal(COMPANION_CONTRACT_VERSION),
    userInitiated: z.literal(true, { message: "Captures must be started by the user" }),
    kind: z.enum(CAPTURE_KINDS),
    /** manual = Arbitra's capture forms; companion = a future user-initiated browser companion. */
    sourceType: z.enum(["manual", "companion", "paste", "clipboard"]).default("manual"),
    /** Link the capture to one of the user's products. */
    productId: z.string().uuid().nullable().optional(),
    /** Supplier captures with no matching product become a new (non-demo) product when true. */
    createProduct: z.boolean().optional(),
    fields: z.record(z.string().max(40), fieldValue).refine((f) => Object.keys(f).length <= 40, "Too many fields"),
  })
  .superRefine((v, ctx) => {
    const allowed = new Set(CAPTURE_FIELDS[v.kind]);
    const unknown = Object.keys(v.fields).filter((k) => !allowed.has(k));
    if (unknown.length) ctx.addIssue({ code: "custom", path: ["fields"], message: `Unknown field(s) for ${v.kind}: ${unknown.slice(0, 5).join(", ")}` });
  });

export type CaptureRequest = z.output<typeof captureRequestSchema>;

/** Shape a client (form or companion) builds; validated again on the server. */
export function buildCaptureRequest(kind: CaptureKind, fields: Record<string, string | number | null>, opts: { productId?: string | null; createProduct?: boolean; sourceType?: CaptureRequest["sourceType"] } = {}) {
  return {
    contractVersion: COMPANION_CONTRACT_VERSION,
    userInitiated: true as const,
    kind,
    sourceType: opts.sourceType ?? "manual",
    productId: opts.productId ?? null,
    createProduct: opts.createProduct,
    fields: Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null && v !== "")),
  };
}
