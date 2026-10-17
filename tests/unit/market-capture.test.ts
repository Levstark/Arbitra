import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { browserCaptureSchema } from "@/lib/companion/contract";
import { extractCapture, pickAdapter } from "@/lib/companion/adapters";
import { parseEbayDate, parseResultCount, parseSoldCount } from "@/lib/companion/adapters/ebay-search";
import { filterCapture } from "@/lib/companion/filter";
import { sanitizeCaptureUrl } from "@/lib/companion/guard";

const NOW = new Date("2026-10-17T12:00:00Z");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Fixtures carry {{D:n}} placeholders = the date n days before `now` (eBay UK style "12 Oct 2026"). */
export function fillDates(html: string, now: Date): string {
  return html.replace(/\{\{D:(\d+)\}\}/g, (_, n) => {
    const d = new Date(now.getTime() - Number(n) * 86_400_000);
    return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  });
}
const fx = (name: string) => fillDates(readFileSync(join(process.cwd(), "tests/fixtures/companion", name), "utf8"), NOW);
const docOf = (html: string) => parseHTML(html).document as unknown as Document;
const SOLD_URL = "https://www.ebay.co.uk/sch/i.html?_nkw=fabrizo+fz026+lint+remover&LH_Sold=1&LH_Complete=1&_sop=13&_trksid=p2334524&_pgn=1";

describe("eBay results pages — Browser Companion", () => {
  it("keeps the search filters in the URL but drops tracking", () => {
    const s = sanitizeCaptureUrl(SOLD_URL);
    expect(s.ok && s.url).toBe("https://www.ebay.co.uk/sch/i.html?_nkw=fabrizo+fz026+lint+remover&LH_Sold=1&LH_Complete=1&_sop=13&_pgn=1");
    // listing pages still lose every parameter
    const l = sanitizeCaptureUrl("https://www.ebay.co.uk/itm/286001000001?_nkw=x&LH_Sold=1");
    expect(l.ok && l.url).toBe("https://www.ebay.co.uk/itm/286001000001");
    expect(pickAdapter(SOLD_URL).id).toBe("ebay_search");
  });

  it("reads every visible sold result: date, price, postage, seller, Best Offer, Sponsored — and nothing personal", () => {
    const r = extractCapture(docOf(fx("ebay-sold-search.html")), SOLD_URL, { now: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const d = r.draft;
    expect(d.pageType).toBe("search_results");
    expect(d.adapter.id).toBe("ebay_search");
    const res = d.results!;
    expect(res.kind).toBe("sold");
    expect(res.query).toBe("fabrizo fz026 lint remover");
    expect(res.totalResults).toBe(1240);
    expect(res.pageNumber).toBe(1);
    expect(res.filters).toMatchObject({ LH_Sold: "1", LH_Complete: "1", _sop: "13" });
    expect(res.sortedByRecent).toBeNull(); // never assumed from the URL
    expect(res.items).toHaveLength(12); // the "Shop on eBay" placeholder is skipped
    const first = res.items[0];
    expect(first).toMatchObject({ itemId: "286001000001", title: "Fabrizo FZ026/00 Lint Remover Fabric Shaver Blue - Brand New", price: 24.99, postage: 0, currency: "GBP", condition: "Brand New", seller: "homegoods_uk", status: "sold", bestOffer: "none", promoted: false, position: 1 });
    expect(first.endedAt?.slice(0, 10)).toBe("2026-10-17");
    expect(first.url).toBe("https://www.ebay.co.uk/itm/286001000001");
    expect(res.items[1].postage).toBe(2.99);
    expect(res.items[2].promoted).toBe(true);
    expect(res.items[3].bestOffer).toBe("accepted");
    expect(res.items[9].condition).toBe("Pre-owned");
    expect(res.items.every((i) => i.status === "sold" && i.endedAt)).toBe(true);
    const json = JSON.stringify(d);
    expect(json).not.toMatch(/Testperson|My eBay|_trkparms|hash=item/);
    // the server accepts it and the privacy filter keeps the rows
    const parsed = browserCaptureSchema.parse({ ...d, contractVersion: 1, userInitiated: true, captureId: "00000000-0000-4000-8000-000000000001", adapter: { id: d.adapter.id, version: d.adapter.version } });
    const f = filterCapture(parsed);
    expect(f.ok && f.value.capture.results?.items).toHaveLength(12);
    expect(f.ok && f.value.confidence).toBe(1);
  });

  it("reads the newer card layout: active listings, sponsored duplicates, “N sold” counters, Best Offer and price ranges", () => {
    const url = "https://www.ebay.co.uk/sch/i.html?_nkw=fabrizo+fz026+lint+remover";
    const r = extractCapture(docOf(fx("ebay-active-search.html")), url, { now: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const res = r.draft.results!;
    expect(res.kind).toBe("search");
    expect(res.totalResults).toBe(86);
    expect(res.items).toHaveLength(7); // the sponsored copy is kept as shown; the engine dedupes it
    expect(res.items.every((i) => i.status === "active" && i.endedAt === null)).toBe(true);
    expect(res.items[0]).toMatchObject({ itemId: "286002000001", seller: "homegoods_uk", quantitySold: 23, quantitySoldText: "23 sold" });
    expect(res.items[1].bestOffer).toBe("available");
    expect(res.items[2]).toMatchObject({ promoted: true, quantitySold: 1200 });
    expect(res.items[4].price).toBeNull(); // "£24.00 to £29.00" — a multi-variation listing
    expect(res.items[3].itemId).toBe(res.items[0].itemId);
  });

  it("parses eBay dates, K/M counters and result counts strictly", () => {
    expect(parseEbayDate("Sold  12 Oct 2026")?.slice(0, 10)).toBe("2026-10-12");
    expect(parseEbayDate("Ended 3 Sept 2026")?.slice(0, 10)).toBe("2026-09-03");
    expect(parseEbayDate("Sold Oct 12, 2026")?.slice(0, 10)).toBe("2026-10-12");
    expect(parseEbayDate("Sold 31 Feb 2026")).toBeNull();
    expect(parseEbayDate("Sold yesterday")).toBeNull();
    expect([parseSoldCount("23 sold"), parseSoldCount("1.2K sold"), parseSoldCount("10K+ sold"), parseSoldCount("1,234 sold"), parseSoldCount("2.5M sold")]).toEqual([23, 1200, 10000, 1234, 2500000]);
    expect(parseSoldCount("Only 2 left")).toBeNull();
    expect([parseResultCount("1,240 results for x"), parseResultCount("60+ results"), parseResultCount("nothing")]).toEqual([1240, 60, null]);
  });
});
