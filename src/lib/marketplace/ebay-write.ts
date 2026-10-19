import type { DraftEdit, DraftSource } from "@/lib/listings/drafts";

/**
 * eBay WRITE boundary (Checkpoint I).
 *
 * eBay listing, price and quantity changes need an OAuth user access token from the authorization
 * code grant with the `sell.inventory` scope — i.e. an approved eBay developer application and the
 * seller's explicit consent. Arbitra has neither yet, so the write provider reports
 * NEEDS AUTHORISED EBAY CONNECTION and never sends anything. There is no Seller Hub automation,
 * no stealth browser and no claimed success: the fallbacks are EXPORT READY drafts and the action
 * queue's copy-ready instructions.
 *
 * The request builders below are the contract the connected provider will send, following eBay's
 * Inventory API (developer.ebay.com/develop/api/sell/inventory_api):
 *   PUT  {api}/sell/inventory/v1/inventory_item/{sku}         createOrReplaceInventoryItem
 *   POST {api}/sell/inventory/v1/offer                        createOffer
 *   POST {api}/sell/inventory/v1/offer/{offerId}/publish      publishOffer
 *   POST {api}/sell/inventory/v1/bulk_update_price_quantity   bulkUpdatePriceQuantity (≤25 SKUs)
 * They are pure and unit-tested; they are not called without an authorised connection.
 */

export const EBAY_SELL_INVENTORY_SCOPE = "https://api.ebay.com/oauth/api_scope/sell.inventory";
export const INVENTORY_BASE = "/sell/inventory/v1";
export const BULK_LIMIT = 25;

export type WriteState = "NEEDS AUTHORISED EBAY CONNECTION" | "CONNECTED";

export interface WriteConnection {
  state: WriteState;
  /** Business policies and location the seller chose when connecting (all required by eBay to publish). */
  marketplaceId?: string;
  fulfillmentPolicyId?: string | null;
  paymentPolicyId?: string | null;
  returnPolicyId?: string | null;
  merchantLocationKey?: string | null;
}

export const NOT_CONNECTED: WriteConnection = { state: "NEEDS AUTHORISED EBAY CONNECTION" };

export const WRITE_BLOCKER =
  "Publishing and price/quantity updates from Arbitra need an authorised eBay seller connection (eBay developer write access plus your OAuth consent for the sell.inventory scope). It isn't available yet, so Arbitra prepares the change and you apply it in Seller Hub. Nothing is ever reported as published or updated unless eBay confirms it.";

/** eBay Inventory API condition values for the conditions offered in the draft editor. */
const CONDITION_ENUM: Record<string, string> = {
  new: "NEW",
  "new other (see details)": "NEW_OTHER",
  "new with defects": "NEW_WITH_DEFECTS",
  "manufacturer refurbished": "CERTIFIED_REFURBISHED",
  "seller refurbished": "SELLER_REFURBISHED",
  "for parts or not working": "FOR_PARTS_OR_NOT_WORKING",
};

/** Null for a condition eBay needs graded more precisely (e.g. plain "Used") — never guessed. */
export function ebayCondition(condition: string): string | null {
  return CONDITION_ENUM[condition.trim().toLowerCase()] ?? null;
}

export interface WriteRequest {
  method: "PUT" | "POST";
  path: string;
  body: unknown;
}

const money = (n: number, currency: string) => ({ value: n.toFixed(2), currency });

export function inventoryItemRequest(edit: DraftEdit, source: DraftSource): WriteRequest {
  const aspects = Object.fromEntries(Object.entries(edit.itemSpecifics).filter(([, v]) => v.trim()).map(([k, v]) => [k, [v.trim()]]));
  const f = source.facts;
  return {
    method: "PUT",
    path: `${INVENTORY_BASE}/inventory_item/${encodeURIComponent(edit.sku)}`,
    body: {
      availability: { shipToLocationAvailability: { quantity: edit.quantity ?? 0 } },
      condition: ebayCondition(edit.condition),
      product: {
        title: edit.title,
        description: edit.description,
        aspects,
        ...(f.brand ? { brand: f.brand } : {}),
        ...(f.mpn ? { mpn: f.mpn } : {}),
        ...(f.gtin ? { ean: [f.gtin] } : {}),
        // only images whose reuse rights the seller confirmed
        imageUrls: edit.imageRights === "owned_or_licensed" ? edit.imageUrls : [],
      },
    },
  };
}

export function offerRequest(edit: DraftEdit, ctx: { categoryId: string; currency: string; connection: WriteConnection }): WriteRequest {
  return {
    method: "POST",
    path: `${INVENTORY_BASE}/offer`,
    body: {
      sku: edit.sku,
      marketplaceId: ctx.connection.marketplaceId ?? "EBAY_GB",
      format: "FIXED_PRICE",
      availableQuantity: edit.quantity ?? 0,
      categoryId: ctx.categoryId,
      listingDescription: edit.description,
      listingPolicies: { fulfillmentPolicyId: ctx.connection.fulfillmentPolicyId, paymentPolicyId: ctx.connection.paymentPolicyId, returnPolicyId: ctx.connection.returnPolicyId },
      pricingSummary: { price: money(edit.salePrice ?? 0, ctx.currency) },
      merchantLocationKey: ctx.connection.merchantLocationKey,
    },
  };
}

export const publishOfferRequest = (offerId: string): WriteRequest => ({ method: "POST", path: `${INVENTORY_BASE}/offer/${encodeURIComponent(offerId)}/publish`, body: {} });

export interface PriceQuantityUpdate {
  sku: string;
  offerId: string;
  price?: number;
  quantity?: number;
  currency: string;
}

/** bulkUpdatePriceQuantity requests, at most 25 SKUs each. Only the fields being changed are sent. */
export function priceQuantityRequests(updates: PriceQuantityUpdate[]): WriteRequest[] {
  const out: WriteRequest[] = [];
  for (let i = 0; i < updates.length; i += BULK_LIMIT) {
    out.push({
      method: "POST",
      path: `${INVENTORY_BASE}/bulk_update_price_quantity`,
      body: {
        requests: updates.slice(i, i + BULK_LIMIT).map((u) => ({
          sku: u.sku,
          ...(u.quantity !== undefined ? { shipToLocationAvailability: { quantity: u.quantity } } : {}),
          offers: [{ offerId: u.offerId, ...(u.quantity !== undefined ? { availableQuantity: u.quantity } : {}), ...(u.price !== undefined ? { price: money(u.price, u.currency) } : {}) }],
        })),
      },
    });
  }
  return out;
}

export type PublishState = "NEEDS REVIEW" | "EXPORT READY" | "PUBLISH READY";

export interface PublishReadiness {
  state: PublishState;
  /** True while there is no authorised eBay write connection. */
  needsConnection: boolean;
  /** What eBay itself would additionally need to publish this draft from Arbitra. */
  ebayMissing: string[];
  label: string;
}

/**
 * NEEDS REVIEW (blocking checks or not approved) → EXPORT READY (approved, nothing blocking) →
 * PUBLISH READY only with an authorised connection AND every field eBay requires.
 */
export function publishReadiness(input: { status: "draft" | "approved"; blocks: string[]; edit: DraftEdit; connection: WriteConnection; ebayCategoryId?: string | null }): PublishReadiness {
  const { edit, connection } = input;
  const ebayMissing = [
    !edit.sku.trim() ? "SKU" : null,
    !ebayCondition(edit.condition) ? `an eBay condition grade${edit.condition.trim() ? ` ("${edit.condition.trim()}" needs a precise grade)` : ""}` : null,
    !input.ebayCategoryId || !/^\d+$/.test(input.ebayCategoryId) ? "the numeric eBay category ID" : null,
    edit.imageRights !== "owned_or_licensed" || !edit.imageUrls.length ? "at least one photo you have the right to use" : null,
    !connection.fulfillmentPolicyId || !connection.paymentPolicyId || !connection.returnPolicyId ? "your postage, payment and returns business policies" : null,
    !connection.merchantLocationKey ? "your item location" : null,
  ].filter((x): x is string => Boolean(x));
  const needsConnection = connection.state !== "CONNECTED";
  if (input.status !== "approved" || input.blocks.length) return { state: "NEEDS REVIEW", needsConnection, ebayMissing, label: "NEEDS REVIEW" };
  if (needsConnection || ebayMissing.length) return { state: "EXPORT READY", needsConnection, ebayMissing, label: needsConnection ? "EXPORT READY · NEEDS AUTHORISED EBAY CONNECTION" : "EXPORT READY" };
  return { state: "PUBLISH READY", needsConnection, ebayMissing, label: "PUBLISH READY" };
}
