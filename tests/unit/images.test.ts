import { describe, expect, it } from "vitest";
import { sizedImageUrl } from "@/lib/images";

describe("sizedImageUrl", () => {
  it("asks Amazon for the displayed size, with or without existing directives", () => {
    expect(sizedImageUrl("https://m.media-amazon.com/images/I/71abcDEF12L._AC_SL1500_.jpg", 160)).toBe("https://m.media-amazon.com/images/I/71abcDEF12L._AC_SL160_.jpg");
    expect(sizedImageUrl("https://m.media-amazon.com/images/I/71abcDEF12L.jpg", 320)).toBe("https://m.media-amazon.com/images/I/71abcDEF12L._AC_SL320_.jpg");
    expect(sizedImageUrl("https://images-na.ssl-images-amazon.com/images/I/41x+y-Z.png", 96)).toBe("https://images-na.ssl-images-amazon.com/images/I/41x+y-Z._AC_SL96_.png");
  });
  it("picks the smallest eBay size that covers the request", () => {
    expect(sizedImageUrl("https://i.ebayimg.com/images/g/AbCdEf/s-l1600.jpg", 128)).toBe("https://i.ebayimg.com/images/g/AbCdEf/s-l140.jpg");
    expect(sizedImageUrl("https://i.ebayimg.com/thumbs/images/g/AbCdEf/s-l500.webp", 2400)).toBe("https://i.ebayimg.com/thumbs/images/g/AbCdEf/s-l1600.webp");
  });
  it("never rewrites unknown hosts, odd paths, data URLs or junk", () => {
    expect(sizedImageUrl("https://example.com/a/s-l1600.jpg", 100)).toBe("https://example.com/a/s-l1600.jpg");
    expect(sizedImageUrl("https://m.media-amazon.com/other/path.jpg", 100)).toBe("https://m.media-amazon.com/other/path.jpg");
    expect(sizedImageUrl("data:image/png;base64,AAAA", 100)).toBe("data:image/png;base64,AAAA");
    expect(sizedImageUrl("not a url", 100)).toBe("not a url");
    expect(sizedImageUrl(null, 100)).toBeNull();
    expect(sizedImageUrl("javascript:alert(1)", 100)).toBe("javascript:alert(1)");
  });
});
