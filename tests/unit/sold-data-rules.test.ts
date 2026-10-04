import { afterEach, describe, expect, it, vi } from "vitest";
import { salesFromLifetimeAverage, salesFromSnapshots, summarizeSales } from "@/lib/domain/sales";
import { dataKind, SOLD_HISTORY_SOURCES, type ListingSales, type MarketplaceListing } from "@/lib/domain/types";
import { EbayInsightsSalesProvider } from "@/lib/providers/ebay/insightsProvider";
import { resetEbayTokenCache } from "@/lib/providers/ebay/oauth";
import { LifetimeAverageSalesProvider } from "@/lib/providers/salesProvider";
import { fixture, json, mockFetch, TOKEN_PATH } from "../helpers/ebay-mock";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

const listing = (id: string, over: Partial<MarketplaceListing> = {}): MarketplaceListing => ({
  marketplace: "EBAY_GB",
  listingId: id,
  legacyItemId: id.split("|")[1] ?? null,
  title: "Kelvora KX-125A Atomic Wall Clock",
  price: 30,
  shipping: 0,
  currency: "GBP",
  url: "",
  imageUrl: null,
  condition: "new",
  brand: "Kelvora",
  mpn: null,
  gtin: null,
  color: null,
  size: null,
  aspects: {},
  categoryId: null,
  categoryName: null,
  itemCreationDate: null,
  buyingOptions: ["FIXED_PRICE"],
  seller: { username: "s", feedbackScore: null, feedbackPercentage: null, topRated: null, accountType: null },
  lifetimeSoldQuantity: null,
  availableQuantity: null,
  multiVariation: false,
  source: "ebay_api",
  fetchedAt: "2026-10-05T09:00:00.000Z",
  ...over,
});

describe("data kinds shown in the UI", () => {
  it("maps every source to REAL / OBSERVED / ESTIMATED / DEMO / UNAVAILABLE", () => {
    expect(dataKind("ebay_api")).toBe("REAL");
    expect(dataKind("ebay_insights")).toBe("REAL");
    expect(dataKind("csv_import")).toBe("REAL");
    expect(dataKind("observed")).toBe("OBSERVED");
    expect(dataKind("estimated")).toBe("ESTIMATED");
    expect(dataKind("demo")).toBe("DEMO");
    expect(dataKind("unavailable")).toBe("UNAVAILABLE");
    expect(SOLD_HISTORY_SOURCES).toEqual(["ebay_insights", "csv_import"]);
  });
});

describe("never fabricate sold data", () => {
  it("no sold data at all → every window is UNAVAILABLE (null), not zero", () => {
    const s = summarizeSales([]);
    expect(Object.values(s.windows).every((w) => w.value === null && w.source === "unavailable")).toBe(true);
    expect(s.lastSoldAt.value).toBeNull();
    expect(s.daysSinceLastSale.value).toBeNull();
  });

  it("listing summaries without eBay's lifetime counter produce no estimate", async () => {
    const out = await new LifetimeAverageSalesProvider().getListingSales([listing("v1|1|0", { lifetimeSoldQuantity: null, itemCreationDate: "2026-01-01T00:00:00Z" })]);
    expect(out.size).toBe(0);
  });

  it("our own snapshots give OBSERVED period sales but no invented last-sale timestamp", () => {
    const s = salesFromSnapshots(
      "v1|1|0",
      [
        { capturedAt: "2026-10-01T09:00:00Z", soldQuantity: 300 },
        { capturedAt: "2026-10-03T09:00:00Z", soldQuantity: 305 },
        { capturedAt: "2026-10-05T09:00:00Z", soldQuantity: 312 },
      ],
      new Date("2026-10-05T10:00:00Z"),
    )!;
    expect(s.source).toBe("observed");
    expect(s.windows[3]).toBe(12);
    expect(s.lastSoldAt).toBeNull();
    expect(s.note).toMatch(/rose between 2026-10-03 and 2026-10-05/);
  });

  it("a lifetime average is ESTIMATED, has no last-sale date and carries a low confidence", () => {
    const s = salesFromLifetimeAverage("v1|1|0", 300, "2026-04-08T00:00:00Z", new Date("2026-10-05T00:00:00Z"))!;
    expect(s.source).toBe("estimated");
    expect(s.lastSoldAt).toBeNull();
    expect(s.confidence).toBeLessThanOrEqual(0.35);
  });

  it("the last-sale date keeps the source of the record it came from", () => {
    const rows: ListingSales[] = [
      { listingId: "a", windows: { 30: 4 }, lastSoldAt: "2026-10-04T12:00:00Z", source: "csv_import", confidence: 0.85, method: "csv_import" },
      { listingId: "b", windows: { 30: 9 }, lastSoldAt: null, source: "estimated", confidence: 0.3, method: "lifetime_average" },
    ];
    const s = summarizeSales(rows, new Date("2026-10-05T12:00:00Z"));
    expect(s.source).toBe("estimated"); // the aggregate is only as strong as its weakest input
    expect(s.lastSoldAt).toMatchObject({ value: "2026-10-04T12:00:00Z", source: "csv_import" });
    expect(s.daysSinceLastSale.value).toBe(1);
  });

  it("Insights results: a missing quantity or a listing absent from results is 'no data', never 0", async () => {
    resetEbayTokenCache();
    const m = mockFetch({
      [TOKEN_PATH]: () => json(fixture("oauth-token.json")),
      "GET /buy/marketplace_insights/v1_beta/item_sales/search": () =>
        json({ itemSales: [{ itemId: "v1|1|0", totalSoldQuantity: 7, lastSoldDate: "2026-10-04T08:00:00Z" }, { itemId: "v1|2|0" }] }),
    });
    vi.stubGlobal("fetch", m.fetch);
    const p = new EbayInsightsSalesProvider({ clientId: "id", clientSecret: "secret", environment: "production" }, "EBAY_GB", true);
    const out = await p.getListingSales([listing("v1|1|0"), listing("v1|2|0"), listing("v1|3|0")]);
    expect(out.get("v1|1|0")).toMatchObject({ source: "ebay_insights", windows: { 7: 7, 30: 7, 90: 7 }, lastSoldAt: "2026-10-04T08:00:00Z" });
    expect(out.has("v1|2|0")).toBe(false); // returned without a quantity
    expect(out.has("v1|3|0")).toBe(false); // not in the results at all
  });
});

describe("live mode never silently falls back to demo data", () => {
  async function registry(envVars: Record<string, string | undefined>) {
    vi.resetModules();
    for (const [k, v] of Object.entries(envVars)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    return import("@/lib/providers/registry");
  }

  it("uses live eBay when credentials exist, even though demo data is allowed", async () => {
    const r = await registry({ EBAY_CLIENT_ID: "id", EBAY_CLIENT_SECRET: "secret", DATA_MODE: "auto", ALLOW_DEMO_DATA: "true" });
    expect(r.decideMode({}).mode).toBe("live");
  });

  it("DATA_MODE=live without credentials is an error, not demo data", async () => {
    const r = await registry({ EBAY_CLIENT_ID: undefined, EBAY_CLIENT_SECRET: undefined, DATA_MODE: "live", ALLOW_DEMO_DATA: "true" });
    expect(() => r.decideMode({})).toThrow(/eBay API credentials are not configured/);
  });

  it("demo only happens when no credentials exist and demo is allowed — and says so", async () => {
    const r = await registry({ EBAY_CLIENT_ID: undefined, EBAY_CLIENT_SECRET: undefined, DATA_MODE: "auto", ALLOW_DEMO_DATA: "true" });
    expect(r.decideMode({})).toEqual({ mode: "demo", reason: expect.stringMatching(/demo/i) });
  });
});
