import { parseAmazonUrl, AmazonUrlError, getAmazonMarketplaceForEbay } from "./amazon-url";
import type { MarketplaceCode } from "./types";
import { sanitizeCaptureUrl } from "@/lib/companion/guard";
import { fnv1a64 } from "@/lib/ingestion/text";

/** Identity only. This parser never fetches pages or follows redirects. */
export function researchReference(raw: string, marketplace: MarketplaceCode) {
  try {
    return { ...parseAmazonUrl(raw), amazon: true };
  } catch (err) {
    if (!(err instanceof AmazonUrlError) || err.code !== "NOT_AMAZON") throw err;
    const safe = sanitizeCaptureUrl(raw);
    if (!safe.ok) throw new AmazonUrlError("INVALID_URL", safe.reason);
    const region = getAmazonMarketplaceForEbay(marketplace);
    if (!region) throw new AmazonUrlError("UNSUPPORTED_MARKETPLACE", "Select a supported research marketplace in Settings.");
    return { asin: `url-${fnv1a64(safe.url)}`, canonicalUrl: safe.url, marketplace: region, amazon: false };
  }
}
