import type { CaptureDraft } from "./adapters/types";
import type { BrowserCaptureInput } from "./contract";
import { BROWSER_CAPTURE_VERSION, completeness, type FieldOrigin } from "./fields";

/**
 * Shared by the extension popup and the Arbitra web forms: apply the user's edits to an adapter
 * draft and produce a contract-v1 payload. Every edited field becomes USER SUPPLIED; clearing
 * a field removes it (it is then listed as unavailable) — nothing is defaulted.
 */

export type Section = "product" | "listing" | "reviews" | "supplier" | "trend";
export type EditValue = string | number | null;

export const NUMERIC_FIELDS = new Set([
  "product.price",
  "product.previousPrice",
  "product.shippingCost",
  "product.starRating",
  "product.reviewCount",
  "product.deliveryDaysMin",
  "product.deliveryDaysMax",
  "listing.price",
  "listing.postage",
  "listing.sellerFeedbackScore",
  "listing.sellerFeedbackPct",
  "listing.soldCount",
  "reviews.averageRating",
  "reviews.reviewCount",
  "supplier.price",
  "supplier.postage",
  "supplier.deliveryDaysMax",
]);
const INTEGER_FIELDS = new Set(["product.reviewCount", "product.deliveryDaysMin", "product.deliveryDaysMax", "listing.sellerFeedbackScore", "listing.soldCount", "reviews.reviewCount", "supplier.deliveryDaysMax"]);

export function parseEdit(path: string, raw: EditValue): string | number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (!NUMERIC_FIELDS.has(path)) return s;
  const m = s.replace(/[£$€\s]/g, "").replace(/,(?=\d{3}\b)/g, "").replace(",", ".").match(/^-?\d+(\.\d+)?$/);
  if (!m) return null;
  const n = Number(m[0]);
  if (!Number.isFinite(n) || n < 0) return null;
  return INTEGER_FIELDS.has(path) ? Math.round(n) : Math.round(n * 100) / 100;
}

/** Apply edits ({"product.price": "22.99"}) to a draft, marking edited fields USER SUPPLIED. */
export function applyEdits(draft: CaptureDraft, edits: Record<string, EditValue>): CaptureDraft {
  const next: CaptureDraft = JSON.parse(JSON.stringify(draft));
  for (const [path, raw] of Object.entries(edits)) {
    const [section, field] = path.split(".") as [Section, string];
    if (!["product", "listing", "reviews", "supplier", "trend"].includes(section) || !field) continue;
    const value = parseEdit(path, raw);
    const obj = ((next[section] as Record<string, unknown> | null) ?? {}) as Record<string, unknown>;
    if (value === null) {
      delete obj[field];
      delete next.fieldOrigins[path];
    } else {
      obj[field] = field === "currency" && typeof value === "string" ? value.toUpperCase().slice(0, 3) : value;
      next.fieldOrigins[path] = "user_supplied";
    }
    (next as unknown as Record<string, unknown>)[section] = Object.keys(obj).length ? obj : null;
  }
  return next;
}

export function newCaptureId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Build the payload sent to POST /api/companion/capture. */
export function buildPayload(draft: CaptureDraft, opts: { captureId?: string; productId?: string | null; createProduct?: boolean; addToWatchlist?: boolean; notes?: string | null } = {}): BrowserCaptureInput {
  const sections = { product: draft.product, listing: draft.listing, reviews: draft.reviews, supplier: draft.supplier, trend: draft.trend, results: draft.results ?? null, sourceList: draft.sourceList ?? null } as Parameters<typeof completeness>[0];
  const c = completeness(sections, draft.pageType);
  const origins: Record<string, FieldOrigin> = { ...draft.fieldOrigins };
  return {
    contractVersion: BROWSER_CAPTURE_VERSION,
    userInitiated: true,
    captureId: opts.captureId ?? newCaptureId(),
    capturedAt: draft.capturedAt,
    captureMethod: draft.captureMethod,
    adapter: { id: draft.adapter.id, version: draft.adapter.version },
    pageType: draft.pageType,
    source: draft.source,
    product: draft.product as BrowserCaptureInput["product"],
    listing: draft.listing as BrowserCaptureInput["listing"],
    reviews: draft.reviews as BrowserCaptureInput["reviews"],
    supplier: draft.supplier as BrowserCaptureInput["supplier"],
    trend: draft.trend as BrowserCaptureInput["trend"],
    results: (draft.results ?? null) as BrowserCaptureInput["results"],
    sourceList: (draft.sourceList ?? null) as BrowserCaptureInput["sourceList"],
    fieldOrigins: origins,
    unavailable: [...new Set([...c.missing, ...draft.unavailable.filter((p) => !(p in origins))])],
    confidence: c.confidence,
    notes: opts.notes ?? draft.notes,
    options: { productId: opts.productId ?? null, createProduct: opts.createProduct ?? true, addToWatchlist: opts.addToWatchlist ?? false },
  };
}

/** "2026-01-04,35" lines (Google Trends CSV rows) → trend values. */
export function parseTrendValues(text: string): Array<{ date: string; value: number | null }> {
  const out: Array<{ date: string; value: number | null }> = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.trim().match(/^([0-9]{4}-[0-9]{2}(?:-[0-9]{2})?)[,;\t]\s*(<1|\d{1,3})\s*$/);
    if (!m) continue;
    const v = m[2] === "<1" ? null : Math.min(100, Number(m[2]));
    out.push({ date: m[1].length === 7 ? `${m[1]}-01` : m[1], value: v });
  }
  return out.slice(0, 500);
}
