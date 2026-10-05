import { extractCapture } from "@/lib/companion/adapters";

/**
 * Injected into the CURRENT tab only when the user opens the companion (activeTab). It reads
 * the specific product fields the adapter knows about — never form fields, cookies or the
 * whole page — and returns a draft for the user to review. It sends nothing by itself.
 */
declare global {
  interface Window {
    __arbitraCapture?: (opts: { includeReviewExcerpts?: boolean; useSelection?: boolean; forceGeneric?: boolean }) => unknown;
  }
}

window.__arbitraCapture = (opts) => {
  const selection = opts.useSelection ? String(window.getSelection?.() ?? "").slice(0, 1000) : null;
  return extractCapture(document, location.href, { selection, includeReviewExcerpts: Boolean(opts.includeReviewExcerpts), forceGeneric: Boolean(opts.forceGeneric) });
};

export {};
