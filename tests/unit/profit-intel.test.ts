import { describe, expect, it } from "vitest";
import { calculateProfit, solvePrice } from "@/lib/domain/profit";
import { DEFAULT_FEES, type FeeSettings } from "@/lib/domain/settings";
import {
  DEFAULT_VOLUMES,
  SCENARIO_LABEL,
  computeProfitIntelligence,
  sensitivity,
  volumeScenarios,
  type ProfitIntelInput,
} from "@/lib/intelligence/profit-intel";

const base: ProfitIntelInput = {
  supplierCost: 10,
  supplierShipping: 0,
  salePrice: 30,
  postageCharged: 0,
  ownPostageCost: 0,
  packagingCost: 0,
  otherCosts: 0,
  fees: DEFAULT_FEES,
  minProfit: 3,
  minMarginPct: 15,
};

/** Walk any value and collect numbers that aren't finite and strings that leak bad tokens. */
function badValues(value: unknown, path = "$"): string[] {
  if (typeof value === "number") return Number.isFinite(value) ? [] : [`${path}=${value}`];
  if (typeof value === "string") return /NaN|undefined|Infinity|\[object Object\]/.test(value) ? [`${path}="${value}"`] : [];
  if (Array.isArray(value)) return value.flatMap((v, i) => badValues(v, `${path}[${i}]`));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([k, v]) => badValues(v, `${path}.${k}`));
  return [];
}

describe("computeProfitIntelligence — compatibility with calculateProfit", () => {
  it("matches the e2e figure: supplier 10, sale 30, DEFAULT_FEES → £14.75", () => {
    const pi = computeProfitIntelligence({ ...base, adRatePct: DEFAULT_FEES.promotedListingPct, returnRatePct: 0, paymentCostPct: 0 });
    expect(pi.estimatedNetProfit).toBe(14.75);
    const legacy = calculateProfit({ supplierPrice: 10, supplierShipping: 0, salePrice: 30, otherCosts: 0, fees: DEFAULT_FEES });
    expect(pi.estimatedNetProfit).toBe(legacy.profit);
    expect(pi.breakEvenPrice).toBe(legacy.breakEvenPrice);
    expect(pi.riskAdjustedProfit).toBe(14.75);
  });

  it("equals calculateProfit exactly across many inputs and fee settings", () => {
    const feeVariants: FeeSettings[] = [
      DEFAULT_FEES,
      { ...DEFAULT_FEES, promotedListingPct: 4.5 },
      { ...DEFAULT_FEES, vatRegistered: true, supplierVatReclaimable: true },
      { ...DEFAULT_FEES, vatRegistered: true, supplierVatReclaimable: false },
      { ...DEFAULT_FEES, applyVatToFees: false },
    ];
    for (const fees of feeVariants) {
      for (const [supplier, ship, sale, other] of [
        [10, 0, 30, 0],
        [4.99, 1.5, 9.99, 0.25],
        [22.4, 0, 39.95, 1],
        [3, 0, 5, 0],
        [50, 5, 45, 0],
      ]) {
        const pi = computeProfitIntelligence({ supplierCost: supplier, supplierShipping: ship, salePrice: sale, otherCosts: other, fees, adRatePct: fees.promotedListingPct });
        const legacy = calculateProfit({ supplierPrice: supplier, supplierShipping: ship, salePrice: sale, otherCosts: other, fees });
        expect(pi.estimatedNetProfit).toBe(legacy.profit);
        expect(pi.breakEvenPrice).toBe(legacy.breakEvenPrice);
      }
    }
  });

  it("defaults the ad rate to fees.promotedListingPct and lets adRatePct override it", () => {
    const fees = { ...DEFAULT_FEES, promotedListingPct: 5 };
    const withDefault = computeProfitIntelligence({ ...base, fees });
    expect(withDefault.inputs.adRatePct).toBe(5);
    expect(withDefault.estimatedNetProfit).toBe(calculateProfit({ supplierPrice: 10, salePrice: 30, otherCosts: 0, fees }).profit);
    const overridden = computeProfitIntelligence({ ...base, fees, adRatePct: 0 });
    expect(overridden.estimatedNetProfit).toBe(14.75);
    expect(overridden.fees?.adFee).toBe(0);
  });

  it("includes postage charged, own postage and packaging the same way calculateProfit does", () => {
    const pi = computeProfitIntelligence({ ...base, postageCharged: 3.5, ownPostageCost: 2.8, packagingCost: 0.4, otherCosts: 0.1 });
    const legacy = calculateProfit({ supplierPrice: 10, salePrice: 30, postageCharged: 3.5, shippingCost: 2.8, otherCosts: 0.5, fees: DEFAULT_FEES });
    expect(pi.estimatedNetProfit).toBe(legacy.profit);
    expect(pi.saleRevenue).toBe(33.5);
    expect(pi.costOfGoods).toBe(10);
    expect(pi.grossProfit).toBe(23.5);
    expect(pi.totalCosts).toBe(13.3);
  });
});

describe("computeProfitIntelligence — outputs", () => {
  it("reports gross profit before fees, margin and ROI", () => {
    const pi = computeProfitIntelligence(base);
    expect(pi.grossProfit).toBe(20);
    expect(pi.marginPct).toBeCloseTo((14.75 / 30) * 100, 2);
    expect(pi.roiPct).toBeCloseTo(147.5, 2);
    expect(pi.fees?.ebayFeesTotal).toBe(5.25);
    expect(pi.fees?.vatOnFees).toBe(0.88);
    expect(pi.fees?.paymentCost).toBe(0);
    expect(pi.complete).toBe(true);
    expect(pi.meetsMinProfit).toBe(true);
    expect(pi.meetsMinMargin).toBe(true);
  });

  it("deducts extra payment costs (no VAT on them) and the solver agrees at break-even", () => {
    const pi = computeProfitIntelligence({ ...base, paymentCostPct: 2 });
    expect(pi.fees?.paymentCost).toBe(0.6);
    expect(pi.estimatedNetProfit).toBe(14.15);
    // At the break-even price, net profit is ~0 (within a penny of rounding).
    const atBreakEven = computeProfitIntelligence({ ...base, paymentCostPct: 2, salePrice: pi.breakEvenPrice });
    expect(Math.abs(atBreakEven.estimatedNetProfit!)).toBeLessThanOrEqual(0.01);
    expect(pi.assumptions.some((a) => /managed payments/i.test(a) && /final value fee/i.test(a))).toBe(true);
  });

  it("minimum viable price meets both goals and is never below break-even", () => {
    for (const goals of [
      { minProfit: 3, minMarginPct: 15 },
      { minProfit: 10, minMarginPct: 5 },
      { minProfit: -5, minMarginPct: 0 },
      { minProfit: 0, minMarginPct: 40 },
    ]) {
      const pi = computeProfitIntelligence({ ...base, ...goals });
      expect(pi.minimumViablePrice).not.toBeNull();
      expect(pi.minimumViablePrice!).toBeGreaterThanOrEqual(pi.breakEvenPrice!);
      const check = computeProfitIntelligence({ ...base, ...goals, salePrice: pi.minimumViablePrice });
      expect(check.estimatedNetProfit!).toBeGreaterThanOrEqual(goals.minProfit - 0.01);
      expect(check.marginPct!).toBeGreaterThanOrEqual(goals.minMarginPct - 0.05);
    }
  });

  it("minimum viable price is null with a warning when the margin goal is unreachable", () => {
    const pi = computeProfitIntelligence({ ...base, minMarginPct: 95 });
    expect(pi.minimumViablePrice).toBeNull();
    expect(pi.warnings.some((w) => w.code === "MIN_VIABLE_UNREACHABLE")).toBe(true);
  });

  it("applies the supplier price what-if", () => {
    const pi = computeProfitIntelligence({ ...base, supplierPriceChangePct: 20 });
    expect(pi.inputs.supplierCost).toBeCloseTo(12, 10);
    expect(pi.estimatedNetProfit).toBe(12.75);
    expect(pi.assumptions.some((a) => a.includes("+20%"))).toBe(true);
  });
});

describe("risk-adjusted profit", () => {
  it("follows (1 − r)·net − r·returnCost", () => {
    const pi = computeProfitIntelligence({ ...base, returnRatePct: 10, returnCostPerReturn: 4 });
    expect(pi.riskAdjustedProfit).toBe(12.88); // 0.9 × 14.75 − 0.1 × 4 = 12.875, rounded to pence
    expect(pi.returnReservePerOrder).toBe(0.4);
    expect(pi.riskAdjustedNote).toMatch(/\(1 − return rate\) × net profit − return rate × cost per return/);
    expect(pi.inputs.returnCostAssumed).toBe(false);
  });

  it("defaults the return cost to own postage + packaging and labels it as an assumption", () => {
    const pi = computeProfitIntelligence({ ...base, ownPostageCost: 3, packagingCost: 0.5, returnRatePct: 20 });
    expect(pi.inputs.returnCostPerReturn).toBe(3.5);
    expect(pi.inputs.returnCostAssumed).toBe(true);
    expect(pi.assumptions.some((a) => /ASSUMPTION/.test(a) && a.includes("£3.50"))).toBe(true);
    expect(pi.riskAdjustedProfit).toBeCloseTo(0.8 * pi.estimatedNetProfit! - 0.2 * 3.5, 2);
  });

  it("returns at 0% leave risk-adjusted profit equal to net profit", () => {
    const pi = computeProfitIntelligence({ ...base, returnRatePct: 0, returnCostPerReturn: 10 });
    expect(pi.riskAdjustedProfit).toBe(pi.estimatedNetProfit);
  });

  it("risk-adjusted break-even is at or above the plain break-even and gives ~0 expected profit", () => {
    const input = { ...base, returnRatePct: 15, returnCostPerReturn: 5 };
    const pi = computeProfitIntelligence(input);
    expect(pi.riskAdjustedBreakEvenPrice!).toBeGreaterThanOrEqual(pi.breakEvenPrice!);
    const at = computeProfitIntelligence({ ...input, salePrice: pi.riskAdjustedBreakEvenPrice });
    expect(Math.abs(at.riskAdjustedProfit!)).toBeLessThanOrEqual(0.02);
  });

  it("warns when returns turn a profit into an expected loss", () => {
    const pi = computeProfitIntelligence({ ...base, salePrice: 15, returnRatePct: 40, returnCostPerReturn: 6 });
    expect(pi.estimatedNetProfit!).toBeGreaterThan(0);
    expect(pi.riskAdjustedProfit!).toBeLessThan(0);
    expect(pi.warnings.some((w) => w.code === "RETURNS_MAKE_LOSS" && w.severity === "critical")).toBe(true);
  });
});

describe("missing inputs and warnings", () => {
  it("missing sale price → null outputs (not zeros), but break-even is still available", () => {
    const pi = computeProfitIntelligence({ ...base, salePrice: null });
    expect(pi.complete).toBe(false);
    expect(pi.missing).toContain("Sale price");
    for (const k of ["estimatedNetProfit", "grossProfit", "marginPct", "roiPct", "riskAdjustedProfit", "saleRevenue", "fees", "returnReservePerOrder", "meetsMinProfit"] as const) {
      expect(pi[k]).toBeNull();
    }
    expect(pi.breakEvenPrice).not.toBeNull();
    expect(pi.minimumViablePrice).not.toBeNull();
    expect(pi.warnings[0].code).toBe("MISSING_SALE_PRICE");
  });

  it("missing supplier price → every money output null", () => {
    const pi = computeProfitIntelligence({ ...base, supplierCost: undefined });
    expect(pi.estimatedNetProfit).toBeNull();
    expect(pi.breakEvenPrice).toBeNull();
    expect(pi.minimumViablePrice).toBeNull();
    expect(pi.costOfGoods).toBeNull();
    expect(pi.totalCosts).toBeNull();
    expect(pi.warnings.some((w) => w.code === "MISSING_SUPPLIER_COST")).toBe(true);
  });

  it("NaN / Infinity inputs are treated as missing, never propagated", () => {
    const pi = computeProfitIntelligence({ ...base, salePrice: Number.NaN, supplierShipping: Number.POSITIVE_INFINITY, returnRatePct: Number.NaN });
    expect(pi.estimatedNetProfit).toBeNull();
    expect(badValues(pi)).toEqual([]);
  });

  it("negative profit raises a critical warning", () => {
    const pi = computeProfitIntelligence({ ...base, salePrice: 11 });
    expect(pi.estimatedNetProfit!).toBeLessThan(0);
    const w = pi.warnings.find((x) => x.code === "NEGATIVE_PROFIT");
    expect(w?.severity).toBe("critical");
    expect(w?.message).toMatch(/-£\d+\.\d{2}/);
    expect(pi.meetsMinMargin).toBe(false);
  });

  it("below-minimum profit and margin produce warnings", () => {
    const pi = computeProfitIntelligence({ ...base, salePrice: 16, minProfit: 3, minMarginPct: 20 });
    expect(pi.estimatedNetProfit!).toBeGreaterThan(0);
    expect(pi.warnings.some((w) => w.code === "BELOW_MIN_MARGIN")).toBe(true);
  });

  it("invalid inputs are flagged and clamped", () => {
    const pi = computeProfitIntelligence({ ...base, returnRatePct: 150, packagingCost: -2, supplierCost: -5 });
    expect(pi.inputs.returnRatePct).toBe(100);
    expect(pi.inputs.packagingCost).toBe(0);
    expect(pi.inputs.supplierCost).toBeNull();
    expect(pi.warnings.filter((w) => w.code === "INVALID_INPUT").length).toBeGreaterThanOrEqual(3);
  });
});

describe("volume scenarios", () => {
  it("scale linearly and are labelled as what-if, not forecasts", () => {
    const pi = computeProfitIntelligence({ ...base, returnRatePct: 10, returnCostPerReturn: 4 });
    const rows = volumeScenarios(pi, DEFAULT_VOLUMES);
    expect(rows.map((r) => r.salesPerDay)).toEqual([1, 3, 5, 10]);
    const one = rows[0];
    expect(one.daily.net).toBe(14.75);
    expect(one.weekly.net).toBeCloseTo(14.75 * 7, 2);
    expect(one.monthly.net).toBeCloseTo(14.75 * 30, 2);
    for (const r of rows) {
      expect(r.label).toBe(SCENARIO_LABEL);
      expect(r.label).toBe("What-if scenario, not a forecast");
      expect(r.daily.net).toBeCloseTo(one.daily.net! * r.salesPerDay, 2);
      expect(r.monthly.net).toBeCloseTo(one.monthly.net! * r.salesPerDay, 1);
      expect(r.monthly.riskAdjusted).toBeCloseTo(pi.riskAdjustedProfit! * 30 * r.salesPerDay, 1);
    }
  });

  it("supports a custom volume and skips invalid ones", () => {
    const pi = computeProfitIntelligence(base);
    const rows = volumeScenarios(pi, [...DEFAULT_VOLUMES, 2.5, -1, Number.NaN]);
    expect(rows.map((r) => r.salesPerDay)).toEqual([1, 3, 5, 10, 2.5]);
    expect(rows[4].weekly.net).toBeCloseTo(14.75 * 2.5 * 7, 2);
  });

  it("missing inputs → null amounts, not zeros", () => {
    const rows = volumeScenarios(computeProfitIntelligence({ ...base, salePrice: null }), DEFAULT_VOLUMES);
    for (const r of rows) {
      expect(r.daily.net).toBeNull();
      expect(r.monthly.riskAdjusted).toBeNull();
    }
  });
});

describe("sensitivity tables", () => {
  const input: ProfitIntelInput = { ...base, returnRatePct: 5, returnCostPerReturn: 4, adRatePct: 2 };
  const t = sensitivity(input);

  it("supplier price rises reduce profit", () => {
    expect(t.supplierPrice.rows.map((r) => r.label)).toEqual(["+5%", "+10%", "+15%"]);
    let prev = 0;
    for (const r of t.supplierPrice.rows) {
      expect(r.deltaNet!).toBeLessThan(0);
      expect(r.deltaNet!).toBeLessThan(prev);
      expect(r.deltaRiskAdjusted!).toBeLessThan(0);
      expect(r.deltaMarginPts!).toBeLessThan(0);
      prev = r.deltaNet!;
    }
    expect(t.supplierPrice.rows[1].parameterValue).toBe(11);
    expect(t.supplierPrice.rows[1].deltaNet).toBe(-1);
  });

  it("sale price cuts reduce profit", () => {
    expect(t.salePrice.rows.map((r) => r.label)).toEqual(["-5%", "-10%"]);
    expect(t.salePrice.rows[0].parameterValue).toBe(28.5);
    for (const r of t.salePrice.rows) expect(r.deltaNet!).toBeLessThan(0);
    expect(t.salePrice.rows[1].deltaNet!).toBeLessThan(t.salePrice.rows[0].deltaNet!);
  });

  it("higher return rates lower risk-adjusted profit but not net profit", () => {
    const rows = t.returnRate.rows;
    expect(rows.map((r) => r.parameterValue)).toEqual([0, 5, 10, 15, 20]);
    for (const r of rows) expect(r.deltaNet).toBe(0);
    for (let i = 1; i < rows.length; i++) expect(rows[i].riskAdjustedProfit!).toBeLessThan(rows[i - 1].riskAdjustedProfit!);
    expect(rows.find((r) => r.isBase)?.parameterValue).toBe(5);
    expect(rows.find((r) => r.isBase)?.deltaRiskAdjusted).toBe(0);
    expect(rows[0].deltaRiskAdjusted!).toBeGreaterThan(0);
  });

  it("higher ad rates lower net profit", () => {
    const rows = t.adRate.rows;
    expect(rows.map((r) => r.parameterValue)).toEqual([0, 2, 5, 8, 12]);
    for (let i = 1; i < rows.length; i++) expect(rows[i].netProfit!).toBeLessThan(rows[i - 1].netProfit!);
    expect(rows.find((r) => r.isBase)?.parameterValue).toBe(2);
    expect(rows[0].deltaNet!).toBeGreaterThan(0);
    expect(rows[4].deltaNet!).toBeLessThan(0);
  });

  it("base matches the main calculation and nothing is NaN", () => {
    expect(t.base.netProfit).toBe(computeProfitIntelligence(input).estimatedNetProfit);
    expect(t.label).toBe(SCENARIO_LABEL);
    expect(badValues(t)).toEqual([]);
  });

  it("missing inputs → null rows", () => {
    const empty = sensitivity({ ...base, supplierCost: null, salePrice: null });
    for (const table of [empty.supplierPrice, empty.salePrice, empty.returnRate, empty.adRate]) {
      for (const r of table.rows) {
        expect(r.netProfit).toBeNull();
        expect(r.deltaNet).toBeNull();
      }
    }
    expect(badValues(empty)).toEqual([]);
  });
});

describe("solvePrice reuse", () => {
  it("break-even comes from solvePrice with the same cost base", () => {
    const pi = computeProfitIntelligence({ ...base, ownPostageCost: 2, packagingCost: 0.3 });
    expect(pi.breakEvenPrice).toBe(solvePrice({ supplierPrice: 10, supplierShipping: 0, postageCharged: 0, shippingCost: 2, otherCosts: 0.3, fees: DEFAULT_FEES }, { profit: 0 }));
  });
});
