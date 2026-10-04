import type { Currency, ListingCondition, MarketplaceCode, MarketplaceListing } from "@/lib/domain/types";
import { EBAY_MARKETPLACES, ebayEnvironmentConfig, type EbayEnvironment } from "./config";

/**
 * Pure parsers for official eBay Browse API responses (field names from eBay's
 * OpenAPI contract, Browse v1.20.x). Rules:
 *  - a value eBay didn't send stays null; nothing is guessed or defaulted to 0
 *  - an item without an id, title or a numeric price is dropped (it can't be compared)
 *  - free postage is 0 only when eBay states a 0.00 shipping cost; "CALCULATED" with no
 *    amount is unknown (null)
 */

export interface EbayAmount {
  value?: string;
  currency?: string;
  convertedFromValue?: string;
  convertedFromCurrency?: string;
}

export interface EbayImage {
  imageUrl?: string;
}

export interface EbaySeller {
  username?: string;
  feedbackPercentage?: string;
  feedbackScore?: number;
  sellerAccountType?: string;
  userId?: string; // getItem only
}

export interface EbayShippingOption {
  shippingCostType?: string; // FIXED | CALCULATED
  shippingCost?: EbayAmount;
  type?: string;
}

export interface EbayItemSummary {
  itemId?: string;
  legacyItemId?: string;
  title?: string;
  price?: EbayAmount;
  itemWebUrl?: string;
  image?: EbayImage;
  additionalImages?: EbayImage[];
  thumbnailImages?: EbayImage[];
  condition?: string;
  conditionId?: string;
  categories?: Array<{ categoryId?: string; categoryName?: string }>;
  leafCategoryIds?: string[];
  seller?: EbaySeller;
  shippingOptions?: EbayShippingOption[];
  itemLocation?: { country?: string; postalCode?: string; city?: string };
  buyingOptions?: string[];
  epid?: string;
  itemGroupType?: string;
  itemGroupHref?: string;
  itemCreationDate?: string;
  topRatedBuyingExperience?: boolean;
}

export interface EbayItemDetail extends EbayItemSummary {
  brand?: string;
  mpn?: string;
  gtin?: string;
  color?: string;
  size?: string;
  material?: string;
  categoryId?: string;
  categoryPath?: string;
  localizedAspects?: Array<{ name?: string; value?: string; type?: string }>;
  product?: {
    title?: string;
    brand?: string;
    gtins?: string[];
    mpns?: string[];
    aspectGroups?: Array<{ aspects?: Array<{ localizedName?: string; localizedValues?: string[] }> }>;
  };
  estimatedAvailabilities?: Array<{ estimatedSoldQuantity?: number; estimatedAvailableQuantity?: number; estimatedRemainingQuantity?: number }>;
  primaryItemGroup?: { itemGroupId?: string };
  lotSize?: number;
}

const CURRENCIES = new Set<Currency>(["GBP", "USD", "EUR", "CAD", "AUD"]);
// "Unbranded" is kept as a brand value on purpose: the matcher treats an unbranded listing differently
// from one whose brand simply isn't stated.
const NOT_APPLICABLE = /^(does not apply|n\/?a|not applicable|none|-)$/i;

/** eBay condition ids → our coarse condition. https://developer.ebay.com/api-docs/sell/static/metadata/condition-id-values.html */
export function mapCondition(condition?: string, conditionId?: string): ListingCondition {
  const id = Number(conditionId);
  if (Number.isFinite(id) && id > 0) {
    if (id >= 1000 && id < 2000) return "new"; // 1000 New, 1500 New other, 1750 New with defects
    if (id === 2750 || id === 2990) return "used"; // Like New, Pre-owned – Excellent
    if (id >= 2000 && id < 3000) return "refurbished"; // 2000–2500 refurbished grades
    if (id >= 3000 && id < 7000) return "used";
    if (id === 7000) return "for_parts";
  }
  const c = (condition ?? "").toLowerCase();
  if (c.includes("refurb")) return "refurbished";
  if (c.includes("part")) return "for_parts";
  if (c.includes("used") || c.includes("pre-owned") || c.includes("like new")) return "used";
  if (c.includes("new")) return "new";
  return "unknown";
}

export function parseAmount(a?: EbayAmount | null): number | null {
  if (!a || a.value === undefined || a.value === null || a.value === "") return null;
  const n = Number(a.value);
  return Number.isFinite(n) ? n : null;
}

/** Cheapest postage eBay states for the buyer location in X-EBAY-C-ENDUSERCTX; null when unknown. */
export function parseShipping(options?: EbayShippingOption[] | null): number | null {
  if (!options?.length) return null;
  const known = options.map((o) => parseAmount(o.shippingCost)).filter((n): n is number => n !== null && n >= 0);
  return known.length ? Math.min(...known) : null;
}

/** Case-insensitive aspect lookup ("Colour" / "color" / "Main Colour"). */
export function aspectValue(aspects: Record<string, string>, names: string[]): string | null {
  const lower = new Map(Object.entries(aspects).map(([k, v]) => [k.trim().toLowerCase(), v]));
  for (const n of names) {
    const v = lower.get(n.toLowerCase());
    if (v && !NOT_APPLICABLE.test(v.trim())) return v.trim();
  }
  return null;
}

function clean(v?: string | null): string | null {
  const t = v?.trim();
  return t && !NOT_APPLICABLE.test(t) ? t : null;
}

export function digitsOnlyGtin(v?: string | null): string | null {
  const d = (v ?? "").replace(/\D/g, "");
  return d.length >= 8 && d.length <= 14 ? d : null;
}

function aspectsFrom(item: EbayItemDetail): Record<string, string> {
  const aspects: Record<string, string> = {};
  for (const a of item.localizedAspects ?? []) {
    if (!a.name || !a.value) continue;
    aspects[a.name] = aspects[a.name] ? `${aspects[a.name]}, ${a.value}` : a.value;
  }
  for (const g of item.product?.aspectGroups ?? []) {
    for (const a of g.aspects ?? []) {
      if (a.localizedName && a.localizedValues?.length && !(a.localizedName in aspects)) aspects[a.localizedName] = a.localizedValues.join(", ");
    }
  }
  return aspects;
}

export interface ParseContext {
  marketplace: MarketplaceCode;
  environment: EbayEnvironment;
  fetchedAt?: string;
}

/** Parse an ItemSummary (search) or Item (getItem) into a MarketplaceListing. Returns null if unusable. */
export function parseEbayItem(item: EbayItemDetail, ctx: ParseContext): MarketplaceListing | null {
  const price = parseAmount(item.price);
  if (!item.itemId || !item.title || price === null || price < 0) return null;
  const mkt = EBAY_MARKETPLACES[ctx.marketplace];
  const aspects = aspectsFrom(item);
  const currency = item.price?.currency && CURRENCIES.has(item.price.currency as Currency) ? (item.price.currency as Currency) : mkt.currency;
  const legacyItemId = item.legacyItemId ?? item.itemId.split("|")[1] ?? null;
  const web = ebayEnvironmentConfig(ctx.environment).webBase(ctx.marketplace);

  const gtins = [
    ...new Set(
      [item.gtin, ...(item.product?.gtins ?? []), aspectValue(aspects, ["EAN"]), aspectValue(aspects, ["UPC"]), aspectValue(aspects, ["ISBN"]), aspectValue(aspects, ["GTIN"])]
        .map((g) => digitsOnlyGtin(g))
        .filter((g): g is string => !!g),
    ),
  ];
  const mpn = clean(item.mpn) ?? clean(item.product?.mpns?.[0]) ?? aspectValue(aspects, ["MPN", "Manufacturer Part Number"]);
  const images = [...new Set([item.image?.imageUrl, ...(item.additionalImages ?? []).map((i) => i.imageUrl), ...(item.thumbnailImages ?? []).map((i) => i.imageUrl)].filter((u): u is string => !!u))];
  const leafId = item.categoryId ?? item.leafCategoryIds?.[0] ?? item.categories?.[0]?.categoryId ?? null;
  const categoryName =
    item.categories?.find((c) => c.categoryId === leafId)?.categoryName ?? item.categoryPath?.split("|").at(-1)?.trim() ?? item.categories?.[0]?.categoryName ?? null;
  const fb = item.seller?.feedbackPercentage !== undefined ? Number(item.seller.feedbackPercentage) : null;
  const avail = item.estimatedAvailabilities?.[0];

  return {
    marketplace: ctx.marketplace,
    listingId: item.itemId,
    legacyItemId,
    title: item.title.trim(),
    price,
    shipping: parseShipping(item.shippingOptions),
    currency,
    url: item.itemWebUrl ?? (legacyItemId ? `${web}/itm/${legacyItemId}` : ""),
    imageUrl: images[0] ?? null,
    images,
    condition: mapCondition(item.condition, item.conditionId),
    conditionLabel: item.condition ?? null,
    brand: clean(item.brand) ?? clean(item.product?.brand) ?? aspectValue(aspects, ["Brand"]),
    mpn,
    gtin: gtins[0] ?? null,
    gtins,
    color: clean(item.color) ?? aspectValue(aspects, ["Colour", "Color", "Main Colour", "Main Color"]),
    size: clean(item.size) ?? aspectValue(aspects, ["Size"]),
    material: clean(item.material) ?? aspectValue(aspects, ["Material", "Main Material"]),
    aspects,
    categoryId: leafId,
    categoryName,
    categoryPath: item.categoryPath ?? null,
    itemCreationDate: item.itemCreationDate ?? null,
    buyingOptions: item.buyingOptions ?? [],
    itemLocationCountry: item.itemLocation?.country ?? null,
    epid: item.epid ?? null,
    seller: {
      username: item.seller?.username?.trim() ?? "",
      userId: item.seller?.userId ?? null,
      feedbackScore: typeof item.seller?.feedbackScore === "number" ? item.seller.feedbackScore : null,
      feedbackPercentage: fb !== null && Number.isFinite(fb) ? fb : null,
      topRated: typeof item.topRatedBuyingExperience === "boolean" ? item.topRatedBuyingExperience : null,
      accountType: item.seller?.sellerAccountType ?? null,
    },
    // eBay's own lifetime counter (getItem only). Official data, but lifetime — not a period.
    lifetimeSoldQuantity: typeof avail?.estimatedSoldQuantity === "number" ? avail.estimatedSoldQuantity : null,
    availableQuantity: typeof avail?.estimatedAvailableQuantity === "number" ? avail.estimatedAvailableQuantity : null,
    multiVariation: !!item.itemGroupType || !!item.itemGroupHref || !!item.primaryItemGroup,
    source: "ebay_api",
    fetchedAt: ctx.fetchedAt ?? new Date().toISOString(),
  };
}

export interface EbaySearchResponse {
  href?: string;
  total?: number;
  limit?: number;
  offset?: number;
  next?: string;
  prev?: string;
  itemSummaries?: EbayItemSummary[];
  warnings?: Array<{ errorId?: number; message?: string; longMessage?: string }>;
}

export function parseSearchResponse(res: EbaySearchResponse, ctx: ParseContext) {
  const items = res.itemSummaries ?? [];
  const listings = items.map((i) => parseEbayItem(i, ctx)).filter((l): l is MarketplaceListing => l !== null);
  return {
    listings,
    dropped: items.length - listings.length,
    total: typeof res.total === "number" ? res.total : null,
    hasNext: !!res.next,
    warnings: (res.warnings ?? []).map((w) => w.longMessage ?? w.message ?? "").filter(Boolean),
  };
}
