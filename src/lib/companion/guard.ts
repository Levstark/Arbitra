/**
 * Browser Companion privacy guard (pure; runs in the extension AND again on the server).
 *
 *  - Sensitive pages (checkout, basket, sign-in, account, orders, payment, addresses) are
 *    refused outright: nothing is captured from them.
 *  - URLs are reduced to a safe canonical form: http(s) only, no credentials, no fragment,
 *    tracking and session parameters removed, private/local hosts rejected.
 *  - Free text loses delivery addresses ("Deliver to …"), postcodes, emails and phone numbers.
 */

const SENSITIVE_PATH = [
  /\/(checkout|cart|basket|bag|payment|payments|wallet|billing|pay)(\/|$|\?)/i,
  /\/gp\/(buy|cart|css|your-account|yourstore|wishlist)\b/i,
  /\/ap\/(signin|register|forgotpassword|cvf|mfa)\b/i,
  /\/(signin|sign-in|login|log-in|logon|register|signup|sign-up|password|reset-password|2fa|mfa)(\/|$|\?)/i,
  /\/(account|my-account|myaccount|your-account|profile|settings|addresses|address-book|order-history|orders|returns|subscriptions)(\/|$|\?)/i,
  /\/mye\//i,
  /eBayISAPI\.dll/i,
  /\/(chk|xo|purchase|buy-now)(\/|$|\?)/i,
];
const SENSITIVE_HOST = [/^(signin|login|accounts?|pay|payments?|checkout|secure|auth)\./i, /^accounts\.google\./i];

export function isSensitivePage(rawUrl: string): { sensitive: boolean; reason: string | null } {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return { sensitive: true, reason: "Not a valid web address" };
  }
  if (SENSITIVE_HOST.some((re) => re.test(u.hostname))) return { sensitive: true, reason: "Sign-in, account and payment pages are never captured" };
  if (SENSITIVE_PATH.some((re) => re.test(u.pathname))) return { sensitive: true, reason: "Checkout, basket, sign-in and account pages are never captured" };
  return { sensitive: false, reason: null };
}

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[?::1\]?$|\[?f[cd][0-9a-f]{2}:)|\.(local|internal|lan|home|corp)$/i;
const PRIVATE_172 = /^172\.(1[6-9]|2\d|3[01])\./;

/** eBay search filters kept on /sch/ pages (query, sold/completed, condition, format, price range, sort, page). */
const EBAY_SEARCH_PARAMS = ["_nkw", "lh_sold", "lh_complete", "lh_itemcondition", "lh_bin", "lh_auction", "lh_prefloc", "_udlo", "_udhi", "_sop", "_pgn", "_ipg", "_sacat", "_ssn", "_sasl"];

/** Amazon search parameters kept on /s pages: the words, department, refinements and page — never crid/qid/ref/sprefix. */
const AMAZON_SEARCH_PARAMS = ["k", "i", "rh", "page", "s"];

/** Query parameters kept per site (everything else — tracking, sessions, tokens — is dropped). */
function keptParams(host: string): string[] {
  if (/(^|\.)trends\.google\./.test(host)) return ["q", "geo", "date", "gprop", "cat"];
  if (/(^|\.)amazon\./.test(host)) return [];
  if (/(^|\.)ebay\./.test(host)) return EBAY_SEARCH_PARAMS;
  return ["id", "pid", "product", "product_id", "productid", "item", "item_id", "sku", "variant", "v", "p", "asin"];
}

export interface SafeUrl {
  ok: true;
  url: string;
  domain: string;
}

export function sanitizeCaptureUrl(raw: string): SafeUrl | { ok: false; reason: string } {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return { ok: false, reason: "Not a valid web address" };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, reason: "Only http(s) pages can be captured" };
  const host = u.hostname.toLowerCase();
  if (!host.includes(".") || PRIVATE_HOST.test(host) || PRIVATE_172.test(host)) return { ok: false, reason: "This is a local address (such as your Arbitra app), so there's nothing to capture here — open an Amazon or eBay page and click the Companion there" };
  const sens = isSensitivePage(u.toString());
  if (sens.sensitive) return { ok: false, reason: sens.reason ?? "Sensitive page" };
  const out = new URL(`${u.protocol}//${host}${u.port ? `:${u.port}` : ""}${u.pathname}`);
  // Amazon product pages → canonical /dp/ASIN (drops ref=…, tag=… and title slugs).
  const asin = /(^|\.)amazon\./.test(host) ? u.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:[/?]|$)/i)?.[1] : null;
  if (asin) out.pathname = `/dp/${asin.toUpperCase()}`;
  // eBay listings → /itm/<item number>
  const itm = /(^|\.)ebay\./.test(host) ? u.pathname.match(/\/itm\/(?:[^/]+\/)?(\d{9,15})(?:[/?]|$)/)?.[1] : null;
  if (itm) out.pathname = `/itm/${itm}`;
  // eBay keeps its filters only on /sch/ result pages; Amazon only on /s search pages (the search, department, refinements, page)
  const keep = /(^|\.)ebay\./.test(host) ? (u.pathname.startsWith("/sch/") ? keptParams(host) : []) : /(^|\.)amazon\./.test(host) ? (u.pathname === "/s" ? AMAZON_SEARCH_PARAMS : []) : keptParams(host);
  for (const [k, v] of u.searchParams) if (keep.includes(k.toLowerCase()) && v.length <= 200) out.searchParams.set(k, v);
  return { ok: true, url: out.toString(), domain: host.replace(/^www\./, "") };
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const UK_POSTCODE = /\b(GIR ?0AA|[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2})\b/gi;
const US_ZIP_IN_ADDRESS = /\b[A-Z]{2}\s\d{5}(-\d{4})?\b/g;
const PHONE = /(?<![\w.])(?:\+|0)\d[\d\s().-]{8,}\d/g;

/** Remove delivery-address fragments, postcodes, emails and phone numbers from captured text. */
export function stripPersonalText(s: string | null | undefined): string | null {
  if (!s) return null;
  let t = s
    // "Deliver to Jane - London W1A 1AA", "Delivering to London W1A 1AA - Update location"
    .replace(/\b(deliver(?:ing)?\s+to|ship(?:ping)?\s+to|send\s+to|delivery\s+address)\b[^.\n|]*/gi, "")
    .replace(/\bupdate location\b/gi, "")
    .replace(EMAIL, "")
    .replace(UK_POSTCODE, "")
    .replace(US_ZIP_IN_ADDRESS, "")
    .replace(PHONE, (m) => (m.replace(/\D/g, "").length >= 10 ? "" : m));
  const changed = t !== s;
  t = t.replace(/\s{2,}/g, " ").replace(/^[\s,.\-–|:]+|[\s,\-–|:]+$/g, "").trim();
  if (changed) t = t.replace(/[\s.]+$/, "");
  return t || null;
}
