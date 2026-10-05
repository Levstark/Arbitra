import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { processFields, processTable } from "@/lib/ingestion/pipeline";
import { validateRecords } from "@/lib/ingestion/schemas";
import { parseDelimited } from "@/lib/ingestion/text";
import type { ImportKind } from "@/lib/ingestion/types";

const NOW = new Date("2026-10-05T12:00:00Z");
const fx = (name: string) => readFileSync(join(process.cwd(), "tests/fixtures/ingestion", name), "utf8");
const opts = (fileName: string) => ({ fileName, sourceType: "csv" as const, now: NOW, defaultCurrency: "GBP", marketplace: "EBAY_GB" });

const FIXTURES: Array<[string, ImportKind]> = [
  ["seller-hub-orders.csv", "seller_hub_orders"],
  ["seller-hub-transactions.csv", "seller_hub_orders"],
  ["seller-hub-listings.csv", "seller_hub_listings"],
  ["seller-hub-traffic.csv", "seller_hub_traffic"],
  ["seller-hub-marketing.csv", "seller_hub_marketing"],
  ["product-research.csv", "product_research"],
  ["supplier-products.csv", "supplier_products"],
  ["google-trends.csv", "google_trends"],
];

describe("server-side re-validation of normalised records", () => {
  it.each(FIXTURES)("accepts every record the browser pipeline produces for %s", (file, kind) => {
    const r = processTable(parseDelimited(fx(file)), opts(file));
    if (!r.ok) throw new Error(r.error);
    expect(r.result.kind).toBe(kind);
    const v = validateRecords(kind, JSON.parse(JSON.stringify(r.result.records)), NOW);
    expect(v.rejected).toEqual([]);
    expect(v.valid.length).toBe(r.result.records.length);
  });

  it("drops unknown keys (e.g. smuggled buyer data) and redacts emails / phones in free text", () => {
    const r = processFields("supplier_products", { supplier: "Amazon UK", title: "Pet fountain 2L", price: "12.50" }, { fileName: null, sourceType: "manual", now: NOW, defaultCurrency: "GBP", marketplace: "EBAY_GB" });
    if (!r.ok) throw new Error(r.error);
    const tampered = { ...r.result.records[0], buyerName: "Jane Buyer", buyerEmail: "jane@example.com", title: "Pet fountain — call 07700 900123 or jane@example.com" };
    const v = validateRecords("supplier_products", [tampered], NOW);
    expect(v.rejected).toEqual([]);
    const out = JSON.stringify(v.valid[0]);
    expect(out).not.toContain("Jane Buyer");
    expect(out).not.toContain("jane@example.com");
    expect(out).not.toContain("07700 900123");
    expect(out).toContain("[removed]");
  });

  it("rejects wrong record kinds, impossible values, unsafe links and future dates", () => {
    const r = processFields("supplier_products", { supplier: "Amazon UK", title: "Pet fountain 2L", price: "12.50" }, { fileName: null, sourceType: "manual", now: NOW, defaultCurrency: "GBP", marketplace: "EBAY_GB" });
    if (!r.ok) throw new Error(r.error);
    const good = r.result.records[0];
    const v = validateRecords("supplier_products", [
      { ...good, kind: "own_sale" },
      { ...good, price: -5 },
      { ...good, price: 5_000_000 },
      { ...good, productUrl: "javascript:alert(1)" },
      { ...good, provenance: { ...good.provenance, observedAt: "2031-01-01T00:00:00.000Z" } },
      good,
    ], NOW);
    expect(v.valid).toHaveLength(1);
    expect(v.rejected.map((x) => x.index)).toEqual([0, 1, 2, 3, 4]);
  });

  it("keeps eBay item numbers, SKUs and barcodes verbatim while still redacting phone numbers", () => {
    const r = processTable(parseDelimited(fx("seller-hub-orders.csv")), opts("orders.csv"));
    if (!r.ok) throw new Error(r.error);
    const v = validateRecords("seller_hub_orders", JSON.parse(JSON.stringify(r.result.records)), NOW);
    const sales = v.valid.filter((x) => x.kind === "own_sale");
    expect(sales.length).toBeGreaterThan(0);
    for (const s of sales) {
      if (s.kind !== "own_sale") continue;
      expect(s.itemId).toMatch(/^\d{12}$/);
      expect(s.sku ?? "").not.toContain("[removed]");
    }
    const f = processFields("supplier_products", { supplier: "Amazon UK", title: "Fountain EAN 5012345678900 — call +44 7700 900123", price: "9.99", supplierRef: "176543210987" }, { fileName: null, sourceType: "manual", now: NOW, defaultCurrency: "GBP", marketplace: "EBAY_GB" });
    if (!f.ok) throw new Error(f.error);
    const out = validateRecords("supplier_products", JSON.parse(JSON.stringify(f.result.records)), NOW).valid[0];
    if (out.kind !== "supplier_product") throw new Error("kind");
    expect(out.supplierRef).toBe("176543210987");
    expect(out.title).toContain("5012345678900");
    expect(out.title).not.toContain("7700 900123");
  });
});
