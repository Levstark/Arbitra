import { completeness, type PageType } from "../fields";
import { isSensitivePage, sanitizeCaptureUrl } from "../guard";
import { amazonAdapter } from "./amazon";
import { amazonListAdapter } from "./amazon-list";
import type { Doc } from "./dom";
import { ebayListingAdapter, genericAdapter, googleTrendsAdapter } from "./generic";
import { ebaySearchAdapter } from "./ebay-search";
import type { CaptureDraft, ExtractResult, PageAdapter } from "./types";

/** Supported page adapters, most specific first; the generic adapter matches everything else. */
export const ADAPTERS: PageAdapter[] = [amazonAdapter, amazonListAdapter, ebaySearchAdapter, ebayListingAdapter, googleTrendsAdapter, genericAdapter];

export function pickAdapter(rawUrl: string): PageAdapter {
  try {
    const u = new URL(rawUrl);
    return ADAPTERS.find((a) => a.matches(u)) ?? genericAdapter;
  } catch {
    return genericAdapter;
  }
}

const nonEmpty = <T extends object>(o: T | null | undefined): T | null => {
  if (!o) return null;
  const has = Object.values(o).some((v) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && !v.length));
  return has ? o : null;
};

/**
 * Run the right adapter on the page the user is viewing. Sensitive pages (checkout, sign-in,
 * account, basket…) and private addresses are refused before anything is read.
 */
export function extractCapture(doc: Doc, rawUrl: string, opts: { now?: Date; selection?: string | null; includeReviewExcerpts?: boolean; forceGeneric?: boolean } = {}): ExtractResult {
  const sens = isSensitivePage(rawUrl);
  if (sens.sensitive) return { ok: false, blocked: true, reason: sens.reason ?? "This page can't be captured" };
  const safe = sanitizeCaptureUrl(rawUrl);
  if (!safe.ok) return { ok: false, blocked: true, reason: safe.reason };
  const now = opts.now ?? new Date();
  const adapter = opts.forceGeneric ? genericAdapter : pickAdapter(safe.url);
  let out;
  try {
    out = adapter.extract(doc, { url: safe.url, domain: safe.domain, now, selection: opts.selection, includeReviewExcerpts: opts.includeReviewExcerpts });
  } catch (err) {
    return { ok: false, blocked: false, reason: `Couldn't read this page (${err instanceof Error ? err.message : "unknown error"}) — use generic capture and type the values.` };
  }
  const sections = { product: nonEmpty(out.product ?? null), listing: nonEmpty(out.listing ?? null), reviews: nonEmpty(out.reviews ?? null), supplier: nonEmpty(out.supplier ?? null), trend: nonEmpty(out.trend ?? null), results: out.results ?? null, sourceList: out.sourceList ?? null };
  const pageType: PageType = out.pageType;
  const c = completeness(sections as Parameters<typeof completeness>[0], pageType);
  const draft: CaptureDraft = {
    capturedAt: now.toISOString(),
    captureMethod: out.captureMethod ?? "page_adapter",
    adapter: { id: adapter.id, version: adapter.version, label: adapter.label },
    pageType,
    source: { url: safe.url, domain: safe.domain, pageTitle: out.pageTitle },
    ...sections,
    fieldOrigins: out.fieldOrigins,
    unavailable: [...new Set([...c.missing, ...(out.unavailable ?? [])])],
    confidence: c.confidence,
    notes: out.notes ?? null,
  };
  return { ok: true, draft };
}

export { amazonAdapter, amazonListAdapter, ebayListingAdapter, ebaySearchAdapter, genericAdapter, googleTrendsAdapter };
export type { CaptureDraft, ExtractResult, PageAdapter };
