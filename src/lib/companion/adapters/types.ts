import type { AdapterId, CaptureMethod, FieldOrigin, ListingFields, PageType, ProductFields, ResultsFields, ReviewFields, SourceListFields, SupplierFields, TrendFields } from "../contract";
import type { Doc } from "./dom";

export interface AdapterContext {
  /** Sanitised page URL and domain. */
  url: string;
  domain: string;
  now: Date;
  /** Text the user selected on the page before opening the companion (generic capture). */
  selection?: string | null;
  /** Include up to 5 visible review excerpts (opt-in, no reviewer names). */
  includeReviewExcerpts?: boolean;
}

export interface AdapterOutput {
  pageType: PageType;
  pageTitle: string | null;
  product?: Partial<ProductFields> | null;
  listing?: Partial<ListingFields> | null;
  reviews?: Partial<ReviewFields> | null;
  supplier?: Partial<SupplierFields> | null;
  trend?: Partial<TrendFields> | null;
  results?: ResultsFields | null;
  sourceList?: SourceListFields | null;
  fieldOrigins: Record<string, FieldOrigin>;
  /** Extra fields this adapter knows are not on the page (beyond the core-field check). */
  unavailable?: string[];
  notes?: string | null;
  captureMethod?: CaptureMethod;
}

export interface PageAdapter {
  id: AdapterId;
  version: number;
  label: string;
  matches(url: URL): boolean;
  extract(doc: Doc, ctx: AdapterContext): AdapterOutput;
}

/** Everything the companion shows for review before the user sends it (no captureId yet). */
export interface CaptureDraft {
  capturedAt: string;
  captureMethod: CaptureMethod;
  adapter: { id: AdapterId; version: number; label: string };
  pageType: PageType;
  source: { url: string; domain: string; pageTitle: string | null };
  product: Partial<ProductFields> | null;
  listing: Partial<ListingFields> | null;
  reviews: Partial<ReviewFields> | null;
  supplier: Partial<SupplierFields> | null;
  trend: Partial<TrendFields> | null;
  results?: ResultsFields | null;
  sourceList?: SourceListFields | null;
  fieldOrigins: Record<string, FieldOrigin>;
  unavailable: string[];
  confidence: number;
  notes: string | null;
}

export type ExtractResult = { ok: true; draft: CaptureDraft } | { ok: false; blocked: boolean; reason: string };
