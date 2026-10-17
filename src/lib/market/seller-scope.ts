/**
 * Seller scope of a public eBay search page (pure, no imports — the Companion bundles it too).
 *
 * `_ssn=<username>` (and `_sasl=<a,b>`) limit an eBay search to named sellers. Such a page is
 * evidence about THOSE SELLERS, never a sample of a product's whole market: one seller's listings
 * would read as "1 competitor" and their sales as the market's. So a seller-scoped page is never
 * linked to a product's market evidence, and Seller Intelligence only reads pages whose seller
 * filter is exactly the username asked for (`clockhub_uk` never matches `clockhub_uk2`).
 */

export interface SellerScope {
  /** The page is limited to one or more named sellers. */
  scoped: boolean;
  /** The one seller it is limited to (lower-case), or null when none or several. */
  seller: string | null;
}

const NONE: SellerScope = { scoped: false, seller: null };

export function sellerScopeOf(rawUrl: string | null | undefined): SellerScope {
  let url: URL;
  try {
    url = new URL(rawUrl ?? "");
  } catch {
    return NONE;
  }
  if (!/(^|\.)ebay\.[a-z.]+$/i.test(url.hostname) || !url.pathname.startsWith("/sch/")) return NONE;
  const values = (name: string) =>
    [...url.searchParams]
      .filter(([k]) => k.toLowerCase() === name)
      .flatMap(([, v]) => v.split(","))
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean);
  const sellers = [...new Set([...values("_ssn"), ...values("_sasl")])];
  if (!sellers.length) return NONE;
  return { scoped: true, seller: sellers.length === 1 ? sellers[0] : null };
}

/** True when the page is exactly this seller's search (case-insensitive, never a prefix match). */
export function isSellerPageFor(rawUrl: string | null | undefined, username: string): boolean {
  const s = sellerScopeOf(rawUrl).seller;
  return s !== null && s === username.trim().toLowerCase();
}
