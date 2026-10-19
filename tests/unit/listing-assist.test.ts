import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { assessDraft, createDraft, draftCsv, draftEditSchema, type DraftSource, type ListingDraftRecord } from "@/lib/listings/drafts";
import { categorySuggestions, EBAY_CONDITIONS, fillItemSpecifics, improveDescription, regenerateTitle, suggestKeywords } from "@/lib/listings/assist";

/** Listing system (Checkpoint H): REGENERATE TITLE / IMPROVE DESCRIPTION / FILL ITEM SPECIFICS / keywords — facts only. */

const source: DraftSource = {
  productId: "11111111-1111-4111-8111-111111111111",
  url: "https://www.amazon.co.uk/dp/B0STATUS41",
  reference: "B0STATUS41",
  supplier: "www.amazon.co.uk",
  provenance: "browser_observed",
  observedAt: new Date().toISOString(),
  facts: {
    title: "STATUS 4 Way Socket Extension Lead 1m White 4WS1M20",
    brand: "STATUS",
    model: "4WS1M20",
    mpn: "4WS1M20",
    gtin: "5012345678900",
    category: "Extension Leads",
    colour: "White",
    size: "1m",
    material: null,
    specs: { "Number of sockets": "4", "Cable length": "1m" },
    features: ["4 UK sockets", "13A fused plug", "1 metre cable"],
    source: "browser_observed",
  },
  supplierPrice: 6.5,
  supplierShipping: 0,
  stock: "in_stock",
  currency: "GBP",
  market: null,
  imageUrl: null,
  isDemo: false,
};
const unavailable: DraftSource = { ...source, provenance: "unavailable", facts: { ...source.facts, title: "", brand: null, model: null, mpn: null, gtin: null, colour: null, size: null, features: [], specs: {} } };
const edit = () => createDraft(source, { postageCostPerOrder: 1.2, otherCostsPerOrder: 0 });
const own = `${source.facts.title} ${source.facts.features.join(" ")} ${Object.values(source.facts.specs).join(" ")}`.toLowerCase();

describe("listing assistant", () => {
  it("drafts from before Checkpoint H still parse (new fields default)", () => {
    const { keywords, shippingService, returnsPolicy, ...old } = edit();
    void keywords; void shippingService; void returnsPolicy;
    const parsed = draftEditSchema.parse(old);
    expect(parsed.keywords).toEqual([]);
    expect(parsed.shippingService).toBe("");
    expect(parsed.returnsPolicy).toBe("");
  });

  it("REGENERATE TITLE cycles through distinct fact-based options within 80 characters", () => {
    const e = edit();
    const first = regenerateTitle(source, e.title)!;
    expect(first.title).not.toBe(e.title);
    expect(first.of).toBeGreaterThan(1);
    const seen = new Set([e.title.toLowerCase()]);
    let t = first;
    for (let i = 0; i < first.of; i++) {
      expect(t.title.length).toBeLessThanOrEqual(80);
      expect(t.title).toMatch(/STATUS/i);
      seen.add(t.title.toLowerCase());
      t = regenerateTitle(source, t.title)!;
    }
    expect(seen.size).toBe(first.of);
    expect(regenerateTitle(unavailable, "")).toBeNull();
  });

  it("IMPROVE DESCRIPTION uses the facts and the seller's own details, never placeholders or guesses", () => {
    const bare = improveDescription(source, edit());
    expect(bare.changed).toBe(true);
    expect(bare.description).not.toMatch(/\[/);
    expect(bare.description).toMatch(/STATUS/);
    expect(bare.toConfirm).toEqual(["Condition", "Dispatch time", "Postage service", "Returns policy"]);
    expect(bare.description).not.toMatch(/Condition:|Dispatch:/);
    const full = improveDescription(source, { ...edit(), condition: "New", handlingDays: 1, shippingService: "Royal Mail Tracked 48", postageCharged: 0, returnsPolicy: "30 days" });
    expect(full.toConfirm).toEqual([]);
    expect(full.description).toMatch(/Condition: New/);
    expect(full.description).toMatch(/within 1 working day/);
    expect(full.description).toMatch(/Royal Mail Tracked 48 \(free postage\)/);
    // the approval checks find nothing invented in it
    const a = assessDraft(source, { ...edit(), description: full.description, category: "Extension Leads", condition: "New", quantity: 3, handlingDays: 1 }, DEFAULT_SETTINGS.fees);
    expect(a.blocks.filter((b) => /claim|measurement|placeholder/i.test(b))).toEqual([]);
    expect(improveDescription(unavailable, { ...edit(), description: "mine" })).toEqual(expect.objectContaining({ changed: false, description: "mine" }));
  });

  it("FILL ITEM SPECIFICS adds only stated facts and never overwrites the seller's values", () => {
    const e = { ...edit(), itemSpecifics: { Colour: "Bright white" } };
    const f = fillItemSpecifics(source, e);
    expect(f.itemSpecifics.Colour).toBe("Bright white");
    expect(f.itemSpecifics.Brand).toBe("STATUS");
    expect(f.itemSpecifics.EAN).toBe("5012345678900");
    expect(f.added).not.toContain("Colour");
    // every filled value (each part of a list such as Features) is stated in the product facts
    const corpus = `${own} ${source.facts.gtin} ${source.facts.mpn}`.toLowerCase();
    for (const v of Object.values(f.itemSpecifics)) if (v !== "Bright white") for (const part of v.split(/,\s*/)) expect(corpus).toContain(part.toLowerCase());
    expect(f.itemSpecifics.Material).toBeUndefined();
    expect(fillItemSpecifics(unavailable, edit()).added).toEqual([]);
  });

  it("keywords and categories come from the facts", () => {
    const k = suggestKeywords(source);
    expect(k.map((x) => x.term)).toEqual(expect.arrayContaining(["status", "4ws1m20", "white"]));
    expect(k.every((x) => x.basis === "your facts")).toBe(true); // no competitor titles captured
    expect(new Set(k.map((x) => x.term)).size).toBe(k.length);
    expect(suggestKeywords(unavailable)).toEqual([]);
    expect(categorySuggestions(source)).toContain("Extension Leads");
    expect(EBAY_CONDITIONS).toContain("New");
  });

  it("CSV export carries keywords, postage service and returns", () => {
    const rec: ListingDraftRecord = { id: "d1", source, edit: { ...edit(), keywords: ["status", "extension lead"], shippingService: "Royal Mail 2nd Class", returnsPolicy: "30 days" }, status: "approved", revision: 2, updatedAt: new Date().toISOString() };
    const [head, row] = draftCsv([rec], DEFAULT_SETTINGS.fees).split("\r\n");
    expect(head).toContain('"Keywords","Postage service","Returns policy"');
    expect(row).toContain('"status | extension lead","Royal Mail 2nd Class","30 days"');
  });
});

describe("captured eBay results feed the listing market context", () => {
  it("adds same-product titles once, inside the window, without changing the priced competitor count", async () => {
    const { withCapturedCompetitors } = await import("@/lib/intelligence/context");
    const now = new Date("2026-10-19T12:00:00Z");
    const base = { currency: "GBP", competitorTitles: ["STATUS 4 Way Extension Lead 1m"], competitorAspectKeys: [["Brand"]], medianPrice: 9.99, lowestPrice: 8.5, breakEvenPrice: null, minViablePrice: null, freeShippingPct: null, competitorCount: 1, isDemo: false };
    const at = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
    const rows = [
      { itemId: "1", title: "STATUS 4 Way Socket Extension Lead White 1m", matchClass: "EXACT" as const, observedAt: at(1) },
      { itemId: "1", title: "STATUS 4 Way Socket Extension Lead White 1m", matchClass: "EXACT" as const, observedAt: at(2) },
      { itemId: "2", title: "status 4 way extension lead 1m", matchClass: "STRONG" as const, observedAt: at(3) }, // same text as the API title
      { itemId: "3", title: "Masterplug 4 Socket Lead", matchClass: "WEAK" as const, observedAt: at(1) }, // another product
      { itemId: "4", title: "STATUS 4 Way Lead 2m", matchClass: "EXACT" as const, observedAt: at(200) }, // too old
    ];
    const m = withCapturedCompetitors(base, rows as never, now);
    expect(m.competitorTitles).toEqual(["STATUS 4 Way Extension Lead 1m", "STATUS 4 Way Socket Extension Lead White 1m"]);
    expect(m.competitorCount).toBe(1);
    expect(m.medianPrice).toBe(9.99);
    expect(withCapturedCompetitors(base, [], now)).toBe(base);
  });
});

describe("fill item specifics — blanks", () => {
  it("fills a specific the seller cleared, but never one with a value", () => {
    const f = fillItemSpecifics(source, { ...edit(), itemSpecifics: { Brand: "  ", Colour: "Ivory" } });
    expect(f.itemSpecifics.Brand).toBe("STATUS");
    expect(f.itemSpecifics.Colour).toBe("Ivory");
    expect(f.added).toContain("Brand");
  });
});
