import type { Currency, MarketplaceCode } from "./types";

/**
 * Amazon product URL parsing.
 *
 * We never fetch the URL itself — we only extract the ASIN and marketplace and
 * then ask an official/licensed provider for the product. That also means this
 * parser is the only thing standing between user input and our providers, so it
 * validates strictly (hostname allow-list, ASIN shape) to avoid SSRF-style abuse.
 */

export interface AmazonMarketplace {
  code: string; // AMAZON_UK
  domain: string; // amazon.co.uk
  country: string; // GB
  currency: Currency;
  ebayMarketplace: MarketplaceCode;
  creatorsMarketplace: string; // value for the Creators API x-marketplace header
  keepaDomainId: number; // Keepa "domain" parameter
  supported: boolean;
}

export const AMAZON_MARKETPLACES: AmazonMarketplace[] = [
  { code: "AMAZON_UK", domain: "amazon.co.uk", country: "GB", currency: "GBP", ebayMarketplace: "EBAY_GB", creatorsMarketplace: "www.amazon.co.uk", keepaDomainId: 2, supported: true },
  { code: "AMAZON_US", domain: "amazon.com", country: "US", currency: "USD", ebayMarketplace: "EBAY_US", creatorsMarketplace: "www.amazon.com", keepaDomainId: 1, supported: true },
  { code: "AMAZON_DE", domain: "amazon.de", country: "DE", currency: "EUR", ebayMarketplace: "EBAY_DE", creatorsMarketplace: "www.amazon.de", keepaDomainId: 3, supported: true },
  { code: "AMAZON_FR", domain: "amazon.fr", country: "FR", currency: "EUR", ebayMarketplace: "EBAY_FR", creatorsMarketplace: "www.amazon.fr", keepaDomainId: 4, supported: true },
  { code: "AMAZON_IT", domain: "amazon.it", country: "IT", currency: "EUR", ebayMarketplace: "EBAY_IT", creatorsMarketplace: "www.amazon.it", keepaDomainId: 8, supported: true },
  { code: "AMAZON_ES", domain: "amazon.es", country: "ES", currency: "EUR", ebayMarketplace: "EBAY_ES", creatorsMarketplace: "www.amazon.es", keepaDomainId: 9, supported: true },
  { code: "AMAZON_CA", domain: "amazon.ca", country: "CA", currency: "CAD", ebayMarketplace: "EBAY_CA", creatorsMarketplace: "www.amazon.ca", keepaDomainId: 6, supported: true },
  { code: "AMAZON_AU", domain: "amazon.com.au", country: "AU", currency: "AUD", ebayMarketplace: "EBAY_AU", creatorsMarketplace: "www.amazon.com.au", keepaDomainId: 13, supported: false },
];

/** Amazon domains we recognise but cannot analyse yet (no matching eBay site configured). */
const RECOGNISED_UNSUPPORTED = [
  "amazon.co.jp",
  "amazon.in",
  "amazon.com.mx",
  "amazon.com.br",
  "amazon.nl",
  "amazon.se",
  "amazon.pl",
  "amazon.com.be",
  "amazon.sg",
  "amazon.ae",
  "amazon.sa",
  "amazon.eg",
  "amazon.com.tr",
  "amazon.ie",
];

const SHORT_LINK_HOSTS = ["amzn.to", "amzn.eu", "a.co", "amzn.com", "amzn.asia"];

export type AmazonUrlErrorCode =
  | "EMPTY"
  | "INVALID_URL"
  | "NOT_AMAZON"
  | "SHORT_LINK"
  | "UNSUPPORTED_MARKETPLACE"
  | "NO_ASIN";

export class AmazonUrlError extends Error {
  constructor(
    public code: AmazonUrlErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AmazonUrlError";
  }
}

export interface ParsedAmazonUrl {
  asin: string;
  marketplace: AmazonMarketplace;
  canonicalUrl: string;
}

const ASIN_RE = /^[A-Z0-9]{10}$/;

/** ASINs are 10 chars; most start with B0, books use ISBN-10 (digits, may end in X). */
export function isValidAsin(value: string): boolean {
  const v = value.toUpperCase();
  if (!ASIN_RE.test(v)) return false;
  if (/^B[0-9A-Z]{9}$/.test(v)) return true;
  return /^[0-9]{9}[0-9X]$/.test(v);
}

const PATH_PATTERNS: RegExp[] = [
  /\/dp\/(?:product\/)?([A-Z0-9]{10})(?:[/?#]|$)/i,
  /\/gp\/product\/(?:glance\/)?([A-Z0-9]{10})(?:[/?#]|$)/i,
  /\/gp\/aw\/d\/([A-Z0-9]{10})(?:[/?#]|$)/i,
  /\/gp\/offer-listing\/([A-Z0-9]{10})(?:[/?#]|$)/i,
  /\/exec\/obidos\/(?:tg\/detail\/-\/|ASIN\/)?([A-Z0-9]{10})(?:[/?#]|$)/i,
  /\/o\/ASIN\/([A-Z0-9]{10})(?:[/?#]|$)/i,
  /\/product-reviews\/([A-Z0-9]{10})(?:[/?#]|$)/i,
];

function matchHost(hostname: string): { domain: string; marketplace?: AmazonMarketplace } | null {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  for (const m of AMAZON_MARKETPLACES) {
    if (host === m.domain || host.endsWith(`.${m.domain}`)) return { domain: m.domain, marketplace: m };
  }
  for (const d of RECOGNISED_UNSUPPORTED) {
    if (host === d || host.endsWith(`.${d}`)) return { domain: d };
  }
  return null;
}

export function getAmazonMarketplace(code: string): AmazonMarketplace | undefined {
  return AMAZON_MARKETPLACES.find((m) => m.code === code);
}

export function getAmazonMarketplaceForEbay(ebay: MarketplaceCode): AmazonMarketplace | undefined {
  return AMAZON_MARKETPLACES.find((m) => m.ebayMarketplace === ebay);
}

/**
 * Parse a pasted Amazon product URL (or a bare ASIN).
 * @param defaultMarketplace used when the user pastes a bare ASIN.
 */
export function parseAmazonUrl(input: string, defaultMarketplace = "AMAZON_UK"): ParsedAmazonUrl {
  const raw = (input ?? "").trim();
  if (!raw) throw new AmazonUrlError("EMPTY", "Paste an Amazon product URL to analyse.");
  if (raw.length > 2048) throw new AmazonUrlError("INVALID_URL", "That URL is too long to be an Amazon product link.");

  // Bare ASIN
  if (isValidAsin(raw)) {
    const marketplace = getAmazonMarketplace(defaultMarketplace) ?? AMAZON_MARKETPLACES[0];
    const asin = raw.toUpperCase();
    return { asin, marketplace, canonicalUrl: `https://www.${marketplace.domain}/dp/${asin}` };
  }

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) && !/^https?:\/\//i.test(raw)) {
    throw new AmazonUrlError("INVALID_URL", "Only http(s) Amazon links are supported.");
  }
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new AmazonUrlError("INVALID_URL", "That doesn't look like a valid URL. Example: https://www.amazon.co.uk/dp/B0XXXXXXXX");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new AmazonUrlError("INVALID_URL", "Only http(s) Amazon links are supported.");
  }
  if (url.username || url.password || url.port) {
    throw new AmazonUrlError("INVALID_URL", "That URL contains credentials or a port, which Amazon product links never do.");
  }

  const host = url.hostname.toLowerCase();
  if (SHORT_LINK_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) {
    throw new AmazonUrlError(
      "SHORT_LINK",
      "Shortened Amazon links (amzn.to, a.co) can't be expanded without visiting Amazon. Open the link in your browser and paste the full product URL instead.",
    );
  }

  const hostMatch = matchHost(host);
  if (!hostMatch) {
    throw new AmazonUrlError("NOT_AMAZON", "This isn't an Amazon link. Paste a product URL such as https://www.amazon.co.uk/dp/B0XXXXXXXX");
  }
  if (!hostMatch.marketplace || !hostMatch.marketplace.supported) {
    const supported = AMAZON_MARKETPLACES.filter((m) => m.supported).map((m) => m.domain).join(", ");
    throw new AmazonUrlError(
      "UNSUPPORTED_MARKETPLACE",
      `${hostMatch.domain} isn't supported yet. Supported Amazon sites: ${supported}.`,
    );
  }

  let asin: string | null = null;
  const path = decodeURIComponent(url.pathname);
  for (const re of PATH_PATTERNS) {
    const m = path.match(re);
    if (m && isValidAsin(m[1])) {
      asin = m[1].toUpperCase();
      break;
    }
  }
  if (!asin) {
    for (const key of ["asin", "ASIN", "pd_rd_i"]) {
      const v = url.searchParams.get(key);
      if (v && isValidAsin(v)) {
        asin = v.toUpperCase();
        break;
      }
    }
  }
  if (!asin) {
    throw new AmazonUrlError(
      "NO_ASIN",
      "Couldn't find a product ID (ASIN) in that link. Use a product page URL containing /dp/ followed by a 10-character code.",
    );
  }

  const marketplace = hostMatch.marketplace;
  return { asin, marketplace, canonicalUrl: `https://www.${marketplace.domain}/dp/${asin}` };
}
