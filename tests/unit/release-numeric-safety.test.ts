import { describe, expect, it } from "vitest";
import { parseAmount } from "@/lib/companion/adapters/dom";
import { parseResultCount, parseSoldCount } from "@/lib/companion/adapters/ebay-search";
import { evidenceFreshness } from "@/lib/market/research";

describe("release numeric and freshness safety", () => {
  it.each([["£1234", 1234], ["£1234.56", 1234.56], ["£1,234.56", 1234.56], ["1.234,56 €", 1234.56], ["12,99 €", 12.99], ["£1.2.3", null], ["£1,23,45", null], ["-10.99", null], ["£999999", null]] as const)("reads the whole amount %s", (text, value) => expect(parseAmount(text)).toBe(value));
  it.each([["2.3K", 2300], ["10K", 10000], ["1,234", 1234]] as const)("reads %s counts without treating lifetime counters as dated sales", (text, value) => {
    expect(parseSoldCount(`${text} sold`)).toBe(value);
    expect(parseResultCount(`${text} results`)).toBe(value);
  });
  it("a recent capture is only LIVE inside an explicit current research session", () => {
    const now = new Date("2026-10-17T12:00:00Z");
    const at = "2026-10-17T11:59:00Z";
    expect(evidenceFreshness(at, now).label).toBe("FRESH");
    expect(evidenceFreshness(at, now, "2026-10-17T11:58:00Z").label).toBe("LIVE");
    expect(evidenceFreshness(at, now, "2026-10-16T11:58:00Z").label).toBe("FRESH");
    expect(evidenceFreshness("2026-10-17T13:00:00Z", now).label).toBe("NO DATA");
  });
});
