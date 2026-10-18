/**
 * Marketplace image URLs at the size they are shown. Amazon and eBay serve the same picture at
 * many sizes from the same path; a 64px card thumbnail never needs a 1500px original. Other hosts
 * (and anything unrecognised) are returned unchanged — never guessed.
 */

const EBAY_SIZES = [64, 96, 140, 225, 300, 400, 500, 960, 1600];

const AMAZON_HOST = /(^|\.)(media-amazon\.com|images-amazon\.com|ssl-images-amazon\.com)$/i;
const EBAY_HOST = /(^|\.)ebayimg\.com$/i;

/** The URL of the same image at roughly `px` pixels on its longest side (for a 2x screen, pass 2x). */
export function sizedImageUrl(url: string | null | undefined, px: number): string | null {
  if (!url) return null;
  if (url.startsWith("data:")) return url;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return url;
  const size = Math.max(32, Math.min(2000, Math.round(px)));
  if (AMAZON_HOST.test(u.hostname) && /^\/images\/I\//.test(u.pathname)) {
    // /images/I/<id>.<ext> or /images/I/<id>._<directives>_.<ext>
    const m = u.pathname.match(/^(\/images\/I\/[^./]+)(?:\.[^/]*?)?\.(jpe?g|png|webp|gif)$/i);
    if (!m) return url;
    u.pathname = `${m[1]}._AC_SL${size}_.${m[2]}`;
    return u.toString();
  }
  if (EBAY_HOST.test(u.hostname)) {
    const m = u.pathname.match(/^(.*\/)s-l\d+\.(jpe?g|png|webp)$/i);
    if (!m) return url;
    const pick = EBAY_SIZES.find((s) => s >= size) ?? 1600;
    u.pathname = `${m[1]}s-l${pick}.${m[2]}`;
    return u.toString();
  }
  return url;
}
