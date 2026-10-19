import "server-only";
import { AppError } from "@/lib/api/errors";
import { EBAY_SELL_INVENTORY_SCOPE, NOT_CONNECTED, WRITE_BLOCKER, type WriteConnection, type WriteRequest } from "./ebay-write";

/**
 * The marketplace WRITE provider. READ is separate (public pages, Companion captures, imports and
 * the optional Browse API with an application token). WRITE requires an authorised seller
 * connection that Arbitra does not have, so `status` is NEEDS AUTHORISED EBAY CONNECTION and
 * `send` refuses. When eBay grants developer write access, this is the single place that
 * exchanges the seller's OAuth token and sends the requests built in `ebay-write.ts`.
 */
export interface MarketplaceWriteProvider {
  id: "ebay";
  label: string;
  scope: string;
  status(userId: string): Promise<WriteConnection & { reason: string }>;
  send(userId: string, requests: WriteRequest[]): Promise<never>;
}

export const ebayWriteProvider: MarketplaceWriteProvider = {
  id: "ebay",
  label: "eBay (Inventory API)",
  scope: EBAY_SELL_INVENTORY_SCOPE,
  async status() {
    return { ...NOT_CONNECTED, reason: WRITE_BLOCKER };
  },
  async send() {
    throw new AppError("PROVIDER_NOT_CONFIGURED", WRITE_BLOCKER);
  },
};

export const getWriteStatus = (userId: string) => ebayWriteProvider.status(userId);
