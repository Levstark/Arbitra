import type { AmazonMarketplace } from "@/lib/domain/amazon-url";
import type { Currency, SourceProduct } from "@/lib/domain/types";
import { sourced, unavailable } from "@/lib/domain/types";
import { TtlCache, httpJson } from "../http";
import { ProviderError, type SourceProductProvider } from "../types";

/**
 * Amazon Creators API adapter (successor to PA-API 5, which Amazon deprecated).
 * Docs: https://affiliate-program.amazon.com/creatorsapi/docs/en-us/introduction
 *
 *   Token  (v3.x, Login with Amazon):  POST https://api.amazon.co.uk/auth/o2/token   (EU, version 3.2)
 *                                      {grant_type: client_credentials, client_id, client_secret, scope: "creatorsapi::default"}
 *   Token  (v2.x, Cognito):            POST https://creatorsapi.auth.<region>.amazoncognito.com/oauth2/token (scope "creatorsapi/default")
 *   Items:                             POST https://creatorsapi.amazon/catalog/v1/getItems   (x-marketplace: www.amazon.co.uk)
 *
 * Eligibility: an Amazon Associates account with qualifying sales (Amazon states
 * 10 qualifying sales in the trailing 30 days). Ratings, review counts and
 * Prime/delivery details are not exposed as GetItems resources, so they are
 * reported as "Data unavailable" rather than guessed.
 */

const TOKEN_ENDPOINTS: Record<string, { url: string; scope: string; style: "json" | "form" }> = {
  "3.1": { url: "https://api.amazon.com/auth/o2/token", scope: "creatorsapi::default", style: "json" },
  "3.2": { url: "https://api.amazon.co.uk/auth/o2/token", scope: "creatorsapi::default", style: "json" },
  "3.3": { url: "https://api.amazon.co.jp/auth/o2/token", scope: "creatorsapi::default", style: "json" },
  "2.1": { url: "https://creatorsapi.auth.us-east-1.amazoncognito.com/oauth2/token", scope: "creatorsapi/default", style: "form" },
  "2.2": { url: "https://creatorsapi.auth.eu-south-2.amazoncognito.com/oauth2/token", scope: "creatorsapi/default", style: "form" },
  "2.3": { url: "https://creatorsapi.auth.us-west-2.amazoncognito.com/oauth2/token", scope: "creatorsapi/default", style: "form" },
};

const RESOURCES = [
  "images.primary.large",
  "itemInfo.title",
  "itemInfo.byLineInfo",
  "itemInfo.externalIds",
  "itemInfo.manufactureInfo",
  "itemInfo.classifications",
  "itemInfo.features",
  "itemInfo.productInfo",
  "itemInfo.technicalInfo",
  "offersV2.listings.price",
  "offersV2.listings.availability",
  "offersV2.listings.condition",
  "offersV2.listings.isBuyBoxWinner",
  "offersV2.listings.merchantInfo",
  "browseNodeInfo.browseNodes",
];

export interface CreatorsCredentials {
  credentialId: string;
  credentialSecret: string;
  version: string; // e.g. "3.2"
  partnerTag: string;
}

type Dict = Record<string, unknown>;
const get = (o: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((acc, k) => (acc && typeof acc === "object" ? (acc as Dict)[k] : undefined), o);
const display = (o: unknown, path: string): string | null => {
  const v = get(o, path);
  if (typeof v === "string") return v;
  const d = get(v, "displayValue");
  return typeof d === "string" ? d : typeof d === "number" ? String(d) : null;
};

let token: { value: string; expiresAt: number; key: string } | null = null;
const productCache = new TtlCache<SourceProduct>(30 * 60_000);

export class AmazonCreatorsProvider implements SourceProductProvider {
  readonly info;
  constructor(private creds: CreatorsCredentials) {
    this.info = {
      id: "amazon-creators",
      label: "Amazon Creators API",
      source: "amazon_api" as const,
      configured: !!(creds.credentialId && creds.credentialSecret && creds.partnerTag),
      note: "Official Amazon product data for Associates. Ratings/reviews and Prime status are not available from this API.",
    };
  }

  private async accessToken(): Promise<string> {
    const key = `${this.creds.version}:${this.creds.credentialId}`;
    if (token && token.key === key && token.expiresAt > Date.now() + 120_000) return token.value;
    const ep = TOKEN_ENDPOINTS[this.creds.version];
    if (!ep) throw new ProviderError("NOT_CONFIGURED", `Unknown Creators API credential version "${this.creds.version}". Use the version shown in Associates Central (e.g. 3.2 for UK/EU).`, "amazon-creators");
    const res =
      ep.style === "json"
        ? await httpJson<{ access_token: string; expires_in: number }>(ep.url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ grant_type: "client_credentials", client_id: this.creds.credentialId, client_secret: this.creds.credentialSecret, scope: ep.scope }),
            provider: "amazon-creators",
            service: "Amazon Creators API",
          })
        : await httpJson<{ access_token: string; expires_in: number }>(ep.url, {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              Authorization: `Basic ${Buffer.from(`${this.creds.credentialId}:${this.creds.credentialSecret}`).toString("base64")}`,
            },
            body: new URLSearchParams({ grant_type: "client_credentials", scope: ep.scope }).toString(),
            provider: "amazon-creators",
            service: "Amazon Creators API",
          });
    token = { value: res.access_token, expiresAt: Date.now() + (res.expires_in ?? 3600) * 1000, key };
    return token.value;
  }

  private async post(path: string, marketplace: AmazonMarketplace, body: Dict): Promise<Dict> {
    const t = await this.accessToken();
    const auth = this.creds.version.startsWith("2.") ? `Bearer ${t}, Version ${this.creds.version}` : `Bearer ${t}`;
    return httpJson<Dict>(`https://creatorsapi.amazon/catalog/v1/${path}`, {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/json", "x-marketplace": marketplace.creatorsMarketplace },
      body: JSON.stringify({ ...body, marketplace: marketplace.creatorsMarketplace, partnerTag: this.creds.partnerTag, resources: RESOURCES }),
      provider: "amazon-creators",
      service: "Amazon Creators API",
    });
  }

  private toProduct(item: Dict, marketplace: AmazonMarketplace): SourceProduct {
    const now = new Date().toISOString();
    const listings = (get(item, "offersV2.listings") as Dict[] | undefined) ?? [];
    const offer = listings.find((l) => get(l, "isBuyBoxWinner") === true) ?? listings[0];
    const amount = Number(get(offer, "price.money.amount") ?? NaN);
    const currency = (get(offer, "price.money.currency") as Currency) ?? marketplace.currency;
    const availType = String(get(offer, "availability.type") ?? get(offer, "availability.message") ?? "").toLowerCase();
    const availability = !offer
      ? "out_of_stock"
      : availType.includes("out") || availType.includes("unavailable")
        ? "out_of_stock"
        : availType.includes("only") || availType.includes("limited")
          ? "limited"
          : availType
            ? "in_stock"
            : "unknown";
    const eans = (get(item, "itemInfo.externalIds.eans.displayValues") as string[] | undefined) ?? [];
    const upcs = (get(item, "itemInfo.externalIds.upcs.displayValues") as string[] | undefined) ?? [];
    const features = (get(item, "itemInfo.features.displayValues") as string[] | undefined) ?? [];
    const specs: Record<string, string> = {};
    const color = display(item, "itemInfo.productInfo.color");
    const size = display(item, "itemInfo.productInfo.size");
    const unitCount = display(item, "itemInfo.productInfo.unitCount");
    if (color) specs["Colour"] = color;
    if (size) specs["Size"] = size;
    if (unitCount) specs["Number in pack"] = unitCount;
    const model = display(item, "itemInfo.manufactureInfo.model");
    const partNumber = display(item, "itemInfo.manufactureInfo.itemPartNumber");
    const asin = String(get(item, "asin") ?? "");
    const nodes = (get(item, "browseNodeInfo.browseNodes") as Dict[] | undefined) ?? [];
    return {
      sourceMarketplace: marketplace.code,
      sourceProductId: asin,
      asin,
      url: String(get(item, "detailPageURL") ?? `https://www.${marketplace.domain}/dp/${asin}`),
      title: display(item, "itemInfo.title") ?? asin,
      brand: display(item, "itemInfo.byLineInfo.brand") ?? display(item, "itemInfo.byLineInfo.manufacturer"),
      model,
      mpn: partNumber ?? model,
      gtin: eans[0] ?? upcs[0] ?? null,
      category: (nodes[0] && display(nodes[0], "displayName")) ?? display(item, "itemInfo.classifications.productGroup"),
      imageUrl: (get(item, "images.primary.large.url") as string | undefined) ?? null,
      price: Number.isFinite(amount) ? sourced(amount, "amazon_api", { observedAt: now }) : unavailable("No current offer price"),
      shipping: unavailable("Delivery cost not provided by the Creators API"),
      currency,
      prime: unavailable("Prime status not provided by the Creators API"),
      rating: unavailable("Ratings not provided by the Creators API"),
      reviewCount: unavailable("Review counts not provided by the Creators API"),
      availability: sourced(availability as SourceProduct["availability"]["value"], "amazon_api"),
      specs,
      features,
      checkedAt: now,
      source: "amazon_api",
    };
  }

  async getProduct(asin: string, marketplace: AmazonMarketplace): Promise<SourceProduct> {
    const key = `${marketplace.code}:${asin}`;
    const cached = productCache.get(key);
    if (cached) return { ...cached, price: { ...cached.price, source: "cached" } };
    const res = await this.post("getItems", marketplace, { itemIds: [asin], itemIdType: "ASIN", condition: "New" });
    const items = (get(res, "itemResults.items") as Dict[] | undefined) ?? (get(res, "itemsResult.items") as Dict[] | undefined) ?? [];
    if (!items.length) {
      const err = (get(res, "errors") as Dict[] | undefined)?.[0];
      const code = String(err?.code ?? "");
      throw new ProviderError(
        code.includes("NotAccessible") ? "ACCESS_DENIED" : "NOT_FOUND",
        code.includes("NotAccessible")
          ? `This product isn't available through the Creators API (${asin}).`
          : `Amazon couldn't find product ${asin}. It may be unavailable or the link may be wrong.`,
        "amazon-creators",
      );
    }
    const product = this.toProduct(items[0], marketplace);
    productCache.set(key, product);
    return product;
  }

  async searchProducts(query: string, marketplace: AmazonMarketplace, limit = 10): Promise<SourceProduct[]> {
    const res = await this.post("searchItems", marketplace, { keywords: query.slice(0, 200), itemCount: Math.min(10, limit) });
    const items = (get(res, "searchResult.items") as Dict[] | undefined) ?? [];
    return items.map((i) => this.toProduct(i, marketplace));
  }
}
