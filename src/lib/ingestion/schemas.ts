import { z } from "zod";
import { redactText } from "./privacy";
import { IMPORT_KINDS, type ImportKind, type NormalizedRecord } from "./types";

/**
 * Server-side re-validation of normalised records. The browser parses files and strips buyer
 * data, but the server never trusts it: every record is validated again here, unknown keys
 * (anything that could carry personal data) are dropped, free text is length-capped and has
 * stray emails / phone numbers redacted, and provenance is rebuilt by the server.
 */

const MAX_PRICE = 100_000;
const text = (max: number) => z.string().trim().max(max).transform((s) => redactText(s));
const optText = (max: number) => text(max).nullable().optional().transform((v) => (v ? v : null));
const price = z.number().finite().min(0).max(MAX_PRICE).nullable().optional().transform((v) => v ?? null);
const signedMoney = z.number().finite().min(-MAX_PRICE).max(MAX_PRICE).nullable().optional().transform((v) => v ?? null);
const count = z.number().int().min(0).max(100_000_000).nullable().optional().transform((v) => v ?? null);
const pctAny = z.number().finite().min(0).max(9999).nullable().optional().transform((v) => v ?? null);
const pct100 = z.number().finite().min(0).max(100).nullable().optional().transform((v) => v ?? null);
const isoDate = z.string().refine((s) => !Number.isNaN(Date.parse(s)), "Invalid date");
const optIsoDate = isoDate.nullable().optional().transform((v) => v ?? null);
const currency = z.string().regex(/^[A-Z]{3}$/);
const dedupe = z.string().min(4).max(80);
const productId = z.string().uuid().nullable().optional().transform((v) => v ?? null);
/** Identifiers (item numbers, SKUs, ASINs) are kept verbatim — never redacted — but can't hold an email address. */
const EMAILISH = /@/;
const optIdent = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => (v && !EMAILISH.test(v) ? v : null));
const ident = (max: number) => z.string().trim().min(1).max(max).refine((v) => !EMAILISH.test(v), "Not a valid identifier");

/** Only the per-row parts of provenance come from the client; the server sets the rest. */
const clientProvenance = z
  .object({
    observedAt: isoDate,
    confidence: z.number().min(0).max(1),
    rawRef: z.object({ row: z.number().int().min(0).nullable() }).nullable().optional(),
  })
  .transform((p) => ({ observedAt: p.observedAt, confidence: p.confidence, row: p.rawRef?.row ?? null }));

const ownSale = z.object({
  kind: z.literal("own_sale"),
  dedupeKey: dedupe,
  itemId: optIdent(40),
  sku: optIdent(80),
  title: text(300).pipe(z.string().min(1)),
  quantity: z.number().int().min(1).max(100_000),
  unitPrice: price,
  postageCharged: price,
  totalPrice: price,
  ebayFees: signedMoney,
  adFees: signedMoney,
  soldViaPromoted: z.boolean().nullable().optional().transform((v) => v ?? null),
  currency,
  saleDate: isoDate,
  variation: optText(200),
  orderRef: optIdent(40),
  dispatchedAt: optIsoDate,
  provenance: clientProvenance,
});

const ownListing = z.object({
  kind: z.literal("own_listing"),
  dedupeKey: dedupe,
  itemId: ident(40),
  sku: optIdent(80),
  title: text(300).pipe(z.string().min(1)),
  price,
  currency,
  quantityAvailable: count,
  quantitySold: count,
  watchers: count,
  status: z.enum(["active", "ended", "unsold"]).nullable().optional().transform((v) => v ?? null),
  startDate: optIsoDate,
  categoryName: optText(200),
  impressions: count,
  pageViews: count,
  clickThroughPct: pct100,
  salesConversionPct: pct100,
  promotedStatus: optText(60),
  periodStart: optIsoDate,
  periodEnd: optIsoDate,
  provenance: clientProvenance,
});

const adStat = z.object({
  kind: z.literal("ad_stat"),
  dedupeKey: dedupe,
  itemId: optIdent(40),
  title: optText(300),
  campaign: optText(200),
  impressions: count,
  clicks: count,
  soldQuantity: count,
  salesAmount: price,
  adFees: price,
  adRatePct: pct100,
  currency,
  periodStart: optIsoDate,
  periodEnd: optIsoDate,
  provenance: clientProvenance,
});

const research = z.object({
  kind: z.literal("product_research"),
  dedupeKey: dedupe,
  query: text(200).pipe(z.string().min(1)),
  marketplace: z.string().max(20),
  periodLabel: optText(60),
  periodDays: z.number().int().min(1).max(3650).nullable().optional().transform((v) => v ?? null),
  avgSoldPrice: price,
  soldPriceMin: price,
  soldPriceMax: price,
  sellThroughPct: pctAny,
  totalSold: count,
  sellerCount: count,
  avgShipping: price,
  freeShippingPct: pct100,
  trend: z.enum(["up", "down", "flat"]).nullable().optional().transform((v) => v ?? null),
  filters: optText(500),
  notes: optText(1000),
  currency,
  productId,
  provenance: clientProvenance,
});

const safeUrl = z
  .string()
  .max(2000)
  .refine((u) => {
    try {
      const p = new URL(u).protocol;
      return p === "https:" || p === "http:";
    } catch {
      return false;
    }
  }, "Only http(s) links are stored");

const supplier = z.object({
  kind: z.literal("supplier_product"),
  dedupeKey: dedupe,
  supplier: text(100).pipe(z.string().min(1)),
  productUrl: safeUrl.nullable().optional().transform((v) => v ?? null),
  supplierRef: optIdent(80),
  title: text(300).pipe(z.string().min(1)),
  price,
  postage: price,
  currency,
  deliveryEstimate: optText(120),
  deliveryDaysMin: z.number().int().min(0).max(365).nullable().optional().transform((v) => v ?? null),
  deliveryDaysMax: z.number().int().min(0).max(365).nullable().optional().transform((v) => v ?? null),
  stockStatus: z.enum(["in_stock", "low_stock", "out_of_stock", "unknown"]),
  variation: optText(200),
  brand: optText(100),
  attributes: z
    .record(z.string().max(60), z.string().max(300))
    .optional()
    .transform((a) => Object.fromEntries(Object.entries(a ?? {}).slice(0, 30).map(([k, v]) => [redactText(k), redactText(v)]))),
  productId,
  provenance: clientProvenance,
});

const trend = z.object({
  kind: z.literal("trend"),
  dedupeKey: dedupe,
  keyword: text(200).pipe(z.string().min(1)),
  geo: optText(40),
  dateFrom: isoDate,
  dateTo: isoDate,
  points: z.array(z.object({ date: isoDate, value: z.number().min(0).max(100).nullable() })).max(2000),
  direction: z.enum(["rising", "falling", "flat", "insufficient"]),
  changePct: z.number().finite().min(-100_000).max(100_000).nullable().optional().transform((v) => v ?? null),
  relatedTerms: z.array(text(120)).max(50).optional().transform((v) => v ?? []),
  productId,
  provenance: clientProvenance,
});

export const RECORD_SCHEMAS = { own_sale: ownSale, own_listing: ownListing, ad_stat: adStat, product_research: research, supplier_product: supplier, trend } as const;

export type ValidatedRecord =
  | z.output<typeof ownSale>
  | z.output<typeof ownListing>
  | z.output<typeof adStat>
  | z.output<typeof research>
  | z.output<typeof supplier>
  | z.output<typeof trend>;

/** Record kinds each import kind may contain. */
export const KINDS_FOR_IMPORT: Record<ImportKind, Array<NormalizedRecord["kind"]>> = {
  seller_hub_orders: ["own_sale", "ad_stat"],
  seller_hub_listings: ["own_listing"],
  seller_hub_traffic: ["own_listing"],
  seller_hub_marketing: ["ad_stat"],
  product_research: ["product_research"],
  supplier_products: ["supplier_product"],
  google_trends: ["trend"],
};

export const importKindSchema = z.enum(IMPORT_KINDS as [ImportKind, ...ImportKind[]]);
export const sourceTypeSchema = z.enum(["csv", "xlsx", "json", "manual", "paste", "clipboard", "companion"]);

export interface RecordValidation {
  valid: ValidatedRecord[];
  rejected: Array<{ index: number; message: string }>;
}

/** Validate records for one import kind; anything else (wrong kind, bad values, future dates) is rejected. */
export function validateRecords(kind: ImportKind, raw: unknown[], now: Date): RecordValidation {
  const allowed = new Set(KINDS_FOR_IMPORT[kind]);
  const valid: ValidatedRecord[] = [];
  const rejected: RecordValidation["rejected"] = [];
  const futureLimit = now.getTime() + 36 * 3_600_000;
  raw.forEach((r, index) => {
    const k = (r as { kind?: unknown })?.kind;
    if (typeof k !== "string" || !allowed.has(k as NormalizedRecord["kind"])) {
      rejected.push({ index, message: `Record type ${String(k)} doesn't belong in this import` });
      return;
    }
    const parsed = RECORD_SCHEMAS[k as keyof typeof RECORD_SCHEMAS].safeParse(r);
    if (!parsed.success) {
      rejected.push({ index, message: parsed.error.issues.slice(0, 2).map((i) => `${i.path.join(".") || "record"}: ${i.message}`).join("; ") });
      return;
    }
    const rec = parsed.data as ValidatedRecord;
    const when = Date.parse(rec.provenance.observedAt);
    const saleWhen = rec.kind === "own_sale" ? Date.parse(rec.saleDate) : when;
    if (when > futureLimit || saleWhen > futureLimit) {
      rejected.push({ index, message: "Date is in the future" });
      return;
    }
    valid.push(rec);
  });
  return { valid, rejected };
}
