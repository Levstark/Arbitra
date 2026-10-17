import { describe, expect, it } from "vitest";
import { ebaySellerSearchLinks, normaliseSellerUsername } from "@/lib/market/search-links";

/**
 * Public eBay seller links: only valid usernames, only public search pages (`_ssn`), and the
 * seller filter must always survive so a capture stays seller-scoped. No sign-in, no API.
 */

describe("normaliseSellerUsername", () => {
  it("accepts real eBay handles and trims surrounding space", () => {
    expect(normaliseSellerUsername("homeharbour_uk")).toBe("homeharbour_uk");
    expect(normaliseSellerUsername("  Shop-1.2*  ")).toBe("Shop-1.2*");
  });

  it("rejects blanks, over-long values and anything that isn't a handle", () => {
    for (const bad of ["", "   ", null, undefined, "has space", "bad/name", "a".repeat(65), "semi;colon", "<script>"]) {
      expect(normaliseSellerUsername(bad), String(bad)).toBeNull();
    }
  });
});

describe("ebaySellerSearchLinks", () => {
  it("builds public profile, active and sold links scoped to the seller", () => {
    const links = ebaySellerSearchLinks("homeharbour_uk")!;
    expect(links.profile).toBe("https://www.ebay.co.uk/usr/homeharbour_uk");
    expect(links.active).toContain("https://www.ebay.co.uk/sch/i.html?_ssn=homeharbour_uk");
    expect(links.active).not.toContain("LH_Sold");
    expect(links.sold).toContain("_ssn=homeharbour_uk");
    expect(links.sold).toContain("LH_Sold=1");
    expect(links.sold).toContain("LH_Complete=1");
    expect(links.sold).toContain("_sop=13");
  });

  it("adds an optional keyword without losing the seller filter", () => {
    const links = ebaySellerSearchLinks("homeharbour_uk", "usb cable")!;
    expect(links.active).toContain("_ssn=homeharbour_uk");
    expect(links.active).toContain("_nkw=usb+cable");
  });

  it("returns null for a username that isn't a valid handle", () => {
    expect(ebaySellerSearchLinks("not a seller")).toBeNull();
  });
});
