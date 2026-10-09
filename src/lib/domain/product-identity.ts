import { parseAmazonUrl } from "./amazon-url";
import { sanitizeCaptureUrl } from "@/lib/companion/guard";

/** Public identity only; never fetches a page or uses product titles as identity. */
export function canonicalProductUrl(url: string): string {
  try { return parseAmazonUrl(url).canonicalUrl; } catch { const safe = sanitizeCaptureUrl(url); return safe.ok ? safe.url : ""; }
}
export function productAsin(ref?: string | null, url?: string | null): string | null {
  for (const value of [url, ref]) { if (!value) continue; try { return parseAmazonUrl(value).asin; } catch { /* Generic supplier identity. */ } }
  return null;
}
export function sameProduct(p: { asin?: string | null; sourceProductId: string; sourceUrl: string }, ref: string | null, url: string | null): boolean {
  const asin = productAsin(ref, url);
  if (asin && (p.asin?.toUpperCase() === asin || p.sourceProductId.toUpperCase() === asin || p.sourceProductId.toUpperCase().endsWith(`:${asin}`) || productAsin(null, p.sourceUrl) === asin)) return true;
  if (ref && (p.sourceProductId.toLowerCase() === ref.toLowerCase() || p.sourceProductId.toLowerCase().endsWith(`:${ref.toLowerCase()}`))) return true;
  return Boolean(url && p.sourceUrl && canonicalProductUrl(url) && canonicalProductUrl(url) === canonicalProductUrl(p.sourceUrl));
}
