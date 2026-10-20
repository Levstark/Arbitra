import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";
import { sharedTarget } from "@/lib/pwa/share";

/** Checkpoint K: mobile share ingestion through the installed PWA's Web Share Target. */

describe("share target", () => {
  it("is declared as a GET to the authenticated /share page with title, text and url", () => {
    expect(manifest().share_target).toEqual({ action: "/share", method: "GET", params: { title: "title", text: "text", url: "url" } });
  });

  it("uses the shared url first, then a link inside the text or title", () => {
    expect(sharedTarget({ url: "https://www.amazon.co.uk/dp/B0STATUS41" })).toEqual({ kind: "product", url: "https://www.amazon.co.uk/dp/B0STATUS41" });
    expect(sharedTarget({ title: "STATUS lead", text: "Look at this https://www.ebay.co.uk/itm/1234567890." })).toEqual({ kind: "product", url: "https://www.ebay.co.uk/itm/1234567890" });
    expect(sharedTarget({ title: "see https://shop.example/item?id=4" })).toEqual({ kind: "product", url: "https://shop.example/item?id=4" });
  });

  it("ignores non-web links and over-long links; text without a link is kept as text, nothing is invented", () => {
    expect(sharedTarget({ url: "javascript:alert(1)", text: "no link here" })).toEqual({ kind: "text", text: "no link here" });
    expect(sharedTarget({ url: `https://x.example/${"a".repeat(2100)}` })).toEqual({ kind: "empty" });
    expect(sharedTarget({ title: "  ", text: "" })).toEqual({ kind: "empty" });
    expect(sharedTarget({ title: "Extension lead", text: "4 way" })).toEqual({ kind: "text", text: "Extension lead — 4 way" });
    expect((sharedTarget({ text: "x".repeat(900) }) as { text: string }).text).toHaveLength(500);
  });
});
