import { describe, expect, it } from "vitest";
import { attachGuidedMarketContext, guidedActiveSearchUrl, inferGuidedMarketContext, parseGuidedMarketContext } from "@/lib/companion/guided-market";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const SOLD = "https://www.ebay.co.uk/sch/i.html?_nkw=STATUS+4+way+extension+lead+1m+white+4WS1M20&LH_Sold=1&LH_Complete=1&_sop=13";
const ACTIVE = "https://www.ebay.co.uk/sch/i.html?_nkw=STATUS+4+way+extension+lead+1m+white+4WS1M20";

describe("guided GET EBAY MARKET DATA links", () => {
  it("carry the product and step in the fragment and refuse mismatched filters", () => {
    expect(parseGuidedMarketContext(attachGuidedMarketContext(SOLD, ID, "sold"))).toEqual({ productId: ID, step: "sold" });
    expect(parseGuidedMarketContext(attachGuidedMarketContext(ACTIVE, ID, "active"))).toEqual({ productId: ID, step: "active" });
    expect(() => attachGuidedMarketContext(ACTIVE, ID, "sold")).toThrow();
    expect(parseGuidedMarketContext(guidedActiveSearchUrl(SOLD, ID)!)).toEqual({ productId: ID, step: "active" });
  });

  it("after eBay's sign-in redirect drops the fragment, the step comes from the page's own filters", () => {
    expect(parseGuidedMarketContext(SOLD)).toBeNull(); // fragment lost
    expect(inferGuidedMarketContext(SOLD, ID)).toEqual({ productId: ID, step: "sold" });
    expect(inferGuidedMarketContext(ACTIVE, ID)).toEqual({ productId: ID, step: "active" });
    // completed-but-not-sold is neither side; non-search, sign-in and other sites are never guided
    expect(inferGuidedMarketContext(`${ACTIVE}&LH_Complete=1`, ID)).toBeNull();
    expect(inferGuidedMarketContext("https://signin.ebay.co.uk/ws/eBayISAPI.dll?SignIn", ID)).toBeNull();
    expect(inferGuidedMarketContext("https://www.ebay.com/sch/i.html?_nkw=x", ID)).toBeNull();
    expect(inferGuidedMarketContext(SOLD, "not-a-uuid")).toBeNull();
  });
});
