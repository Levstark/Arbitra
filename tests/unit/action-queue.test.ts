import { describe, expect, it } from "vitest";
import { buildActionQueue, decide, fingerprint, queueCounts, type ActionProductInput } from "@/lib/actions/queue";
import { summarise, type Snapshot } from "@/lib/monitoring/engine";
import { BULK_LIMIT, ebayCondition, inventoryItemRequest, NOT_CONNECTED, offerRequest, priceQuantityRequests, publishReadiness, publishOfferRequest, type WriteConnection } from "@/lib/marketplace/ebay-write";
import { createDraft, type DraftSource } from "@/lib/listings/drafts";

/** Checkpoint I: action queue (price / stock / listing / research) and the eBay write boundary. */

const NOW = new Date("2026-10-19T12:00:00Z");
const at = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const fact = <T,>(value: T | null, when: string | null = at(1), source = "Browser Companion") => ({ value, at: when, source, provenance: "DIRECTLY OBSERVED", currency: "GBP" });
function snap(over: Partial<Snapshot> = {}, when = at(1)): Snapshot {
  return {
    version: 1, at: when, currency: "GBP",
    sourcePrice: fact(6.5, when), soldPrice: fact(12.99, when), askingPrice: fact(11.5, when), askingLow: fact(9.99, when), askingHigh: fact(14, when), ownPrice: fact(null, null),
    availability: fact<"IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK" | "UNKNOWN" | "NOT_MEASURED">("IN_STOCK", when),
    profit: 2.1, margin: 16, demand: 60, competition: 8, opportunity: 64, confidence: 70, momentum: 50, verdict: "SELL", minMargin: 15, excludesPostage: false,
    ...over,
  };
}
const product = (over: Partial<ActionProductInput> = {}): ActionProductInput => ({
  productId: "11111111-1111-4111-8111-111111111111", title: "STATUS 4 Way Socket Extension Lead", currency: "GBP",
  monitoring: summarise([snap()], NOW), minViable: 10.234, breakEven: 8.1, netProfit: 2.1, marginPct: 16, missing: [],
  ownListing: { itemId: "1234567890", sku: "B0STATUS41", price: 9.49, quantityAvailable: 5, status: "Active", observedAt: at(2), currency: "GBP" },
  ...over,
});
const queue = (products: ActionProductInput[], extra: Partial<Parameters<typeof buildActionQueue>[0]> = {}) => buildActionQueue({ products, drafts: [], decisions: [], now: NOW, ...extra });

describe("price actions", () => {
  it("a listing below the minimum viable price gets the EXACT proposal, rounded up to the penny", () => {
    const [a] = queue([product()]).filter((x) => x.kind === "price");
    expect(a.label).toBe("PRICE ACTION REQUIRED");
    expect(a.change).toEqual(expect.objectContaining({ field: "price", from: 9.49, to: 10.24 }));
    expect(a.instruction).toMatch(/item 1234567890 \(SKU B0STATUS41\): set the price to £10\.24/);
    expect(a.destructive).toBe(false);
    expect(a.priority).toBe(2);
    // below break-even is urgent
    expect(queue([product({ ownListing: { ...product().ownListing!, price: 7.99 } })]).find((x) => x.kind === "price")!.priority).toBe(1);
  });

  it("no price is ever invented: unknown minimum, no own listing, or an adequate price", () => {
    const flagged = summarise([snap({ profit: -1.2, margin: -5 })], NOW);
    const noMin = queue([product({ monitoring: flagged, minViable: null, missing: ["Your postage cost"] })]).find((x) => x.kind === "price")!;
    expect(noMin.change?.to).toBeNull();
    expect(noMin.evidence.join(" ")).toMatch(/can't be calculated — missing: Your postage cost/);
    const unlisted = queue([product({ monitoring: flagged, ownListing: null })]).find((x) => x.kind === "price")!;
    expect(unlisted.change).toBeNull();
    expect(unlisted.instruction).toMatch(/Don't list below £10\.24/);
    // priced above the minimum and nothing flagged → no action at all
    expect(queue([product({ ownListing: { ...product().ownListing!, price: 12.99 } })]).filter((x) => x.kind === "price")).toEqual([]);
  });
});

describe("stock actions", () => {
  it("supplier OUT OF STOCK with quantity on sale → set quantity 0, destructive, needs confirmation", () => {
    const m = summarise([snap({ availability: fact("OUT_OF_STOCK") })], NOW);
    const a = queue([product({ monitoring: m })]).find((x) => x.kind === "stock")!;
    expect(a.change).toEqual(expect.objectContaining({ field: "quantity", from: 5, to: 0 }));
    expect(a.destructive).toBe(true);
    expect(a.priority).toBe(1);
    expect(decide(a, "approved", false)).toEqual({ ok: false, reason: expect.stringMatching(/confirm/) });
    expect(decide(a, "approved", true)).toEqual({ ok: true });
  });

  it("low stock has no invented quantity; stale stock evidence makes no stock action", () => {
    const low = queue([product({ monitoring: summarise([snap({ availability: fact("LOW_STOCK") })], NOW) })]).find((x) => x.kind === "stock")!;
    expect(low.change?.to).toBeNull();
    const stale = summarise([snap({ availability: fact("OUT_OF_STOCK", at(20)) }, at(20))], NOW);
    expect(queue([product({ monitoring: stale })]).filter((x) => x.kind === "stock")).toEqual([]);
    expect(queue([product({ monitoring: stale })]).some((x) => x.kind === "research")).toBe(true);
  });
});

describe("listing actions, decisions and counts", () => {
  it("approved drafts with no blocking checks are EXPORT READY; others are not", () => {
    const drafts = [
      { id: "d1", title: "Ready", productId: null, status: "approved" as const, blocks: [], updatedAt: at(0) },
      { id: "d2", title: "Draft", productId: null, status: "draft" as const, blocks: [], updatedAt: at(0) },
      { id: "d3", title: "Blocked", productId: null, status: "approved" as const, blocks: ["Confirm the eBay category."], updatedAt: at(0) },
    ];
    const q = queue([], { drafts });
    expect(q.map((a) => a.draftId)).toEqual(["d1"]);
    expect(q[0].label).toBe("EXPORT READY");
    expect(q[0].headline).toMatch(/NEEDS AUTHORISED EBAY CONNECTION/);
  });

  it("a decision applies to one exact proposal; a changed proposal is a new action", () => {
    const [a] = queue([product()]).filter((x) => x.kind === "price");
    const decided = queue([product()], { decisions: [{ actionKey: a.key, state: "approved", decidedAt: at(0) }] }).find((x) => x.kind === "price")!;
    expect(decided.state).toBe("approved");
    const moved = queue([product({ minViable: 11 })], { decisions: [{ actionKey: a.key, state: "dismissed", decidedAt: at(0) }] }).find((x) => x.kind === "price")!;
    expect(moved.key).not.toBe(a.key);
    expect(moved.state).toBe("open");
    expect(fingerprint([1, "a", null])).toBe(fingerprint([1, "a", null]));
    expect(fingerprint([1, "a"])).not.toBe(fingerprint([1, "b"]));
  });

  it("done needs approval first (except research); counts separate to-do from approved", () => {
    const [a] = queue([product()]).filter((x) => x.kind === "price");
    expect(decide(a, "done", false).ok).toBe(false);
    expect(decide({ ...a, state: "approved" }, "done", false).ok).toBe(true);
    const c = queueCounts([a, { ...a, key: "x", state: "approved" }, { ...a, key: "y", state: "dismissed" }]);
    expect(c).toEqual(expect.objectContaining({ open: 1, approved: 1, price: 2 }));
  });
});

const source: DraftSource = {
  productId: null, url: "https://www.amazon.co.uk/dp/B0STATUS41", reference: "B0STATUS41", supplier: "amazon", provenance: "browser_observed", observedAt: at(1),
  facts: { title: "STATUS 4 Way Socket Extension Lead 1m White", brand: "STATUS", model: "4WS1M20", mpn: "4WS1M20", gtin: "5012345678900", category: null, colour: "White", size: "1m", material: null, specs: {}, features: [], source: "browser_observed" },
  supplierPrice: 6.5, supplierShipping: 0, stock: "in_stock", currency: "GBP", market: null, imageUrl: null, isDemo: false,
};

describe("eBay write boundary", () => {
  const edit = { ...createDraft(source), sku: "STATUS-1", quantity: 3, condition: "New", salePrice: 12.99, itemSpecifics: { Brand: "STATUS", Colour: "White", Empty: " " }, imageRights: "owned_or_licensed" as const, imageUrls: ["https://example.com/a.jpg"] };

  it("builds Inventory API requests from the draft only (confirmed images, stated identifiers)", () => {
    const inv = inventoryItemRequest(edit, source);
    expect(inv).toEqual(expect.objectContaining({ method: "PUT", path: "/sell/inventory/v1/inventory_item/STATUS-1" }));
    expect(inv.body).toEqual(expect.objectContaining({ availability: { shipToLocationAvailability: { quantity: 3 } }, condition: "NEW" }));
    expect((inv.body as { product: { aspects: object; ean: string[]; imageUrls: string[] } }).product).toEqual(expect.objectContaining({ aspects: { Brand: ["STATUS"], Colour: ["White"] }, ean: ["5012345678900"], imageUrls: ["https://example.com/a.jpg"] }));
    expect((inventoryItemRequest({ ...edit, imageRights: "unconfirmed" }, source).body as { product: { imageUrls: string[] } }).product.imageUrls).toEqual([]);
    const conn: WriteConnection = { state: "CONNECTED", marketplaceId: "EBAY_GB", fulfillmentPolicyId: "f", paymentPolicyId: "p", returnPolicyId: "r", merchantLocationKey: "home" };
    const offer = offerRequest(edit, { categoryId: "20614", currency: "GBP", connection: conn });
    expect(offer.body).toEqual(expect.objectContaining({ sku: "STATUS-1", format: "FIXED_PRICE", categoryId: "20614", pricingSummary: { price: { value: "12.99", currency: "GBP" } } }));
    expect(publishOfferRequest("abc/1").path).toBe("/sell/inventory/v1/offer/abc%2F1/publish");
  });

  it("price/quantity updates send only changed fields, at most 25 SKUs per request", () => {
    const updates = Array.from({ length: 30 }, (_, i) => ({ sku: `S${i}`, offerId: `O${i}`, currency: "GBP", ...(i % 2 ? { price: 10 + i } : { quantity: 0 }) }));
    const reqs = priceQuantityRequests(updates);
    expect(reqs).toHaveLength(2);
    expect((reqs[0].body as { requests: unknown[] }).requests).toHaveLength(BULK_LIMIT);
    const [first, second] = (reqs[0].body as { requests: Array<Record<string, unknown>> }).requests;
    expect(first).toEqual({ sku: "S0", shipToLocationAvailability: { quantity: 0 }, offers: [{ offerId: "O0", availableQuantity: 0 }] });
    expect(second).toEqual({ sku: "S1", offers: [{ offerId: "O1", price: { value: "11.00", currency: "GBP" } }] });
  });

  it("conditions map to eBay values; an ungraded 'Used' is never guessed", () => {
    expect(ebayCondition("New")).toBe("NEW");
    expect(ebayCondition("For parts or not working")).toBe("FOR_PARTS_OR_NOT_WORKING");
    expect(ebayCondition("Used")).toBeNull();
  });

  it("publish states: NEEDS REVIEW → EXPORT READY (needs connection) → PUBLISH READY only when connected with every eBay field", () => {
    expect(publishReadiness({ status: "draft", blocks: [], edit, connection: NOT_CONNECTED }).state).toBe("NEEDS REVIEW");
    const exp = publishReadiness({ status: "approved", blocks: [], edit, connection: NOT_CONNECTED });
    expect(exp.label).toBe("EXPORT READY · NEEDS AUTHORISED EBAY CONNECTION");
    expect(exp.ebayMissing.join(" ")).toMatch(/category ID.*business policies.*item location/);
    const conn: WriteConnection = { state: "CONNECTED", fulfillmentPolicyId: "f", paymentPolicyId: "p", returnPolicyId: "r", merchantLocationKey: "home" };
    expect(publishReadiness({ status: "approved", blocks: [], edit, connection: conn, ebayCategoryId: "20614" }).state).toBe("PUBLISH READY");
    expect(publishReadiness({ status: "approved", blocks: [], edit: { ...edit, condition: "Used" }, connection: conn, ebayCategoryId: "20614" }).state).toBe("EXPORT READY");
  });
});
