import { describe, expect, it } from "vitest";
import { detectProductRisks, type ProductRiskInput } from "@/lib/intelligence/product-risk";
import { marketQuery, ebaySearchLinks } from "@/lib/market/search-links";
import { identifyMatch } from "@/lib/market/identity";
import { extractModelCodes } from "@/lib/domain/attributes";

const STATUS = { title: "STATUS 4 Way Socket Extension Lead, 1m Cable, White (4WS1M20)", brand: "STATUS", model: "4WS1M20", color: "White" };
const risk = (title: string, extra: Partial<ProductRiskInput["facts"]> = {}) => detectProductRisks({ facts: { title, brand: null, category: null, specs: {}, features: [], ...extra } });
const triggers = (title: string, extra: Partial<ProductRiskInput["facts"]> = {}) => risk(title, extra).map((f) => f.trigger);

describe("appliance identity, not related appliance mentions", () => {
  it.each([
    [STATUS.title, false, true],
    ["6 Way Power Strip 2m", false, true],
    ["Electric heater 2000W UK plug", true, false],
    ["Portable Fan Heater 240V", true, false],
    ["Electric Kettle 1.7L", true, false],
    ["Desk Lamp UK Plug", false, true],
    ["USB extension lead 1m", false, false],
    ["USB Lint Remover Fabric Shaver", false, false],
  ])("classifies %s precisely", (title, heating, electrical) => {
    const found = triggers(title);
    expect(found.includes("mains-heating")).toBe(heating);
    expect(found.includes("mains-electrical")).toBe(electrical);
  });

  it("does not turn extension-lead compatibility, warnings or taxonomy ancestors into heater identity", () => {
    const found = risk(STATUS.title, {
      category: "Home > Heaters & Electrical > Extension Leads",
      specs: { "Compatible devices": "Fan heater, kettle, lamp", "Recommended uses": "Electric heater", Voltage: "240V" },
      features: ["Not suitable for use with an electric heater.", "Power your kettle, lamp and other appliances."],
    });
    expect(found.map((f) => f.trigger)).toContain("mains-electrical");
    expect(found.map((f) => f.trigger)).not.toContain("mains-heating");
    expect(found.some((f) => /heating appliance/i.test(f.title))).toBe(false);
  });

  it.each(["Power strip for fan heater", "Extension lead compatible with kettle", "Heater cover", "Kettle replacement base"])("does not classify an accessory as its appliance: %s", (title) => {
    expect(triggers(title)).not.toContain("mains-heating");
  });

  it("can use a specific product-type spec when the title is opaque", () => {
    expect(triggers("ACME H200", { specs: { "Product type": "Fan heater", "Power source": "Mains" } })).toContain("mains-heating");
  });

  it("broad taxonomy and feature copy alone cannot classify an unrelated item as a heater", () => {
    expect(triggers("Storage basket", { category: "Heaters & Home Storage", features: ["Store your kettle or heater"], specs: { "Compatible with": "heater" } })).not.toContain("mains-heating");
  });
});

describe("public eBay identity query", () => {
  it("keeps STATUS identity, socket count, cable length, colour and model without marketing fluff", () => {
    expect(marketQuery(STATUS)).toBe("STATUS 4 way extension lead 1m white 4WS1M20");
    expect(marketQuery({ ...STATUS, title: `Premium Quality ${STATUS.title}, Ideal for Home Office, Fast Free Delivery` })).toBe("STATUS 4 way extension lead 1m white 4WS1M20");
  });

  it("finds a model written in the title and does not mistake socket count for a pack", () => {
    expect(marketQuery({ title: STATUS.title, brand: STATUS.brand })).toBe("STATUS 4 way extension lead 1m white 4WS1M20");
    expect(marketQuery({ title: "STATUS 4-way Socket Extension Lead 1m White", brand: "STATUS" })).toBe("STATUS 4 way extension lead 1m white");
  });

  it("preserves pack quantities, including explicit item specifics", () => {
    expect(marketQuery({ ...STATUS, title: `Pack of 3 ${STATUS.title}` })).toBe("STATUS 4 way extension lead 1m white 3 pack 4WS1M20");
    expect(marketQuery({ ...STATUS, aspects: { "Number in Pack": "2" } })).toContain("2 pack");
  });

  it("preserves a valid barcode without creating one from marketing text", () => {
    expect(marketQuery({ title: "Brandless USB Cable 1m", gtin: "4006381333931" })).toContain("4006381333931");
    expect(marketQuery({ title: "Brandless USB Cable 1m", gtin: "not-a-gtin" })).not.toContain("not-a-gtin");
  });

  it("retains model punctuation and meaningful specifications", () => {
    expect(marketQuery({ title: "Fabrizo FZ026/00 Lint Remover", brand: "Fabrizo", model: "FZ026/00" })).toBe("Fabrizo lint remover FZ026/00");
    expect(marketQuery({ title: "ACME Fan Heater 2000W White", brand: "ACME" })).toBe("ACME fan heater 2000W white");
    expect(marketQuery({ title: "3 Port USB Hub compatible with Laptop Gaming Computer" })).toBe("3 port usb hub");
  });

  it("keeps sold/completed and active search filters separate", () => {
    const links = ebaySearchLinks(marketQuery(STATUS));
    const sold = new URL(links.sold);
    const active = new URL(links.active);
    expect(sold.searchParams.get("_nkw")).toBe(marketQuery(STATUS));
    expect(sold.searchParams.get("LH_Sold")).toBe("1");
    expect(sold.searchParams.get("LH_Complete")).toBe("1");
    expect(active.searchParams.has("LH_Sold")).toBe(false);
    expect(active.searchParams.has("LH_Complete")).toBe(false);
  });
});

describe("STATUS extension-lead match boundaries", () => {
  it("socket counts and electrical ratings are specifications, not model numbers", () => {
    expect(extractModelCodes("STATUS 4-way 13amp Extension Lead 4WS1M20")).toEqual(["4ws1m20"]);
  });

  it.each([
    "STATUS 4 Way Extension Lead 1m White 4WS1M20",
    "STATUS 4-way Socket Extension Lead White 1m 4WS1M20",
  ])("accepts an exact comparable: %s", (title) => {
    expect(["EXACT", "STRONG"]).toContain(identifyMatch(STATUS, { title }).matchClass);
  });

  it.each([
    "STATUS 4 Way Extension Lead 5m White 4WS1M20",
    "STATUS 4 Way Extension Lead 1m White 4WS1M20 Pack of 3",
    "STATUS 4 Way Extension Lead 1m Black 4WS1M20",
    "Electric fan heater 2000W White",
    "USB Extension Cable 1m White",
  ])("excludes a variant or unrelated item from core metrics: %s", (title) => {
    expect(["EXACT", "STRONG"]).not.toContain(identifyMatch(STATUS, { title }).matchClass);
  });
});
