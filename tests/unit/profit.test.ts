import { describe, expect, it } from "vitest";
import { calculateFees, calculateProfit, solvePrice } from "@/lib/domain/profit";
import { DEFAULT_FEES, type FeeSettings } from "@/lib/domain/settings";

const fees: FeeSettings = { ...DEFAULT_FEES };

describe("profit calculator", () => {
  it("applies eBay UK business fees with VAT on fees", () => {
    const f = calculateFees(22.99, fees);
    // 12.9% + 0.35% of £22.99 + £0.40 per order (> £10), plus 20% VAT
    expect(f.finalValueFee).toBeCloseTo(2.97, 2);
    expect(f.perOrderFee).toBe(0.4);
    expect(f.total).toBeCloseTo((22.99 * 0.1325 + 0.4) * 1.2, 2);
  });

  it("uses the small per-order fee at or below the threshold", () => {
    expect(calculateFees(9.99, fees).perOrderFee).toBe(0.3);
  });

  it("calculates profit, margin and ROI", () => {
    const r = calculateProfit({ supplierPrice: 10, salePrice: 22.99, otherCosts: 0.5, fees });
    expect(r.profit).toBeCloseTo(22.99 - r.fees.total - 10.5, 2);
    expect(r.marginPct).toBeCloseTo((r.profit / 22.99) * 100, 1);
    expect(r.roiPct).toBeCloseTo((r.profit / 10.5) * 100, 0);
  });

  it("honours a fee override", () => {
    const r = calculateProfit({ supplierPrice: 10, salePrice: 22.99, otherCosts: 0.5, feeOverride: 3.1, fees });
    expect(r.profit).toBeCloseTo(9.39, 2);
    expect(r.marginPct).toBeCloseTo(40.84, 1);
  });

  it("solves break-even exactly", () => {
    const be = solvePrice({ supplierPrice: 10, otherCosts: 0.5, fees }, { profit: 0 })!;
    expect(calculateProfit({ supplierPrice: 10, otherCosts: 0.5, salePrice: be, fees }).profit).toBeCloseTo(0, 1);
  });

  it("solves target margin and profit prices", () => {
    const p = solvePrice({ supplierPrice: 10, fees }, { marginPct: 25 })!;
    expect(calculateProfit({ supplierPrice: 10, salePrice: p, fees }).marginPct).toBeCloseTo(25, 0);
    const q = solvePrice({ supplierPrice: 10, fees }, { profit: 5 })!;
    expect(calculateProfit({ supplierPrice: 10, salePrice: q, fees }).profit).toBeCloseTo(5, 1);
  });

  it("returns null for an impossible margin", () => {
    expect(solvePrice({ supplierPrice: 10, fees }, { marginPct: 95 })).toBeNull();
  });

  it("deducts output VAT for VAT-registered sellers", () => {
    const vat: FeeSettings = { ...fees, vatRegistered: true };
    const r = calculateProfit({ supplierPrice: 10, salePrice: 24, fees: vat });
    expect(r.outputVat).toBeCloseTo(4, 2);
    expect(r.fees.vatOnFees).toBe(0);
  });

  it("charges nothing for UK private sellers", () => {
    const r = calculateFees(30, { ...fees, finalValueFeePct: 0, perOrderFeeSmall: 0, perOrderFeeLarge: 0, regulatoryFeePct: 0 });
    expect(r.total).toBe(0);
  });
});
