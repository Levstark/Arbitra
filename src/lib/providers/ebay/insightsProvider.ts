import type { ListingSales, MarketplaceCode, MarketplaceListing, SalesWindow } from "@/lib/domain/types";
import { TtlCache, httpJson } from "../http";
import { ProviderError, type SalesDataProvider } from "../types";
import { EBAY_SCOPES, ebayApiBase, getEbayAppToken, type EbayCredentials } from "./oauth";

/**
 * eBay Marketplace Insights API adapter — OFFICIAL SOLD DATA, LIMITED RELEASE.
 *
 * eBay only grants this API to approved applications. It is disabled unless
 * EBAY_MARKETPLACE_INSIGHTS_ENABLED=true. Endpoint (v1_beta):
 *   GET /buy/marketplace_insights/v1_beta/item_sales/search?q=…&filter=lastSoldDate:[from..to]
 *   scope: https://api.ebay.com/oauth/api_scope/buy.marketplace.insights
 * Each itemSales entry carries itemId, lastSoldDate, lastSoldPrice and
 * totalSoldQuantity for the requested date range (eBay keeps ~90 days).
 *
 * When you receive access, verify field names against the current reference:
 * https://developer.ebay.com/api-docs/buy/marketplace-insights/resources/item_sales/methods/search
 */

interface ItemSale {
  itemId?: string;
  lastSoldDate?: string;
  totalSoldQuantity?: number;
}

const cache = new TtlCache<ItemSale[]>(60 * 60_000, 300);

export class EbayInsightsSalesProvider implements SalesDataProvider {
  readonly info;
  constructor(
    private creds: EbayCredentials,
    private marketplace: MarketplaceCode,
    private enabled: boolean,
  ) {
    this.info = {
      id: "ebay-insights",
      label: "eBay Marketplace Insights API",
      source: "ebay_insights" as const,
      configured: enabled && !!creds.clientId,
      note: enabled
        ? "Official sold data (limited-release API, requires eBay approval)."
        : "Not enabled. Requires eBay to approve your app for the Marketplace Insights API.",
    };
  }

  private async searchWindow(query: string, days: number): Promise<ItemSale[]> {
    const to = new Date();
    const from = new Date(to.getTime() - days * 86_400_000);
    const params = new URLSearchParams({ q: query.slice(0, 100), limit: "200", filter: `lastSoldDate:[${from.toISOString()}..${to.toISOString()}]` });
    const key = `${this.marketplace}:${params.toString().replace(/lastSoldDate[^&]*/, `d${days}`)}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const token = await getEbayAppToken(this.creds, EBAY_SCOPES.insights);
    const res = await httpJson<{ itemSales?: ItemSale[] }>(
      `${ebayApiBase(this.creds.environment)}/buy/marketplace_insights/v1_beta/item_sales/search?${params.toString()}`,
      { headers: { Authorization: `Bearer ${token}`, "X-EBAY-C-MARKETPLACE-ID": this.marketplace }, provider: "ebay-insights", service: "eBay Marketplace Insights" },
    );
    const items = res.itemSales ?? [];
    cache.set(key, items);
    return items;
  }

  async getListingSales(listings: MarketplaceListing[]): Promise<Map<string, ListingSales>> {
    const out = new Map<string, ListingSales>();
    if (!this.info.configured || !listings.length) return out;
    // One search per window using the most common words across the listings' titles.
    const query = commonQuery(listings.map((l) => l.title));
    if (!query) return out;
    const windows: SalesWindow[] = [7, 30, 90];
    const perWindow = new Map<SalesWindow, Map<string, ItemSale>>();
    try {
      for (const w of windows) {
        const items = await this.searchWindow(query, w);
        perWindow.set(w, new Map(items.filter((i) => i.itemId).map((i) => [i.itemId!, i])));
      }
    } catch (err) {
      if (err instanceof ProviderError && (err.code === "ACCESS_DENIED" || err.code === "AUTH_FAILED")) {
        // Not approved for this API — behave as "no data" rather than failing the analysis.
        return out;
      }
      throw err;
    }
    for (const l of listings) {
      const ws: Partial<Record<SalesWindow, number>> = {};
      let last: string | null = null;
      let any = false;
      for (const w of windows) {
        const s = perWindow.get(w)?.get(l.listingId);
        // Only quantities eBay actually reports are used. A listing missing from a window's results is
        // "no data", not zero sales (the keyword query may simply not have covered it).
        if (s && typeof s.totalSoldQuantity === "number" && s.totalSoldQuantity >= 0) {
          any = true;
          ws[w] = s.totalSoldQuantity;
          if (s.lastSoldDate && (!last || s.lastSoldDate > last)) last = s.lastSoldDate;
        }
      }
      if (any) {
        out.set(l.listingId, { listingId: l.listingId, windows: ws, lastSoldAt: last, source: "ebay_insights", confidence: 0.95, method: "insights_api" });
      }
    }
    return out;
  }
}

function commonQuery(titles: string[]): string {
  const counts = new Map<string, number>();
  for (const t of titles) {
    for (const w of new Set(t.toLowerCase().split(/[^a-z0-9.]+/).filter((x) => x.length > 2))) counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, c]) => c >= Math.max(1, Math.ceil(titles.length / 2)))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([w]) => w)
    .join(" ");
}
