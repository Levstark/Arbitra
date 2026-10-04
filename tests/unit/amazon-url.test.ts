import { describe, expect, it } from "vitest";
import { AmazonUrlError, parseAmazonUrl } from "@/lib/domain/amazon-url";

describe("parseAmazonUrl", () => {
  it.each([
    ["https://www.amazon.co.uk/dp/B0C1234567", "B0C1234567"],
    ["https://www.amazon.co.uk/Wallarge-Atomic-Clock/dp/B0C1234567/ref=sr_1_3?keywords=clock", "B0C1234567"],
    ["https://amazon.co.uk/gp/product/B0C1234567", "B0C1234567"],
    ["https://www.amazon.co.uk/gp/aw/d/B0C1234567?psc=1", "B0C1234567"],
    ["www.amazon.co.uk/dp/b0c1234567", "B0C1234567"],
    ["https://www.amazon.co.uk/exec/obidos/ASIN/0141439513", "0141439513"],
    ["B0C1234567", "B0C1234567"],
  ])("extracts the ASIN from %s", (url, asin) => {
    const r = parseAmazonUrl(url);
    expect(r.asin).toBe(asin);
    expect(r.marketplace.code).toBe("AMAZON_UK");
    expect(r.canonicalUrl).toBe(`https://www.amazon.co.uk/dp/${asin}`);
  });

  it("recognises other supported Amazon sites", () => {
    expect(parseAmazonUrl("https://www.amazon.com/dp/B0C1234567").marketplace.ebayMarketplace).toBe("EBAY_US");
    expect(parseAmazonUrl("https://www.amazon.de/dp/B0C1234567").marketplace.currency).toBe("EUR");
  });

  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return (e as AmazonUrlError).code;
    }
    return null;
  };

  it("rejects non-Amazon, short and malformed links with specific errors", () => {
    expect(code(() => parseAmazonUrl(""))).toBe("EMPTY");
    expect(code(() => parseAmazonUrl("https://www.ebay.co.uk/itm/123"))).toBe("NOT_AMAZON");
    expect(code(() => parseAmazonUrl("https://amazon.co.uk.evil.com/dp/B0C1234567"))).toBe("NOT_AMAZON");
    expect(code(() => parseAmazonUrl("https://amzn.to/3xYz"))).toBe("SHORT_LINK");
    expect(code(() => parseAmazonUrl("https://www.amazon.co.jp/dp/B0C1234567"))).toBe("UNSUPPORTED_MARKETPLACE");
    expect(code(() => parseAmazonUrl("https://www.amazon.co.uk/s?k=clock"))).toBe("NO_ASIN");
    expect(code(() => parseAmazonUrl("ftp://amazon.co.uk/dp/B0C1234567"))).toBe("INVALID_URL");
    expect(code(() => parseAmazonUrl("https://user:pw@www.amazon.co.uk/dp/B0C1234567"))).toBe("INVALID_URL");
  });
});
