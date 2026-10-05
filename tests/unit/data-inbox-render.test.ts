import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { computeOwnBusiness } from "@/lib/ingestion/own-business";
import type { ImportOutcome } from "@/lib/ingestion/outcome";
import { TooltipProvider } from "@/components/ui/tooltip";
import { OwnBusinessView } from "@/components/data-inbox/own-business-view";
import { ImportOutcomeView, ImportStats, PrivacyNote } from "@/components/data-inbox/import-summary";
import { ResearchList, SupplierList, TrendList } from "@/components/data-inbox/record-lists";
import { EvidenceBadges } from "@/components/intelligence/evidence-badge";
import { ImportedEvidenceCard } from "@/components/intelligence/opportunity/imported-evidence-card";

/** Server-render the Data Inbox pieces: nothing broken leaks out and provenance is always visible. */

const NOW = new Date("2026-10-05T10:00:00Z");
const render = (el: ReactElement) => renderToStaticMarkup(createElement(TooltipProvider, null, el));
const BAD = /\bNaN\b|\bundefined\b|Infinity|\[object Object\]|Invalid Date/;

const outcome: ImportOutcome = {
  importId: "i1",
  kind: "seller_hub_orders",
  kindLabel: "Seller Hub orders / transactions report",
  sourceType: "csv",
  fileName: "orders.csv",
  status: "completed",
  rowsTotal: 10,
  rowsImported: 7,
  rowsSkipped: 2,
  duplicates: 1,
  warnings: 3,
  issues: [{ row: 4, severity: "warning", code: "INCONSISTENT_CURRENCY", message: "USD row in a GBP report" }],
  piiColumnsRemoved: ["Buyer name", "Buyer email"],
  stale: false,
  confidence: { level: "HIGH", score: 80, reasons: ["7 supporting data points"] },
  affectedProducts: [{ id: "p1", title: "Pet fountain", isDemo: false, refreshed: true }, { id: "p2", title: "Desk fan", isDemo: true, refreshed: false }],
  createdProducts: [],
  importedAt: NOW.toISOString(),
};

describe("Data Inbox components render cleanly", () => {
  it("import result shows the five summary numbers, privacy and demo separation", () => {
    const html = render(createElement(ImportOutcomeView, { outcome }));
    expect(html).not.toMatch(BAD);
    for (const t of ["Rows imported", "Rows skipped", "Duplicates", "Warnings", "Data confidence"]) expect(html).toContain(t);
    expect(html).toContain("DEMO — shown, not combined");
    expect(html).toContain("refreshed");
    const p = render(createElement(PrivacyNote, { removed: ["Buyer name", "Buyer email"] }));
    expect(p).toContain("Buyer personal data removed on your device");
    expect(render(createElement(ImportStats, { imported: 0, skipped: 0, duplicates: 0, warnings: 0, confidence: null }))).not.toMatch(BAD);
  });

  it("own business view is labelled OWN STORE VERIFIED DATA and never guesses profit", () => {
    const ob = computeOwnBusiness({
      sales: [{ itemId: "1001", sku: "A", title: "Pet fountain", quantity: 2, unitPrice: 25, postageCharged: 0, totalPrice: 50, ebayFees: 7, adFees: null, soldViaPromoted: null, currency: "GBP", saleDate: "2026-09-20T10:00:00.000Z" }],
      listings: [],
      ads: [],
      now: NOW,
    });
    const html = render(createElement(OwnBusinessView, { ob }));
    expect(html).not.toMatch(BAD);
    expect(html).toContain("OWN STORE VERIFIED DATA");
    expect(html).toContain("Needs costs");
    const empty = render(createElement(OwnBusinessView, { ob: computeOwnBusiness({ sales: [], listings: [], ads: [], now: NOW }) }));
    expect(empty).toContain("No Seller Hub data yet");
  });

  it("record lists carry their provenance badges; trends say they are not sales", () => {
    const research = render(createElement(ResearchList, { rows: [{ id: "r", query: "pet fountain", periodLabel: "Last 90 days", avgSoldPrice: 27.99, sellThroughPct: 62, totalSold: 540, sellerCount: 38, currency: "GBP", observedAt: NOW.toISOString(), productId: null, productTitle: null, stale: false }] }));
    expect(research).toContain("EBAY PRODUCT RESEARCH");
    const supplier = render(createElement(SupplierList, { rows: [{ id: "s", supplier: "Amazon UK", title: "Pet fountain", price: 12.5, postage: null, currency: "GBP", stockStatus: "low_stock", deliveryEstimate: null, observedAt: NOW.toISOString(), productId: "p1", productTitle: "Pet fountain", stale: true }] }));
    expect(supplier).toContain("SUPPLIER OBSERVATION");
    expect(supplier).toContain("stale");
    const trends = render(createElement(TrendList, { rows: [{ id: "t", keyword: "pet fountain", geo: "GB", dateFrom: "2026-01-01T00:00:00.000Z", dateTo: "2026-10-01T00:00:00.000Z", direction: "rising", changePct: 40, latestValue: 78, points: 40, observedAt: NOW.toISOString(), productId: null, productTitle: null }] }));
    expect(trends).toContain("GOOGLE TRENDS");
    expect(trends).toContain("not sales");
    for (const h of [research, supplier, trends]) expect(h).not.toMatch(BAD);
  });

  it("evidence card shows imported data and whether it was combined", () => {
    const html = render(createElement(ImportedEvidenceCard, {
      evidence: { research: { query: "pet fountain", avgSoldPrice: 27.99, soldPriceMin: null, soldPriceMax: null, sellThroughPct: 62, totalSold: 540, sellerCount: 38, avgShipping: null, freeShippingPct: null, trend: "up", periodDays: 90, currency: "GBP", observedAt: "2026-10-03T00:00:00.000Z", confidence: 0.85 }, supplier: null, trend: null, ownSales: null },
      applied: false,
      note: "Your imported data is shown separately — it is never combined with demo data.",
      now: NOW,
    }));
    expect(html).not.toMatch(BAD);
    expect(html).toContain("Shown only — not combined");
    expect(html).toContain("EBAY PRODUCT RESEARCH");
    expect(render(createElement(ImportedEvidenceCard, { evidence: null, applied: false, note: null, now: NOW }))).toContain("Add data in the Data Inbox");
    expect(render(createElement(EvidenceBadges, { badges: ["DEMO_DATA", "nonsense"] }))).toContain("DEMO DATA");
  });
});
