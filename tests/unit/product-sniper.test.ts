import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { matchProducts } from "@/lib/domain/matcher";
import { calculateProfit } from "@/lib/domain/profit";
import { classifyOffer, latestOffers, offerEconomics, offerFacts, rankOffers, recommendPrice, snipe, subjectFromOffer, subjectFromTarget, type SniperTarget, type SupplierOffer } from "@/lib/supplier/sniper";

const fees = { ...DEFAULT_SETTINGS.fees, postageCostPerOrder: 3.2, otherCostsPerOrder: 0.3 };
const s = { fees, minProfit: 2, minMarginPct: 15 };
const target: SniperTarget = {
  title: "STATUS 4 Way Socket Extension Lead, 1m Cable, White (4WS1M20)", brand: "STATUS", model: "4WS1M20", mpn: null, gtin: "5012345678900",
  colour: "White", size: null, material: null, imageUrl: null, aspects: {}, currency: "GBP", typicalSold: 14.99, typicalSoldIncludesPostage: true, lowestAsking: 13.49, competitors: 9, currentSupplierCost: 6.5,
};
let n = 0;
const offer = (over: Partial<SupplierOffer>): SupplierOffer => ({
  id: `o${++n}`, supplier: "Wholesale Co", title: "STATUS 4 Way Extension Lead 1m White 4WS1M20", url: null, ref: null, brand: "STATUS", model: "4WS1M20", gtin: null, mpn: null, variation: null, imageUrl: null,
  price: 5, postage: 0.99, currency: "GBP", stock: "in_stock", deliveryDaysMax: 3, moq: null, supplierType: null, dropship: null, observedAt: "2026-10-18T10:00:00Z", origin: "import", attributes: {}, ...over,
});
const cls = (o: SupplierOffer) => classifyOffer(matchProducts(subjectFromTarget(target), subjectFromOffer(o)));

describe("identity classes", () => {
  it("IDENTICAL needs a barcode or model match", () => {
    expect(cls(offer({ gtin: "5012345678900" }))).toBe("IDENTICAL");
    expect(cls(offer({}))).toBe("IDENTICAL"); // model match + brand + no differences
  });
  it("a title-only lookalike is never identical", () => {
    const c = cls(offer({ model: null, brand: "STATUS", title: "STATUS 4 Way Extension Lead 1m White" }));
    expect(c).not.toBe("IDENTICAL");
  });
  it("a different pack size is a SUBSTITUTE with the difference listed, never the same product", () => {
    const o = offer({ title: "STATUS 4 Way Extension Lead 1m White 4WS1M20 Pack of 2", variation: "Pack of 2" });
    const m = matchProducts(subjectFromTarget(target), subjectFromOffer(o));
    expect(classifyOffer(m)).not.toBe("IDENTICAL");
    expect(classifyOffer(m)).not.toBe("LIKELY_SAME");
  });
  it("a different model of the same kind is a substitute, not the original", () => {
    expect(cls(offer({ model: "4WS5M20", title: "STATUS 4 Way Extension Lead 5m White 4WS5M20" }))).toBe("SUBSTITUTE");
  });
});

describe("delivered economics", () => {
  it("includes supplier delivery, your postage, other costs and fees", () => {
    const e = offerEconomics({ price: 5, postage: 0.99, currency: "GBP" }, 14.99, "GBP", s);
    const expected = calculateProfit({ supplierPrice: 5, supplierShipping: 0.99, salePrice: 14.99, postageCharged: 0, shippingCost: 3.2, otherCosts: 0.3, fees });
    expect(e).toMatchObject({ deliveredCost: 5.99, profit: expected.profit, marginPct: expected.marginPct, limitations: [] });
    expect(e.profit!).toBeLessThan(calculateProfit({ supplierPrice: 5, salePrice: 14.99, fees }).profit);
  });
  it("unknown supplier delivery or postage setting is never free", () => {
    expect(offerEconomics({ price: 5, postage: null, currency: "GBP" }, 14.99, "GBP", s).profit).toBeNull();
    expect(offerEconomics({ price: 5, postage: 0, currency: "GBP" }, 14.99, "GBP", { ...s, fees: { ...fees, postageCostPerOrder: null } }).profit).toBeNull();
    expect(offerEconomics({ price: 5, postage: 0, currency: "USD" }, 14.99, "GBP", s).deliveredCost).toBeNull();
  });
});

describe("recommended selling price", () => {
  it("undercuts the lowest matched listing by a penny when that's within what buyers paid and above your minimums", () => {
    const r = recommendPrice(target, { price: 3, postage: 0, currency: "GBP" }, s);
    expect(r).toMatchObject({ basis: "competitive", price: 13.48, aboveMarket: false });
    expect(r.floor!).toBeLessThan(13.48);
  });
  it("when undercutting would break your minimums, prices at the minimum and says why", () => {
    const r = recommendPrice(target, { price: 5, postage: 0.99, currency: "GBP" }, s);
    expect(r.basis).toBe("minimums");
    expect(r.price).toBe(r.floor);
    expect(r.price!).toBeGreaterThan(13.48);
    expect(r.price!).toBeLessThanOrEqual(14.99);
    expect(r.explanation).toMatch(/break your minimums/);
  });
  it("never goes below your minimums, and says when the supplier is too expensive to compete", () => {
    const r = recommendPrice(target, { price: 12, postage: 2, currency: "GBP" }, s);
    expect(r.aboveMarket).toBe(true);
    expect(r.price!).toBeGreaterThan(target.typicalSold!);
    expect(r.basis).toBe("minimums");
  });
  it("without sold evidence prices from your minimums only, and without costs gives no price", () => {
    expect(recommendPrice({ ...target, typicalSold: null }, { price: 5, postage: 0.99, currency: "GBP" }, s).basis).toBe("minimums");
    expect(recommendPrice(target, { price: 5, postage: null, currency: "GBP" }, s).price).toBeNull();
  });
});

describe("Supplier Finder + Substitution", () => {
  it("ranks sources by identity, stock, then delivered cost; drops different products; finds cheaper substitutes", () => {
    const offers = [
      offer({ id: "pricey", ref: "W-1", price: 6.2, gtin: "5012345678900" }),
      offer({ id: "cheap-oos", ref: "W-2", price: 4.1, stock: "out_of_stock", gtin: "5012345678900" }),
      offer({ id: "cheap", ref: "D-1", price: 4.6, supplier: "Distributor Ltd", gtin: "5012345678900" }),
      offer({ id: "sub", brand: "Masterplug", model: "SRG4110N", title: "Masterplug 4 Socket Extension Lead 1m White", price: 3.2, postage: 0.5 }),
      offer({ id: "accessory", title: "Replacement fuse for extension lead 13A", brand: null, model: null, price: 0.5 }),
    ];
    const r = snipe(target, offers, s);
    expect(r.sources.map((x) => x.offer.id)).toEqual(["cheap", "pricey", "cheap-oos"]);
    expect(r.best?.offer.id).toBe("cheap");
    expect(r.substitutes.map((x) => x.offer.id)).toContain("sub");
    expect(r.substitutes.find((x) => x.offer.id === "sub")!.saving).toBeGreaterThan(0);
    expect([...r.sources, ...r.substitutes].some((x) => x.offer.id === "accessory")).toBe(false);
    expect(r.recommendation.price).not.toBeNull();
  });
  it("never calls an alternative cheaper when its delivered cost is unknown", () => {
    const r = snipe(target, [offer({ ref: "A", gtin: "5012345678900" }), offer({ id: "nocost", ref: "B", brand: "Masterplug", model: "SRG4110N", title: "Masterplug 4 Socket Extension Lead 1m White", price: 1, postage: null })], s);
    expect(r.substitutes.map((x) => x.offer.id)).not.toContain("nocost");
  });
  it("a list tile without a variation doesn't duplicate the same listing's product page", () => {
    const page = offer({ ref: "B0X", variation: "White", observedAt: "2026-10-01T00:00:00Z" });
    const tile = offer({ ref: "B0X", variation: null, postage: null, observedAt: "2026-10-02T00:00:00Z" });
    expect(latestOffers([page, tile])).toEqual([page]);
  });
  it("attributes neither side states are NOT STATED, never a match", () => {
    const row = rankOffers(target, [offer({ gtin: "5012345678900" })], s)[0].comparison.find((c) => c.key === "material");
    expect(row?.status).toBe("unknown");
  });
  it("keeps only the newest observation of each supplier listing", () => {
    const a = offer({ ref: "SKU1", price: 5, observedAt: "2026-10-01T00:00:00Z" });
    const b = offer({ ref: "SKU1", price: 5.5, observedAt: "2026-10-10T00:00:00Z" });
    expect(latestOffers([a, b]).map((o) => o.price)).toEqual([5.5]);
  });
  it("with no offers says so instead of inventing a supplier", () => {
    const r = snipe(target, [], s);
    expect(r.sources).toEqual([]);
    expect(r.limitations[0]).toMatch(/no supplier offers/i);
  });
  it("reads wholesale facts only when stated", () => {
    expect(offerFacts({ MOQ: "24", GTIN: "5012345678900", "Supplier type": "UK wholesaler", Dropship: "yes" })).toMatchObject({ moq: 24, gtin: "5012345678900", supplierType: "wholesaler", dropship: true });
    expect(offerFacts({})).toMatchObject({ moq: null, gtin: null, supplierType: null, dropship: null });
    expect(rankOffers(target, [offer({ gtin: "5012345678900" })], s)[0].comparison.find((c) => c.key === "gtin")?.status).toBe("match");
  });
});
