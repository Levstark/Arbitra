import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { processFields, processJson, processTable, processText } from "@/lib/ingestion/pipeline";
import { parseDeliveryDays } from "@/lib/ingestion/normalize";
import { isPiiHeader, stripPii } from "@/lib/ingestion/privacy";
import { extractResearchText } from "@/lib/ingestion/research-text";
import { parseDate, parseDelimited, parseNumber } from "@/lib/ingestion/text";
import { trendDirection } from "@/lib/ingestion/trends";
import type { AdStatRecord, NormalizedRecord, OwnListingRecord, OwnSaleRecord, ProcessedImport, ResearchRecord, SupplierRecord, TrendRecord } from "@/lib/ingestion/types";
import { readXlsx } from "@/lib/ingestion/xlsx";

const NOW = new Date("2026-10-05T12:00:00Z");
const fx = (name: string) => readFileSync(join(process.cwd(), "tests/fixtures/ingestion", name), "utf8");
const fxBytes = (name: string) => new Uint8Array(readFileSync(join(process.cwd(), "tests/fixtures/ingestion", name)));
const nodeInflate = async (b: Uint8Array) => new Uint8Array(inflateRawSync(b));
const opts = (fileName: string) => ({ fileName, sourceType: "csv" as const, now: NOW, defaultCurrency: "GBP", marketplace: "EBAY_GB" });

const PII = ["buyer.one@example.com", "Test Buyer One", "test_buyer_one", "07700 900001", "1 Example Street", "TE1 1ST", "TT123456789GB", "Please leave by the door", "10-11111-22222", "xlsx.buyer@example.com", "Xlsx Buyer"];

function ok<T extends NormalizedRecord>(r: ReturnType<typeof processTable>): Omit<ProcessedImport, "records"> & { records: T[] } {
  if (!r.ok) throw new Error(r.error);
  return r.result as Omit<ProcessedImport, "records"> & { records: T[] };
}

describe("value parsing", () => {
  it("reads money, UK dates and eBay date styles without guessing", () => {
    expect(parseNumber("£1,234.56")).toBe(1234.56);
    expect(parseNumber("12,99 €")).toBe(12.99);
    expect(parseNumber("(3.50)")).toBe(-3.5);
    expect(parseNumber("-")).toBeNull();
    expect(parseNumber("")).toBeNull();
    // abbreviated counts are never read 1,000× too small
    expect(parseNumber("2.3K")).toBe(2300);
    expect(parseNumber("1.2M")).toBe(1_200_000);
    expect(parseNumber("5 km")).toBe(5);
    expect(extractResearchText("Average sold price: £8.49\nTotal sold: 2.3K\nSellers: 120")).toMatchObject({ avgSoldPrice: "£8.49", totalSold: "2.3K", sellerCount: "120" });
    expect(parseDate("05-Sep-26")?.slice(0, 10)).toBe("2026-09-05");
    expect(parseDate("05/09/2026")?.slice(0, 10)).toBe("2026-09-05"); // UK day-first
    expect(parseDate("Sep-05-26 10:15:07 PDT")?.slice(0, 10)).toBe("2026-09-05");
    expect(parseDate("03 Sep 2026")?.slice(0, 10)).toBe("2026-09-03");
    expect(parseDate("31/02/2026")).toBeNull();
    expect(parseDate("not a date")).toBeNull();
  });

  it("parses quoted CSV and sniffs tab/semicolon delimiters", () => {
    expect(parseDelimited('a,"b, c","d ""e"""\n1,2,3')).toEqual([["a", "b, c", 'd "e"'], ["1", "2", "3"]]);
    expect(parseDelimited("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseDelimited("a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("supplier delivery days", () => {
  it("reads day ranges without mistaking 11 days for 1 day or keeping implausible values", () => {
    expect(parseDeliveryDays("Next day")).toEqual({ min: 1, max: 1 });
    expect(parseDeliveryDays("1 working day")).toEqual({ min: 1, max: 1 });
    expect(parseDeliveryDays("Delivery in 11 days")).toEqual({ min: 11, max: 11 });
    expect(parseDeliveryDays("21 days")).toEqual({ min: 21, max: 21 });
    expect(parseDeliveryDays("3-5 working days")).toEqual({ min: 3, max: 5 });
    expect(parseDeliveryDays("5 to 3 days")).toEqual({ min: null, max: null });
    expect(parseDeliveryDays("Ships in 90 days")).toEqual({ min: null, max: null });
    expect(parseDeliveryDays("soon")).toEqual({ min: null, max: null });
  });
});

describe("malformed rows are reported, never imported shifted", () => {
  it("skips a row with more values than the header (unquoted 1,234.50) and counts it", () => {
    const r = processText("supplier,title,price,postage\nAcme,Fan A,12.99,0\nAcme,Fan B,£1,234.50,2.50\n", { sourceType: "csv", fileName: "s.csv", now: new Date("2026-10-14T12:00:00Z") });
    if (!r.ok) throw new Error(r.error);
    expect(r.result.summary.rowsTotal).toBe(2);
    expect(r.result.summary.rowsImported).toBe(1);
    expect(r.result.summary.rowsSkipped).toBe(1);
    expect(r.result.summary.issues.find((i) => i.code === "COLUMN_MISMATCH")?.row).toBe(3);
    expect(r.result.records.map((x) => (x as SupplierRecord).price)).toEqual([12.99]);
  });
  it("reads semicolon files with decimal commas, TSV and quoted commas", () => {
    const opts = { sourceType: "csv" as const, fileName: "s", now: new Date("2026-10-14T12:00:00Z") };
    const eu = processText("supplier;title;price;postage\nAcme;Fan A;12,99;0\nAcme;Fan B;1.234,50;2,50\n", opts);
    const tsv = processText("supplier\ttitle\tprice\tpostage\nAcme\tFan A\t12.99\t0\n", opts);
    const quoted = processText('supplier,title,price,postage\nAcme,"Fan, white","1,234.50",0\n', opts);
    for (const r of [eu, tsv, quoted]) if (!r.ok) throw new Error(r.error);
    expect(eu.ok && eu.result.records.map((x) => (x as SupplierRecord).price)).toEqual([12.99, 1234.5]);
    expect(tsv.ok && tsv.result.records.map((x) => (x as SupplierRecord).price)).toEqual([12.99]);
    expect(quoted.ok && quoted.result.records.map((x) => [(x as SupplierRecord).title, (x as SupplierRecord).price])).toEqual([["Fan, white", 1234.5]]);
  });
});

describe("privacy stripping", () => {
  it("recognises buyer personal-data columns and drops their values entirely", () => {
    for (const h of ["Buyer name", "Buyer email", "Buyer address 1", "Post to phone", "Post to postcode", "Tracking number", "Buyer note", "Buyer username", "Ship to country"]) expect(isPiiHeader(h), h).toBe(true);
    for (const h of ["Item number", "Item title", "Postage and packaging", "Sale date", "Sold for", "Quantity", "Custom label"]) expect(isPiiHeader(h), h).toBe(false);
    const res = stripPii(["Item", "Contact"], [["x", "a@example.com"], ["y", "b@example.com"]]);
    expect(res.removed).toEqual(["Contact"]);
    expect(JSON.stringify(res.rows)).not.toContain("@example.com");
  });

  it("no buyer personal data survives a Seller Hub orders import", () => {
    const r = ok<OwnSaleRecord>(processTable(parseDelimited(fx("seller-hub-orders.csv")), opts("orders.csv")));
    const out = JSON.stringify(r);
    for (const p of PII) expect(out, p).not.toContain(p);
    expect(r.summary.piiColumnsRemoved.length).toBeGreaterThanOrEqual(15);
    expect(r.summary.warnings[0]).toMatch(/Removed \d+ columns of buyer personal data/);
  });
});

describe("Seller Hub orders report", () => {
  const r = ok<OwnSaleRecord>(processTable(parseDelimited(fx("seller-hub-orders.csv")), opts("orders.csv")));

  it("is detected automatically and imports item lines with provenance", () => {
    expect(r.kind).toBe("seller_hub_orders");
    expect(r.records.every((x) => x.kind === "own_sale")).toBe(true);
    const first = r.records[0];
    expect(first).toMatchObject({ itemId: "176543210987", sku: "B0DEMO0001", quantity: 1, unitPrice: 24.99, currency: "GBP", soldViaPromoted: true });
    expect(first.saleDate.slice(0, 10)).toBe("2026-09-05");
    expect(first.provenance).toMatchObject({ source: "seller_hub", sourceType: "csv", historical: true, rawRef: { fileName: "orders.csv" } });
    expect(first.provenance.observedAt).toBe(first.saleDate); // observed when sold, not when imported
    expect(first.provenance.importedAt).toBe(NOW.toISOString());
  });

  it("skips the order summary row, footer lines, duplicates, the foreign-currency row and the future-dated row", () => {
    // 4 legitimate GBP item lines: 1001, 1002, 1003 fan black, 1003 fan white
    expect(r.records.map((x) => x.title)).toEqual([
      "Clockora Atomic Wall Clock 12.5 Inch Black",
      "Clockora Atomic Wall Clock 12.5 Inch Black",
      "Breezo Portable Desk Fan Black",
      "Breezo Portable Desk Fan White",
    ]);
    expect(r.summary.duplicates).toBe(1);
    expect(r.summary.issues.some((i) => i.code === "INCONSISTENT_CURRENCY")).toBe(true);
    expect(r.summary.issues.some((i) => i.code === "FUTURE_DATE")).toBe(true);
    expect(r.summary.rowsImported).toBe(4);
    expect(r.summary.rowsImported + r.summary.rowsSkipped + r.summary.duplicates).toBe(r.summary.rowsTotal);
    expect(r.summary.currency).toBe("GBP");
    expect(r.summary.confidence.level).not.toBe("INSUFFICIENT_DATA");
  });
});

describe("Seller Hub transaction report (fees + promoted fee lines)", () => {
  it("captures eBay fees on sales, turns promoted-listing fees into ad costs and skips payouts", () => {
    const r = ok<OwnSaleRecord | AdStatRecord>(processTable(parseDelimited(fx("seller-hub-transactions.csv")), opts("tx.csv")));
    expect(r.kind).toBe("seller_hub_orders");
    const sale = r.records.find((x): x is OwnSaleRecord => x.kind === "own_sale")!;
    expect(sale.ebayFees).toBe(3.71);
    expect(sale.unitPrice).toBe(24.99);
    const ad = r.records.find((x): x is AdStatRecord => x.kind === "ad_stat")!;
    expect(ad.adFees).toBe(1.25);
    expect(r.summary.issues.some((i) => i.code === "NOT_A_SALE")).toBe(true);
    expect(JSON.stringify(r)).not.toContain("Tx Buyer");
  });
});

describe("Seller Hub listings, traffic and marketing reports", () => {
  it("listings report → own listing snapshots", () => {
    const r = ok<OwnListingRecord>(processTable(parseDelimited(fx("seller-hub-listings.csv")), opts("listings.csv")));
    expect(r.kind).toBe("seller_hub_listings");
    expect(r.records[0]).toMatchObject({ itemId: "176543210987", price: 24.99, quantityAvailable: 8, quantitySold: 14, watchers: 6, status: "active", categoryName: "Wall Clocks" });
  });

  it("traffic report → impressions, views, conversion with the report period from the preamble", () => {
    const r = ok<OwnListingRecord>(processTable(parseDelimited(fx("seller-hub-traffic.csv")), opts("traffic.csv")));
    expect(r.kind).toBe("seller_hub_traffic");
    expect(r.records[0]).toMatchObject({ impressions: 12450, pageViews: 268, clickThroughPct: 2.1, salesConversionPct: 1.5, quantitySold: 4 });
    expect(r.records[0].periodStart?.slice(0, 10)).toBe("2026-09-01");
    expect(r.records[0].periodEnd?.slice(0, 10)).toBe("2026-09-30");
    expect(r.records[0].provenance.observedAt.slice(0, 10)).toBe("2026-09-30");
  });

  it("marketing report → ad stats", () => {
    const r = ok<AdStatRecord>(processTable(parseDelimited(fx("seller-hub-marketing.csv")), opts("ads.csv")));
    expect(r.kind).toBe("seller_hub_marketing");
    expect(r.records[0]).toMatchObject({ campaign: "Autumn clocks", impressions: 8900, clicks: 180, soldQuantity: 3, salesAmount: 74.97, adFees: 3.75, adRatePct: 5 });
  });
});

describe("XLSX", () => {
  it("reads an Excel orders report (shared + inline strings, date-formatted cells) and strips PII", async () => {
    const { rows, sheetName } = await readXlsx(fxBytes("seller-hub-orders.xlsx"), nodeInflate);
    expect(sheetName).toBe("Orders");
    expect(rows[1][5]).toBe("Clockora Atomic Wall Clock 12.5 Inch Black & White");
    const r = ok<OwnSaleRecord>(processTable(rows, { ...opts("orders.xlsx"), sourceType: "xlsx" }));
    expect(r.kind).toBe("seller_hub_orders");
    expect(r.records.map((x) => x.saleDate.slice(0, 10))).toEqual(["2026-09-05", "2026-09-15"]);
    expect(r.records[1].quantity).toBe(3);
    expect(r.records[0].provenance.sourceType).toBe("xlsx");
    for (const p of PII) expect(JSON.stringify(r)).not.toContain(p);
  });

  it("rejects a file that isn't an XLSX", async () => {
    await expect(readXlsx(new TextEncoder().encode("hello,world"), nodeInflate)).rejects.toThrow(/xlsx/i);
  });
});

describe("Product Research capture", () => {
  it("imports the template with EBAY_PRODUCT_RESEARCH_USER_SUPPLIED provenance and never fills missing values", () => {
    const r = ok<ResearchRecord>(processTable(parseDelimited(fx("product-research.csv")), opts("research.csv")));
    expect(r.kind).toBe("product_research");
    expect(r.records).toHaveLength(2); // "mystery item" has no values → skipped, not zero-filled
    expect(r.records[0]).toMatchObject({ query: "atomic wall clock", avgSoldPrice: 22.4, soldPriceMin: 9.99, soldPriceMax: 39.99, sellThroughPct: 68.5, totalSold: 412, sellerCount: 57, avgShipping: 1.1, freeShippingPct: 74, trend: "up", periodDays: 90 });
    expect(r.records[0].provenance.label).toBe("EBAY_PRODUCT_RESEARCH_USER_SUPPLIED");
    expect(r.records[0].provenance.source).toBe("ebay_product_research");
    expect(r.summary.issues.some((i) => /No Product Research values for "mystery item"/.test(i.message))).toBe(true);
  });

  it("a form capture keeps unknown values null and penalises stale captures", () => {
    const fresh = processFields("product_research", { query: "wall clock", avgSoldPrice: "21.00", capturedAt: "2026-10-05" }, { ...opts("form"), sourceType: "manual" });
    const old = processFields("product_research", { query: "wall clock", avgSoldPrice: "21.00", capturedAt: "2026-06-01" }, { ...opts("form"), sourceType: "manual" });
    if (!fresh.ok || !old.ok) throw new Error("capture failed");
    const f = fresh.result.records[0] as ResearchRecord;
    expect(f.sellThroughPct).toBeNull();
    expect(f.totalSold).toBeNull();
    expect(old.result.summary.stale).toBe(true);
    expect(old.result.records[0].provenance.confidence).toBeLessThan(f.provenance.confidence);
  });

  it("extracts values from a pasted Product Research summary", () => {
    const v = extractResearchText("Avg sold price £12.34\nSold price range £5.00 - £30.00\nAvg shipping £1.23\nFree shipping 45%\nSell-through 67.5%\nTotal sellers 123\nTotal sold 456");
    expect(v).toMatchObject({ avgSoldPrice: "£12.34", soldPriceRange: "£5.00 - £30.00", avgShipping: "£1.23", freeShipping: "45%", sellThrough: "67.5%", sellerCount: "123", totalSold: "456" });
    expect(processText("Avg sold price £12.34\nSell-through 67%", opts("paste")).ok).toBe(false); // routed to the capture form
  });
});

describe("Supplier capture", () => {
  it("imports supplier observations without any Amazon API and rejects unsafe URLs", () => {
    const r = ok<SupplierRecord>(processTable(parseDelimited(fx("supplier-products.csv")), opts("supplier.csv")));
    expect(r.kind).toBe("supplier_products");
    expect(r.records[0]).toMatchObject({ supplier: "Amazon UK", supplierRef: "B0DEMO0001", price: 19.99, postage: 0, stockStatus: "in_stock", deliveryDaysMin: 2, deliveryDaysMax: 3, brand: "Clockora" });
    expect(r.records[1]).toMatchObject({ productUrl: null, stockStatus: "low_stock", deliveryDaysMin: 5, deliveryDaysMax: 7 });
    expect(r.summary.issues.some((i) => /URL ignored/.test(i.message))).toBe(true);
    expect(r.records[0].provenance.source).toBe("supplier_observation");
  });
});

describe("Google Trends capture", () => {
  it("parses the export, keeps '<1' as unknown (not zero) and labels it search interest", () => {
    const r = ok<TrendRecord>(processTable(parseDelimited(fx("google-trends.csv")), opts("multiTimeline.csv")));
    expect(r.kind).toBe("google_trends");
    const t = r.records[0];
    expect(t).toMatchObject({ keyword: "desk fan", geo: "United Kingdom", dateFrom: "2026-06-07", dateTo: "2026-09-20" });
    expect(t.points.at(-1)?.value).toBeNull();
    expect(t.direction).toBe("falling");
    expect(t.provenance.source).toBe("google_trends");
  });

  it("direction needs enough points", () => {
    expect(trendDirection([{ date: "2026-01-01", value: 10 }, { date: "2026-01-08", value: 50 }]).direction).toBe("insufficient");
    expect(trendDirection([10, 11, 30, 40, 50, 60, 70, 80].map((v, i) => ({ date: `2026-01-0${i + 1}`, value: v }))).direction).toBe("rising");
  });
});

describe("data quality", () => {
  it("rejects empty and unrecognisable files with a clear message", () => {
    expect(processTable([], opts("x.csv")).ok).toBe(false);
    const res = processTable([["foo", "bar"], ["1", "2"]], opts("x.csv"));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/recognise/);
  });

  it("flags impossible values and malformed rows instead of importing zeros", () => {
    const rows = [["query", "avg sold price", "sell through %", "total sold"], ["thing", "£-5", "2000%", "abc"]];
    const r = processTable(rows, opts("bad.csv"));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.result.records).toHaveLength(0);
      expect(r.result.summary.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["IMPOSSIBLE_VALUE", "MISSING_REQUIRED"]));
    }
  });

  it("accepts JSON arrays", () => {
    const r = processJson([{ query: "lamp", "avg sold price": "£15", "total sold": "30" }], { ...opts("x.json"), sourceType: "json" });
    expect(r.ok && r.result.records.length).toBe(1);
  });
});
