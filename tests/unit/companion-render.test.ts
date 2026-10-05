import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CaptureRowView } from "@/lib/services/companion/capture-service";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CaptureComparison, CaptureDetail, CaptureHistory } from "@/components/companion/capture-views";
import { ProvenanceLegend } from "@/components/companion/provenance";
import { ImportedEvidenceCard } from "@/components/intelligence/opportunity/imported-evidence-card";

const render = (el: ReactElement) => renderToStaticMarkup(createElement(TooltipProvider, null, el));
const BAD = /\bNaN\b|\bundefined\b|Infinity|\[object Object\]|Invalid Date/;
const NOW = new Date("2026-10-05T10:00:00Z");

const capture = (over: Partial<CaptureRowView> = {}): CaptureRowView => ({
  id: "c1",
  captureId: "6f1c2b9e-4d1a-4c8e-9b7a-2f3e4d5c6b7a",
  sourceUrl: "https://www.amazon.co.uk/dp/B0PETLIB01",
  sourceDomain: "amazon.co.uk",
  pageTitle: "Amazon.co.uk: PETLIBRO Fountain",
  adapter: "amazon",
  pageType: "product",
  captureMethod: "page_adapter",
  provenanceCategory: "DIRECTLY_OBSERVED",
  capturedAt: NOW.toISOString(),
  status: "saved",
  productId: "p1",
  confidence: 0.88,
  fieldOrigins: { "product.title": "observed", "product.price": "observed", "product.availability": "inferred", "product.brand": "user_supplied" },
  unavailable: ["product.sellerRating"],
  payload: {
    product: { title: "PETLIBRO Fountain 2L", price: 24.99, currency: "GBP", availability: "low_stock", brand: "PETLIBRO", salesIndicator: "1K+ bought in past month" } as never,
    listing: null,
    reviews: { averageRating: 4.4, reviewCount: 12483, distribution: { 5: 68, 4: 15 }, excerpts: ["Very quiet"], positiveThemes: [], complaints: [], recurringProblems: [] } as never,
    supplier: null,
    trend: null,
    notes: null,
  },
  ...over,
});

describe("companion views render cleanly with provenance", () => {
  it("history, detail and comparison", () => {
    const h = render(createElement(CaptureHistory, { captures: [capture(), capture({ id: "c2", status: "duplicate", provenanceCategory: "USER_SUPPLIED" })], titles: new Map([["p1", "PETLIBRO Fountain 2L"]]) }));
    expect(h).not.toMatch(BAD);
    expect(h).toContain("DIRECTLY OBSERVED");
    expect(h).toContain("USER SUPPLIED");
    expect(h).toContain("duplicate");
    const d = render(createElement(CaptureDetail, { capture: capture() }));
    expect(d).not.toMatch(BAD);
    expect(d).toContain("INFERRED"); // availability was inferred
    expect(d).toContain("missing");
    expect(d).toContain("Visible indicator (not sales data)");
    const c = render(createElement(CaptureComparison, { capture: capture(), earlier: [capture({ id: "c0", capturedAt: "2026-10-01T10:00:00.000Z", payload: { ...capture().payload, product: { title: "x", price: 26.99, currency: "GBP" } as never } })] }));
    expect(c).not.toMatch(BAD);
    expect(c).toContain("£24.99");
    expect(c).toContain("£26.99");
    const legend = render(createElement(ProvenanceLegend));
    for (const t of ["DIRECTLY OBSERVED", "USER SUPPLIED", "IMPORTED", "INFERRED", "OWN STORE VERIFIED DATA"]) expect(legend).toContain(t);
  });

  it("product evidence card shows captured reviews, listings and indicators as DIRECTLY OBSERVED", () => {
    const html = render(
      createElement(ImportedEvidenceCard, {
        evidence: {
          research: null,
          supplier: null,
          trend: null,
          ownSales: null,
          reviews: { averageRating: 3.6, reviewCount: 240, distribution: null, complaints: ["Stopped working"], recurringProblems: ["Stopped working"], positiveThemes: ["Quiet"], themesOrigin: "inferred", sourceDomain: "amazon.co.uk", observedAt: "2026-10-04T10:00:00.000Z" },
          listings: { count: 3, sellers: 2, medianTotalPrice: 21.99, lowestTotalPrice: 19.5, currency: "GBP", latestObservedAt: "2026-10-04T10:00:00.000Z" },
          indicators: [{ text: "47 sold", sourceDomain: "ebay.co.uk", observedAt: "2026-10-04T10:00:00.000Z" }],
        },
        applied: true,
        note: null,
        now: NOW,
      }),
    );
    expect(html).not.toMatch(BAD);
    expect(html).toContain("DIRECTLY OBSERVED");
    expect(html).toContain("Recurring problems (INFERRED)");
    expect(html).toContain("not sold prices");
    expect(html).toContain("never converts them into sales");
  });
});
