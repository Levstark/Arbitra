import "server-only";
import { extractColours, extractMeasurements, extractPack } from "@/lib/domain/attributes";
import { calculateProfit } from "@/lib/domain/profit";
import { AppError } from "@/lib/api/errors";
import { findSupplierMatches } from "./opportunity-service";
import { getUserContext, providersFor } from "./settings-service";

/**
 * Exact Product Match + Alternative Product Finder.
 * Start from an eBay listing, search the supplier catalogue, and split results
 * into identical items (no specification differences) and alternatives (similar
 * items with every difference spelled out). A different item is never presented
 * as identical.
 */

export function parseListingRef(input: string): string {
  const v = input.trim();
  if (/^v1\|\d+\|\d+$/.test(v)) return v;
  const m = v.match(/\/itm\/(?:[^/]+\/)?(\d{9,15})/) ?? v.match(/^(\d{9,15})$/) ?? v.match(/[?&]item=(\d{9,15})/);
  if (m) return `v1|${m[1]}|0`;
  throw new AppError("VALIDATION", "Enter an eBay item URL (…/itm/123456789012) or item number.");
}

export async function exactAndAlternativeMatches(userId: string, ref: string) {
  const ctx = await getUserContext(userId);
  const providers = providersFor(ctx);
  const listingId = parseListingRef(ref);
  const listing = await providers.marketplace.getListing(listingId);
  if (!listing) throw new AppError("PRODUCT_UNAVAILABLE", "That eBay listing couldn't be found — it may have ended.");

  const pack = extractPack(listing.title, listing.aspects);
  const requirements = {
    brand: listing.brand,
    model: listing.mpn,
    colour: extractColours(listing.title, listing.color).join(", ") || null,
    size: extractMeasurements(listing.title).map((m) => m.display).join(", ") || listing.size,
    quantity: pack.explicit ? `${pack.quantity}` : "1 (not stated)",
    gtin: listing.gtin,
    condition: listing.condition,
  };

  if (!providers.source.searchProducts) {
    return {
      supported: false,
      message:
        "Supplier search needs the Amazon Creators API (SearchItems). Connect it in Settings → Data sources, or paste a specific Amazon URL into the Product Analyser.",
      listing,
      requirements,
      exact: [],
      alternatives: [],
      mode: providers.mode,
    };
  }

  const sellPrice = listing.price + (listing.shipping ?? 0);
  const matches = await findSupplierMatches(providers, listing, ctx);
  const withProfit = matches.map((m) => {
    const p = m.price !== null ? calculateProfit({ supplierPrice: m.price, salePrice: sellPrice, fees: ctx.settings.fees }) : null;
    return {
      ...m,
      priceDifference: m.price !== null ? Math.round((sellPrice - m.price) * 100) / 100 : null,
      estimatedProfit: p?.profit ?? null,
      estimatedMarginPct: p?.marginPct ?? null,
    };
  });
  const isExact = (m: (typeof withProfit)[number]) => m.matchScore >= 90 || (m.matchScore >= ctx.settings.competitorMatchThreshold && m.differences.length === 0);
  return {
    supported: true,
    message: null,
    listing,
    requirements,
    sellPrice,
    exact: withProfit.filter(isExact),
    alternatives: withProfit.filter((m) => !isExact(m) && m.matchScore >= 35).slice(0, 10),
    mode: providers.mode,
  };
}
