import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { browserCaptureSchema, captureCategory, completeness } from "@/lib/companion/contract";
import { extractCapture, pickAdapter } from "@/lib/companion/adapters";
import { deliveryDays, parseAmount, parseCount, parseStars, starRow, validateStarDistribution } from "@/lib/companion/adapters/dom";
import { isSensitivePage, sanitizeCaptureUrl, stripPersonalText } from "@/lib/companion/guard";

const NOW = new Date("2026-10-05T10:00:00Z");
const fx = (name: string) => readFileSync(join(process.cwd(), "tests/fixtures/companion", name), "utf8");
const docOf = (html: string) => parseHTML(html).document as unknown as Document;
const PERSONAL = ["Jane", "Testperson", "W1A 1AA", "reviewer@example.com", "Reviewer Realname", "Another Person", "secret search history", "261-0000000", "customer@example.com", "hunter2"];

describe("privacy guard", () => {
  it("refuses checkout, basket, sign-in, account and payment pages", () => {
    for (const u of [
      "https://www.amazon.co.uk/gp/buy/spc/handlers/display.html",
      "https://www.amazon.co.uk/gp/cart/view.html",
      "https://www.amazon.co.uk/ap/signin?openid=x",
      "https://www.amazon.co.uk/gp/css/order-history",
      "https://www.ebay.co.uk/mye/myebay/summary",
      "https://signin.ebay.co.uk/ws/eBayISAPI.dll?SignIn",
      "https://pay.ebay.co.uk/rxo?action=view",
      "https://shop.example.com/checkout/payment",
      "https://shop.example.com/account/addresses",
      "https://accounts.google.com/signin",
    ])
      expect(isSensitivePage(u).sensitive, u).toBe(true);
    for (const u of ["https://www.amazon.co.uk/dp/B0PETLIB01", "https://www.ebay.co.uk/itm/123456789012", "https://trends.google.co.uk/trends/explore?q=cat+fountain"]) expect(isSensitivePage(u).sensitive, u).toBe(false);
  });

  it("canonicalises URLs and drops tracking, session and credential parts", () => {
    const a = sanitizeCaptureUrl("https://user:pw@www.amazon.co.uk/PETLIBRO-Fountain/dp/B0PETLIB01/ref=sr_1_3?keywords=cat&tag=aff-21&psc=1#reviews");
    expect(a).toEqual({ ok: true, url: "https://www.amazon.co.uk/dp/B0PETLIB01", domain: "amazon.co.uk" });
    const e = sanitizeCaptureUrl("https://www.ebay.co.uk/itm/Cat-Fountain/123456789012?hash=item1c&_trkparms=x");
    expect(e.ok && e.url).toBe("https://www.ebay.co.uk/itm/123456789012");
    const g = sanitizeCaptureUrl("https://shop.example.co.uk/p/bowl?sku=HP-1&utm_source=x&session=abc&token=t&email=a@b.c");
    expect(g.ok && g.url).toBe("https://shop.example.co.uk/p/bowl?sku=HP-1");
    const t = sanitizeCaptureUrl("https://trends.google.co.uk/trends/explore?q=cat%20fountain&geo=GB&date=today%2012-m&hl=en-GB");
    expect(t.ok && t.url).toBe("https://trends.google.co.uk/trends/explore?q=cat+fountain&geo=GB&date=today+12-m");
    for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "http://localhost:3000/dashboard", "http://192.168.1.10/item", "http://10.0.0.5/", "https://intranet.corp/p", "not a url"]) expect(sanitizeCaptureUrl(bad).ok, bad).toBe(false);
  });

  it("keeps the seller filter on public eBay search pages (so seller captures stay seller-scoped)", () => {
    const active = sanitizeCaptureUrl("https://www.ebay.co.uk/sch/i.html?_ssn=homeharbour_uk&_ipg=240&utm_source=x");
    expect(active.ok && active.url).toBe("https://www.ebay.co.uk/sch/i.html?_ssn=homeharbour_uk&_ipg=240");
    const sold = sanitizeCaptureUrl("https://www.ebay.co.uk/sch/i.html?_ssn=homeharbour_uk&_nkw=usb+cable&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240");
    expect(sold.ok && sold.url).toContain("_ssn=homeharbour_uk");
    expect(sold.ok && sold.url).toContain("LH_Sold=1");
  });

  it("strips delivery addresses, postcodes, emails and phone numbers from text", () => {
    expect(stripPersonalText("FREE delivery Thursday, 8 October. Deliver to Jane Testperson - London W1A 1AA")).toBe("FREE delivery Thursday, 8 October");
    expect(stripPersonalText("Call 07700 900123 or mail jane@example.com")).toBe("Call or mail");
    expect(stripPersonalText("Deliver to Jane")).toBeNull();
    expect(stripPersonalText("Only 3 left in stock.")).toBe("Only 3 left in stock.");
  });
});

describe("parsers", () => {
  it("reads prices, stars, counts and delivery dates", () => {
    expect(parseAmount("£1,234.56")).toBe(1234.56);
    expect(parseAmount("12,99 €")).toBe(12.99);
    expect(parseAmount("US $19.99")).toBe(19.99);
    expect(parseStars("4.4 out of 5 stars")).toBe(4.4);
    expect(parseStars("4,5 von 5 Sternen")).toBe(4.5);
    expect(parseCount("12,483 ratings")).toBe(12483);
    expect(deliveryDays("FREE delivery Thursday, 8 October", NOW)).toEqual({ min: 3, max: 3 });
    expect(deliveryDays("Delivery 9 - 14 Oct", NOW)).toEqual({ min: 4, max: 9 });
    expect(deliveryDays("FREE delivery tomorrow", NOW)).toEqual({ min: 1, max: 1 });
    expect(deliveryDays("Usually dispatched in 3 to 5 days", NOW)).toEqual({ min: 3, max: 5 });
  });

  it("never turns a stale delivery date into a year-long delivery (a date already passed is unknown)", () => {
    const later = new Date("2026-10-13T22:30:00Z");
    expect(deliveryDays("FREE delivery Thursday, 8 October", later)).toEqual({ min: null, max: null });
    // the year boundary still works: a January date read in late December
    expect(deliveryDays("FREE delivery Saturday, 3 January", new Date("2026-12-30T10:00:00Z"))).toEqual({ min: 4, max: 4 });
    expect(deliveryDays("Usually dispatched within 1 to 400 days", NOW)).toEqual({ min: null, max: null });
    expect(deliveryDays("Delivery 120 days", NOW)).toEqual({ min: null, max: null });
  });

  it("validates a star histogram and rejects unreliable ones instead of showing wrong numbers", () => {
    expect(validateStarDistribution([{ star: 5, pct: 68 }, { star: 4, pct: 15 }, { star: 3, pct: 7 }, { star: 2, pct: 3 }, { star: 1, pct: 7 }])).toEqual({ distribution: { 5: 68, 4: 15, 3: 7, 2: 3, 1: 7 }, rejected: null });
    // the reported bug: every level showing the same %
    const same = validateStarDistribution([5, 4, 3, 2, 1].map((star) => ({ star, pct: 68 })));
    expect(same.distribution).toBeNull();
    expect(same.rejected).toMatch(/add up to 340%/);
    expect(validateStarDistribution([{ star: 5, pct: 40 }, { star: 4, pct: 40 }, { star: 3, pct: 40 }]).rejected).toMatch(/more than 100%/);
    expect(validateStarDistribution([{ star: 5, pct: 30 }, { star: 4, pct: 30 }, { star: 3, pct: 30 }]).rejected).toMatch(/same 30%/);
    expect(validateStarDistribution([{ star: 5, pct: 68 }, { star: 5, pct: 15 }, { star: 3, pct: 7 }]).rejected).toMatch(/read twice/);
    expect(validateStarDistribution([{ star: 5, pct: 68 }, { star: 4, pct: 15 }]).rejected).toMatch(/fewer than three/);
    expect(validateStarDistribution([])).toEqual({ distribution: null, rejected: null });
    // rounding on the page: 99–101% is normal
    expect(validateStarDistribution([{ star: 5, pct: 61 }, { star: 4, pct: 20 }, { star: 3, pct: 9 }, { star: 2, pct: 4 }, { star: 1, pct: 7 }]).distribution).not.toBeNull();
  });

  it("reads one histogram row from text, aria-label, link target or meter — never the star number as the %", () => {
    expect(starRow("5 star 68%", "", "", null)).toEqual({ star: 5, pct: 68 });
    expect(starRow("4 star", "15 percent of reviews have 4 stars", "", null)).toEqual({ star: 4, pct: 15 });
    expect(starRow("", "3 stars represent 7% of rating", "", null)).toEqual({ star: 3, pct: 7 });
    expect(starRow("2 star", "", "/product-reviews/B0X?filterByStar=two_star", "3%")).toEqual({ star: 2, pct: 3 });
    expect(starRow("", "", "/product-reviews/B0X?filterByStar=one_star", "7")).toEqual({ star: 1, pct: 7 });
    expect(starRow("5 star", "", "", null)).toBeNull(); // no percentage anywhere → not guessed
  });
});

describe("Amazon adapter", () => {
  const url = "https://www.amazon.co.uk/PETLIBRO-Stainless-Fountain/dp/B0PETLIB01/ref=sr_1_1?tag=x";

  it("captures the visible product data needed for supplier cost, delivery, availability and reviews", () => {
    const r = extractCapture(docOf(fx("amazon-product.html")), url, { now: NOW });
    if (!r.ok) throw new Error(r.reason);
    const d = r.draft;
    expect(pickAdapter(url).id).toBe("amazon");
    expect(d.adapter.id).toBe("amazon");
    expect(d.pageType).toBe("product");
    expect(d.source).toMatchObject({ url: "https://www.amazon.co.uk/dp/B0PETLIB01", domain: "amazon.co.uk" });
    expect(d.product).toMatchObject({
      title: "PETLIBRO Stainless Steel Cat Water Fountain 2L, Ultra Quiet Pump, Dishwasher Safe",
      asin: "B0PETLIB01",
      brand: "PETLIBRO",
      price: 24.99,
      previousPrice: 32.99,
      currency: "GBP",
      availability: "low_stock",
      availabilityText: "Only 3 left in stock.",
      deliveryEstimate: "FREE delivery Thursday, 8 October",
      deliveryDaysMax: 3,
      shippingCost: 0,
      seller: "Petlibro UK Store",
      starRating: 4.4,
      reviewCount: 12483,
      variation: "Silver / 2L",
      salesIndicator: "1K+ bought in past month",
      category: "Pet Supplies › Cats › Feeding & Watering Supplies › Fountains",
      imageUrl: "https://m.media-amazon.com/images/I/61petlibro._AC_SL1500_.jpg",
    });
    expect(d.product?.features).toHaveLength(3);
    expect(d.reviews?.distribution).toEqual({ 5: 68, 4: 15, 3: 7, 2: 3, 1: 7 });
    expect(d.reviews?.excerpts ?? []).toEqual([]); // opt-in only
    expect(d.supplier).toMatchObject({ name: "Amazon UK", price: 24.99, postage: 0, availability: "low_stock" });
    // provenance per field
    expect(d.fieldOrigins["product.price"]).toBe("observed");
    expect(d.fieldOrigins["product.availability"]).toBe("inferred");
    expect(d.fieldOrigins["product.deliveryDaysMax"]).toBe("inferred");
    expect(d.fieldOrigins["product.shippingCost"]).toBe("inferred");
    expect(d.unavailable).toContain("product.sellerRating");
    expect(d.confidence).toBe(1);
  });

  it("never captures the delivery-location widget, account name, basket, form fields or reviewer names", () => {
    const r = extractCapture(docOf(fx("amazon-product.html")), url, { now: NOW, includeReviewExcerpts: true });
    if (!r.ok) throw new Error(r.reason);
    const out = JSON.stringify(r.draft);
    for (const p of PERSONAL) expect(out, p).not.toContain(p);
    expect(r.draft.reviews?.excerpts).toEqual(["Very quiet and easy to clean. My cats love it. Email me at", "Pump stopped working after 2 months, had to return it."]);
  });

  it("handles unavailable products and missing fields without inventing values", () => {
    const r = extractCapture(docOf(fx("amazon-unavailable.html")), "https://www.amazon.co.uk/dp/B0MYSTERY1", { now: NOW });
    if (!r.ok) throw new Error(r.reason);
    expect(r.draft.product?.availability).toBe("out_of_stock");
    expect(r.draft.product?.price ?? null).toBeNull();
    expect(r.draft.product?.currency ?? null).toBeNull(); // no price → no inferred currency
    expect(r.draft.unavailable).toEqual(expect.arrayContaining(["product.price", "product.currency", "product.starRating", "product.reviewCount", "product.seller", "product.deliveryEstimate"]));
    expect(r.draft.confidence).toBeLessThan(0.5);
  });

  it("reads the current Amazon histogram markup (list rows with aria-labels on links)", () => {
    const rows = [[5, 61], [4, 19], [3, 9], [2, 4], [1, 7]]
      .map(([star, pct]) => `<li><span class="a-list-item"><a class="a-link-normal" aria-label="${pct} percent of reviews have ${star} stars" href="/product-reviews/B0PETLIB01?filterByStar=${["", "one", "two", "three", "four", "five"][star]}_star"><div>${star} star</div><div><div class="a-meter" role="progressbar" aria-valuenow="${pct}%"></div></div><div>${pct}%</div></a></span></li>`)
      .join("");
    const html = fx("amazon-product.html").replace(/<table id="histogramTable">[\s\S]*?<\/table>/, `<ul id="histogramTable">${rows}</ul>`);
    const r = extractCapture(docOf(html), url, { now: NOW });
    if (!r.ok) throw new Error(r.reason);
    expect(r.draft.reviews?.distribution).toEqual({ 5: 61, 4: 19, 3: 9, 2: 4, 1: 7 });
    expect(r.draft.unavailable).not.toContain("reviews.distribution");
  });

  it("drops a histogram where every level shows the same % and says why", () => {
    const html = fx("amazon-product.html").replace(/<table id="histogramTable">[\s\S]*?<\/table>/, `<table id="histogramTable">${[5, 4, 3, 2, 1].map((s) => `<tr aria-label="${s} stars represent 68% of rating"><td>${s} star</td><td>68%</td></tr>`).join("")}</table>`);
    const r = extractCapture(docOf(html), url, { now: NOW });
    if (!r.ok) throw new Error(r.reason);
    expect(r.draft.reviews?.distribution ?? null).toBeNull();
    expect(r.draft.reviews?.averageRating).toBe(4.4); // the rest of the review summary is kept
    expect(r.draft.unavailable).toContain("reviews.distribution");
    expect(r.draft.notes).toMatch(/Rating distribution not captured/);
  });

  it("refuses Amazon checkout and sign-in pages", () => {
    const r = extractCapture(docOf(fx("amazon-product.html")), "https://www.amazon.co.uk/gp/buy/spc/handlers/display.html", { now: NOW });
    expect(r).toMatchObject({ ok: false, blocked: true });
  });
});

describe("generic, eBay listing and Google Trends adapters", () => {
  it("reads schema.org Product JSON-LD (inside @graph) and never form fields", () => {
    const r = extractCapture(docOf(fx("shop-jsonld.html")), "https://shop.example.co.uk/p/bamboo-bowl?utm_source=mail", { now: NOW });
    if (!r.ok) throw new Error(r.reason);
    expect(r.draft.adapter.id).toBe("generic");
    expect(r.draft.product).toMatchObject({ title: "Bamboo Raised Cat Bowl Set (2 bowls)", sku: "HP-BOWL-2", gtin: "5012345678900", brand: "Happy Paws", price: 14.5, currency: "GBP", availability: "in_stock", shippingCost: 2.99, seller: "Happy Paws Ltd", starRating: 4.6, reviewCount: 212 });
    expect(r.draft.supplier?.name).toBe("Happy Paws Shop");
    const out = JSON.stringify(r.draft);
    expect(out).not.toContain("customer@example.com");
    expect(out).not.toContain("hunter2");
  });

  it("falls back to OpenGraph product meta tags", () => {
    const r = extractCapture(docOf(fx("shop-opengraph.html")), "https://potshop.example.com/pot-green", { now: NOW });
    if (!r.ok) throw new Error(r.reason);
    expect(r.draft.product).toMatchObject({ title: "Ceramic Plant Pot – Green", price: 19, currency: "EUR", imageUrl: "https://potshop.example.com/pot.jpg" });
  });

  it("survives malformed JSON-LD, lists what's missing, and uses the user's selection for the price", () => {
    const doc = docOf(fx("shop-malformed.html"));
    const r = extractCapture(doc, "https://broken.example.org/candle", { now: NOW });
    if (!r.ok) throw new Error(r.reason);
    expect(r.draft.product?.title).toBe("Handmade Candle");
    expect(r.draft.product?.price ?? null).toBeNull();
    expect(r.draft.unavailable).toEqual(expect.arrayContaining(["product.price", "product.currency"]));
    const s = extractCapture(doc, "https://broken.example.org/candle", { now: NOW, selection: "Now only £12.00 — call 07700 900123" });
    if (!s.ok) throw new Error(s.reason);
    expect(s.draft.captureMethod).toBe("user_selection");
    expect(s.draft.product?.price).toBe(12);
    expect(s.draft.product?.currency).toBe("GBP");
    expect(s.draft.notes).not.toContain("07700");
  });

  it("captures a visible eBay listing (sold count only because the page shows it)", () => {
    const r = extractCapture(docOf(fx("ebay-listing.html")), "https://www.ebay.co.uk/itm/Cat-Water-Fountain/123456789012?hash=x", { now: NOW });
    if (!r.ok) throw new Error(r.reason);
    expect(r.draft.adapter.id).toBe("ebay_listing");
    expect(r.draft.pageType).toBe("listing");
    expect(r.draft.listing).toMatchObject({ title: "Cat Water Fountain 2L Stainless Steel Quiet", listingId: "123456789012", price: 21.99, postage: 0, currency: "GBP", condition: "Brand New", seller: "petstuff_uk", sellerFeedbackPct: 99.4, sellerFeedbackScore: 8412, soldIndicator: "More than 10 available 47 sold", soldCount: 47 });
    expect(r.draft.fieldOrigins["listing.soldCount"]).toBe("inferred");
    expect(JSON.stringify(r.draft)).not.toContain("Hi Jane");
  });

  it("Google Trends: query/region/period from the address; values listed as unavailable", () => {
    const r = extractCapture(docOf("<html><head><title>cat fountain - Explore - Google Trends</title></head><body></body></html>"), "https://trends.google.co.uk/trends/explore?q=cat%20fountain&geo=GB", { now: NOW });
    if (!r.ok) throw new Error(r.reason);
    expect(r.draft.trend).toMatchObject({ query: "cat fountain", region: "GB", period: "past 12 months" });
    expect(r.draft.fieldOrigins["trend.period"]).toBe("inferred");
    expect(r.draft.unavailable).toContain("trend.values");
  });
});

describe("capture contract", () => {
  const base = () => {
    const r = extractCapture(docOf(fx("amazon-product.html")), "https://www.amazon.co.uk/dp/B0PETLIB01", { now: NOW });
    if (!r.ok) throw new Error(r.reason);
    const { adapter, ...rest } = r.draft;
    return { contractVersion: 1, userInitiated: true, captureId: "6f1c2b9e-4d1a-4c8e-9b7a-2f3e4d5c6b7a", ...rest, adapter: { id: adapter.id, version: adapter.version } };
  };

  it("accepts an adapter draft and strips unknown keys", () => {
    const parsed = browserCaptureSchema.parse({ ...base(), product: { ...base().product, buyerAddress: "1 Example Street", password: "x" }, cookies: "session=abc" });
    expect(JSON.stringify(parsed)).not.toContain("Example Street");
    expect(JSON.stringify(parsed)).not.toContain("session=abc");
    expect(parsed.product?.price).toBe(24.99);
  });

  it("requires a user-initiated capture and rejects malformed values", () => {
    expect(browserCaptureSchema.safeParse({ ...base(), userInitiated: false }).success).toBe(false);
    expect(browserCaptureSchema.safeParse({ ...base(), captureId: "abc" }).success).toBe(false);
    expect(browserCaptureSchema.safeParse({ ...base(), product: { ...base().product, price: -3 } }).success).toBe(false);
    expect(browserCaptureSchema.safeParse({ ...base(), product: { ...base().product, imageUrl: "javascript:alert(1)" } }).success).toBe(false);
    expect(browserCaptureSchema.safeParse({ ...base(), confidence: 3 }).success).toBe(false);
  });

  it("summarises provenance and completeness", () => {
    expect(captureCategory("page_adapter", { "product.price": "observed", "product.title": "observed", "product.brand": "user_supplied" })).toBe("DIRECTLY_OBSERVED");
    expect(captureCategory("page_adapter", { "product.price": "user_supplied", "product.title": "user_supplied", "product.brand": "observed" })).toBe("USER_SUPPLIED");
    expect(captureCategory("manual_entry", { "product.price": "observed" })).toBe("USER_SUPPLIED");
    expect(completeness({ product: { title: "x", price: 1, currency: "GBP" } }, "generic")).toEqual({ missing: [], confidence: 1 });
    expect(completeness({ product: { title: "x" } }, "generic").missing).toEqual(["product.price", "product.currency"]);
  });
});
