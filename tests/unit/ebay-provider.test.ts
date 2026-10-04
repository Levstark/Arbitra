import { beforeEach, describe, expect, it } from "vitest";
import { EbayProvider, pageParams, resetEbayProviderCaches } from "@/lib/providers/ebay/browseProvider";
import { resetEbayHealth } from "@/lib/providers/ebay/health";
import { resetEbayTokenCache } from "@/lib/providers/ebay/oauth";
import { mapCondition, parseEbayItem, parseShipping, type EbayItemDetail } from "@/lib/providers/ebay/parse";
import { fixture, json, mockFetch, noSleep, SEARCH_PATH, TOKEN_PATH, type RecordedCall } from "../helpers/ebay-mock";

const creds = { clientId: "TestApp-PRD-0000", clientSecret: "PRD-secret-0000", environment: "production" as const };
const token = () => json(fixture("oauth-token.json"));

beforeEach(() => {
  resetEbayTokenCache();
  resetEbayHealth();
  resetEbayProviderCaches();
});

function provider(routes: Parameters<typeof mockFetch>[0], opts: { postcode?: string; environment?: "production" | "sandbox" } = {}) {
  const m = mockFetch({ [TOKEN_PATH]: token, ...routes });
  const p = new EbayProvider({ ...creds, environment: opts.environment ?? "production" }, "EBAY_GB", { deliveryPostcode: opts.postcode, deps: { fetch: m.fetch, sleep: noSleep } });
  return { p, m };
}

describe("EbayProvider — keyword search request", () => {
  it("sends EBAY_GB marketplace headers, UK delivery context and the bearer token", async () => {
    const { p, m } = provider({ [SEARCH_PATH]: () => json(fixture("search-kelvora-clock.json")) }, { postcode: "SW1A 1AA" });
    await p.searchKeyword("Kelvora KX-125A atomic wall clock");
    const call = m.calls.find((c) => c.url.pathname.endsWith("/item_summary/search"))!;
    expect(call.url.origin).toBe("https://api.ebay.com");
    expect(call.headers["x-ebay-c-marketplace-id"]).toBe("EBAY_GB");
    expect(call.headers["x-ebay-c-enduserctx"]).toBe("contextualLocation=country%3DGB%2Czip%3DSW1A%201AA");
    expect(call.headers["accept-language"]).toBe("en-GB");
    expect(call.headers.authorization).toBe("Bearer v^1.1#i^1#test-token-not-real");
  });

  it("builds q, limit and the filter (new, fixed price, delivers to GB, GBP price range, sellers)", async () => {
    const { p, m } = provider({ [SEARCH_PATH]: () => json(fixture("search-kelvora-clock.json")) });
    await p.searchKeyword("Kelvora*clock", { limit: 500, minPrice: 10, maxPrice: 50, sellers: ["clockhub_uk"], domesticOnly: true });
    const q = m.calls.at(-1)!.url.searchParams;
    expect(q.get("q")).toBe("Kelvora clock"); // * isn't allowed by eBay
    expect(q.get("limit")).toBe("200"); // clamped to eBay's maximum
    expect(q.has("gtin")).toBe(false);
    expect(q.get("filter")).toBe(
      "conditions:{NEW},buyingOptions:{FIXED_PRICE},deliveryCountry:GB,price:[10..50],priceCurrency:GBP,sellers:{clockhub_uk},itemLocationCountry:GB",
    );
  });

  it("uses the sandbox host and sandbox item links in sandbox mode", async () => {
    const { p, m } = provider(
      { [SEARCH_PATH]: () => json({ total: 1, itemSummaries: [{ itemId: "v1|110000000001|0", legacyItemId: "110000000001", title: "Sandbox test item", price: { value: "5.00", currency: "GBP" } }] }) },
      { environment: "sandbox" },
    );
    const r = await p.searchKeyword("test");
    expect(m.calls.every((c) => c.url.origin === "https://api.sandbox.ebay.com")).toBe(true);
    expect(r.listings[0].url).toBe("https://sandbox.ebay.com/itm/110000000001");
  });

  it("caches identical searches (no second API call)", async () => {
    const { p, m } = provider({ [SEARCH_PATH]: () => json(fixture("search-kelvora-clock.json")) });
    await p.searchKeyword("Kelvora clock");
    await p.searchKeyword("Kelvora clock");
    expect(m.count("/buy/browse/v1/item_summary/search")).toBe(1);
  });
});

describe("EbayProvider — GTIN search", () => {
  it("searches by barcode without q (eBay forbids combining them)", async () => {
    const { p, m } = provider({ [SEARCH_PATH]: () => json(fixture("search-kelvora-clock.json")) });
    await p.search("ignored keywords", { gtin: "5060-1234-5678-3" });
    const q = m.calls.at(-1)!.url.searchParams;
    expect(q.get("gtin")).toBe("5060123456783");
    expect(q.has("q")).toBe(false);
  });

  it("skips invalid barcodes with a warning instead of calling eBay", async () => {
    const { p, m } = provider({});
    const r = await p.searchByGtin("5060123456789"); // bad check digit
    expect(r.listings).toEqual([]);
    expect(r.warnings[0]).toMatch(/isn't a valid/);
    expect(m.calls).toHaveLength(0);
  });
});

describe("EbayProvider — pagination", () => {
  const TOTAL = 450;
  const page = (call: RecordedCall) => {
    const limit = Number(call.url.searchParams.get("limit"));
    const offset = Number(call.url.searchParams.get("offset") ?? 0);
    const count = Math.max(0, Math.min(limit, TOTAL - offset));
    return json({
      total: TOTAL,
      limit,
      offset,
      next: offset + limit < TOTAL ? `https://api.ebay.com/buy/browse/v1/item_summary/search?offset=${offset + limit}` : undefined,
      itemSummaries: Array.from({ length: count }, (_, i) => ({
        itemId: `v1|2000${offset + i}|0`,
        title: `Test listing ${offset + i}`,
        price: { value: "10.00", currency: "GBP" },
        seller: { username: `seller${(offset + i) % 7}` },
      })),
    });
  };

  it("walks offset pages (multiples of the page size) until the total is reached", async () => {
    const { p, m } = provider({ [SEARCH_PATH]: page });
    const r = await p.searchPages("test", { maxResults: 1000, pageSize: 200 });
    const offsets = m.calls.filter((c) => c.url.pathname.endsWith("/search")).map((c) => c.url.searchParams.get("offset") ?? "0");
    expect(offsets).toEqual(["0", "200", "400"]);
    expect(r.listings).toHaveLength(450);
    expect(r.pagesFetched).toBe(3);
    expect(r.truncated).toBe(false);
  });

  it("stops at maxResults and reports truncation", async () => {
    const { p, m } = provider({ [SEARCH_PATH]: page });
    const r = await p.searchPages("test", { maxResults: 250, pageSize: 100 });
    expect(r.listings).toHaveLength(250);
    expect(r.truncated).toBe(true);
    expect(m.count("/buy/browse/v1/item_summary/search")).toBe(3);
  });

  it("keeps offset a multiple of limit and inside the 10,000-result window", () => {
    expect(pageParams(50, 75)).toEqual({ limit: 50, offset: 50 });
    expect(pageParams(200, 9999)).toEqual({ limit: 200, offset: 9800 });
    expect(pageParams(0, -5)).toEqual({ limit: 1, offset: 0 });
  });
});

describe("EbayProvider — parsing official response fields", () => {
  it("parses summaries: id, title, url, price, postage, condition, category, images, seller", async () => {
    const { p } = provider({ [SEARCH_PATH]: () => json(fixture("search-kelvora-clock.json")) });
    const r = await p.searchKeyword("Kelvora clock");
    const first = r.listings[0];
    expect(first).toMatchObject({
      listingId: "v1|176543210987|0",
      legacyItemId: "176543210987",
      url: "https://www.ebay.co.uk/itm/176543210987",
      price: 34.99,
      shipping: 0,
      currency: "GBP",
      condition: "new",
      conditionLabel: "New",
      categoryId: "79643",
      categoryName: "Wall Clocks",
      itemLocationCountry: "GB",
      source: "ebay_api",
    });
    expect(first.images).toEqual(["https://i.ebayimg.com/images/g/test0001/s-l225.jpg", "https://i.ebayimg.com/images/g/test0001b/s-l225.jpg"]);
    expect(first.seller).toMatchObject({ username: "clockhub_uk", feedbackScore: 15832, feedbackPercentage: 99.6, topRated: true, accountType: "BUSINESS" });
    // summaries carry no lifetime sold counter — it stays unknown, never 0
    expect(first.lifetimeSoldQuantity).toBeNull();
  });

  it("drops items without a price, keeps unknown postage as null, flags variations, passes warnings", async () => {
    const { p } = provider({ [SEARCH_PATH]: () => json(fixture("search-kelvora-clock.json")) });
    const r = await p.searchKeyword("Kelvora clock");
    expect(r.listings).toHaveLength(8); // 9 returned, 1 had no price
    expect(r.listings.find((l) => l.listingId.includes("210993"))).toBeUndefined();
    expect(r.listings.find((l) => l.listingId.includes("210992"))!.shipping).toBeNull(); // CALCULATED, no amount
    expect(r.listings.find((l) => l.listingId.includes("376500000001"))!.multiVariation).toBe(true);
    expect(r.listings.find((l) => l.listingId.includes("210989"))!.condition).toBe("used");
    expect(r.warnings.some((w) => /postal code/.test(w))).toBe(true);
    expect(r.warnings.some((w) => /no usable price/.test(w))).toBe(true);
    expect(r.total).toBe(9);
  });

  it("parses item detail: brand, MPN, all GTINs, aspects, category path, seller userId, lifetime sold", async () => {
    const { p, m } = provider({ "GET /buy/browse/v1/item/*": () => json(fixture("item-kelvora-black.json")) });
    const l = (await p.getListing("v1|176543210987|0"))!;
    expect(m.calls.at(-1)!.url.pathname).toBe("/buy/browse/v1/item/v1%7C176543210987%7C0");
    expect(l).toMatchObject({
      brand: "Kelvora",
      mpn: "KX-125A",
      gtin: "5060123456783",
      color: "Black",
      categoryId: "79643",
      categoryName: "Wall Clocks",
      categoryPath: "Home, Furniture & DIY|Clocks|Wall Clocks",
      lifetimeSoldQuantity: 312,
      availableQuantity: 24,
      shipping: 0, // cheapest stated option
    });
    expect(l.gtins).toEqual(["5060123456783", "05060123456783"]);
    expect(l.aspects["Power Source"]).toBe("Battery");
    expect(l.seller.userId).toBe("u1TestSellerIdClockhub");
    expect(l.images).toHaveLength(3);
  });

  it("returns null (and caches it) for an ended listing", async () => {
    const { p, m } = provider({ "GET /buy/browse/v1/item/*": () => json({ errors: [{ errorId: 11001, message: "The specified item Id was not found." }] }, 404) });
    expect(await p.getListing("v1|1|0")).toBeNull();
    expect(await p.getListing("v1|1|0")).toBeNull();
    expect(m.count("/buy/browse/v1/item/")).toBe(1);
  });

  it("batches item details in groups of 20 (getItems) and skips cached ones", async () => {
    const ids = Array.from({ length: 45 }, (_, i) => `v1|3000${i}|0`);
    const { p, m } = provider({
      "GET /buy/browse/v1/item/": (c) =>
        json({ items: c.url.searchParams.get("item_ids")!.split(",").map((id) => ({ itemId: id, title: `Item ${id}`, price: { value: "1.00", currency: "GBP" } })) }),
    });
    const map = await p.getListings(ids);
    expect(map.size).toBe(45);
    const sizes = m.calls.filter((c) => c.url.pathname === "/buy/browse/v1/item/").map((c) => c.url.searchParams.get("item_ids")!.split(",").length);
    expect(sizes).toEqual([20, 20, 5]);
    await p.getListings(ids.slice(0, 10));
    expect(m.count("/buy/browse/v1/item/")).toBe(3);
  });

  it("refreshes an expired token once on 401 and retries the call", async () => {
    const { p, m } = provider({
      [SEARCH_PATH]: [() => json(fixture("error-invalid-token.json"), 401), () => json(fixture("search-kelvora-clock.json"))],
    });
    const r = await p.searchKeyword("Kelvora clock");
    expect(r.listings.length).toBeGreaterThan(0);
    expect(m.count("/identity")).toBe(2); // original token + refreshed token
  });

  it("surfaces rate limiting as a provider error with a health state", async () => {
    const { p } = provider({ [SEARCH_PATH]: () => json(fixture("error-rate-limit.json"), 429, { "retry-after": "300" }) });
    const err = await p.searchKeyword("Kelvora clock").catch((e) => e);
    expect(err.code).toBe("RATE_LIMITED");
    expect(p.health().status).toBe("rate_limited");
    expect(p.health().callsToday).toBeGreaterThan(0);
  });
});

describe("eBay parsing helpers", () => {
  it("maps eBay condition ids correctly (incl. Like New and Pre-owned Excellent as used)", () => {
    expect(mapCondition("New", "1000")).toBe("new");
    expect(mapCondition("New other (see details)", "1500")).toBe("new");
    expect(mapCondition("Certified - Refurbished", "2000")).toBe("refurbished");
    expect(mapCondition("Seller refurbished", "2500")).toBe("refurbished");
    expect(mapCondition("Like New", "2750")).toBe("used");
    expect(mapCondition("Pre-owned - Excellent", "2990")).toBe("used");
    expect(mapCondition("Used", "3000")).toBe("used");
    expect(mapCondition("For parts or not working", "7000")).toBe("for_parts");
    expect(mapCondition(undefined, undefined)).toBe("unknown");
  });

  it("never invents postage: free only when eBay states 0.00, unknown when calculated without an amount", () => {
    expect(parseShipping(undefined)).toBeNull();
    expect(parseShipping([{ shippingCostType: "CALCULATED" }])).toBeNull();
    expect(parseShipping([{ shippingCostType: "FIXED", shippingCost: { value: "0.00", currency: "GBP" } }])).toBe(0);
    expect(parseShipping([{ shippingCostType: "FIXED", shippingCost: { value: "3.49" } }, { shippingCostType: "FIXED", shippingCost: { value: "1.99" } }])).toBe(1.99);
  });

  it("treats 'Does not apply' identifiers as missing", () => {
    const l = parseEbayItem(
      { itemId: "v1|9|0", title: "Unbranded thing", price: { value: "2.00", currency: "GBP" }, brand: "Unbranded", mpn: "Does not apply", localizedAspects: [{ name: "MPN", value: "Does Not Apply" }] } as EbayItemDetail,
      { marketplace: "EBAY_GB", environment: "production" },
    )!;
    expect(l.brand).toBe("Unbranded"); // kept: the matcher caps unbranded listings vs a branded source
    expect(l.mpn).toBeNull();
    expect(l.seller.username).toBe(""); // no seller returned → empty, not invented
  });
});
