import { formatMoney } from "@/lib/domain/format";
import { calculateProfit, solvePrice, type FeeBreakdown, type ProfitInput } from "@/lib/domain/profit";
import type { FeeSettings } from "@/lib/domain/settings";
import { round2 } from "./core";

/**
 * Profit Intelligence — per-order profit with returns, ads and what-if scenarios.
 *
 * Pure and offline. All fee, VAT and break-even maths is delegated to
 * `calculateProfit` / `solvePrice` in `@/lib/domain/profit`; this module only maps the
 * richer inputs onto them and layers returns, extra payment costs and scenarios on top:
 *
 *   saleRevenue      = salePrice + postageCharged
 *   costOfGoods      = supplierCost × (1 + supplierPriceChange%) + supplierShipping
 *   grossProfit      = saleRevenue − costOfGoods                         (before fees)
 *   estimatedNet     = calculateProfit(…).profit − saleRevenue × payment%
 *   riskAdjusted     = (1 − r) × estimatedNet − r × returnCost           (r = return rate)
 *
 * With promoted listing = fees.promotedListingPct, no returns, no packaging, no payment %,
 * no postage, `estimatedNetProfit` is exactly `calculateProfit(…).profit`.
 *
 * Missing inputs give `null` outputs (never zeros). Scenarios are labelled
 * "What-if scenario, not a forecast" — they multiply per-order figures by a chosen volume
 * and say nothing about how many sales will actually happen.
 */

export const SCENARIO_LABEL = "What-if scenario, not a forecast";
export const DEFAULT_VOLUMES = [1, 3, 5, 10];
export const SENSITIVITY_STEPS = {
  supplierPricePct: [5, 10, 15],
  salePricePct: [-5, -10],
  returnRatePct: [0, 5, 10, 15, 20],
  adRatePct: [0, 2, 5, 8, 12],
} as const;

export const RISK_ADJUSTED_NOTE =
  "Risk-adjusted profit = (1 − return rate) × net profit − return rate × cost per return. It is the expected profit per order once a reserve for returns is set aside. It assumes a returned order earns nothing (the buyer is refunded, the item can be resold and the selling fees on it are credited back — check eBay's current policy) and costs you the return cost. If returns can't be resold or fees aren't credited, raise the cost per return.";

export const PAYMENT_FEES_NOTE =
  "eBay UK managed payments processing is included in the final value fee, so no separate payment fee is added. Use “extra payment costs” only for any other payment-related charges (default 0%).";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ProfitIntelInput {
  /** Supplier item price (before the what-if change). */
  supplierCost: number | null | undefined;
  /** Supplier delivery charge to you / the buyer (dropshipping). */
  supplierShipping?: number | null;
  /** Item price the buyer pays. */
  salePrice: number | null | undefined;
  /** Postage charged to the buyer on top of the sale price (0 = free postage). */
  postageCharged?: number | null;
  /** Your own postage cost per order (usually 0 when dropshipping). */
  ownPostageCost?: number | null;
  packagingCost?: number | null;
  otherCosts?: number | null;
  fees: FeeSettings;
  /** Promoted listing ad rate %; overrides `fees.promotedListingPct` when given. */
  adRatePct?: number | null;
  /** Expected % of orders returned (0–100). */
  returnRatePct?: number | null;
  /** Cost of one return. Default (an assumption) = own postage + packaging. */
  returnCostPerReturn?: number | null;
  /** Extra payment-related % of the total sale (eBay UK managed payments are already in the FVF). */
  paymentCostPct?: number | null;
  /** What-if change to the supplier price, e.g. 10 = +10%. */
  supplierPriceChangePct?: number | null;
  minProfit?: number | null;
  minMarginPct?: number | null;
  /** Only used to format amounts in warnings/assumptions (default GBP). */
  currency?: string;
}

export interface ResolvedProfitInputs {
  /** Supplier price as entered (null = missing). */
  baseSupplierCost: number | null;
  /** Supplier price after the what-if change (null = missing). */
  supplierCost: number | null;
  supplierShipping: number;
  salePrice: number | null;
  postageCharged: number;
  ownPostageCost: number;
  packagingCost: number;
  otherCosts: number;
  adRatePct: number;
  returnRatePct: number;
  returnCostPerReturn: number;
  /** True when the return cost is the default assumption (own postage + packaging). */
  returnCostAssumed: boolean;
  paymentCostPct: number;
  supplierPriceChangePct: number;
  minProfit: number | null;
  minMarginPct: number | null;
}

export interface ProfitFeeBreakdown {
  finalValueFee: number;
  regulatoryFee: number;
  perOrderFee: number;
  /** Promoted listing ad fee. */
  adFee: number;
  vatOnFees: number;
  /** All eBay charges (incl. VAT on fees when applicable). */
  ebayFeesTotal: number;
  /** Extra payment-related costs (paymentCostPct × total sale). */
  paymentCost: number;
  /** eBay fees + extra payment costs. */
  totalFees: number;
  /** VAT due on the sale (VAT-registered sellers only). */
  outputVat: number;
  /** Supplier VAT reclaimed (VAT-registered and reclaimable only). */
  inputVat: number;
  rates: { finalValueFeePct: number; regulatoryFeePct: number; adRatePct: number; paymentCostPct: number; vatOnFeesPct: number | null };
}

export type ProfitWarningSeverity = "critical" | "warning" | "info";

export interface ProfitWarning {
  code:
    | "MISSING_SUPPLIER_COST"
    | "MISSING_SALE_PRICE"
    | "INVALID_INPUT"
    | "NEGATIVE_PROFIT"
    | "BELOW_MIN_PROFIT"
    | "BELOW_MIN_MARGIN"
    | "RETURNS_MAKE_LOSS"
    | "MIN_VIABLE_UNREACHABLE"
    | "NO_GOALS";
  severity: ProfitWarningSeverity;
  message: string;
}

export interface ProfitIntelligence {
  inputs: ResolvedProfitInputs;
  /** True when supplier cost and sale price are both known. */
  complete: boolean;
  /** Human-readable names of missing required inputs. */
  missing: string[];
  /** Optional costs that were NOT given and are therefore left out of the profit (never assumed free). */
  excludes: string[];
  saleRevenue: number | null;
  costOfGoods: number | null;
  /** Sale revenue − cost of goods, before fees, VAT, postage and packaging. */
  grossProfit: number | null;
  /** Cost of goods + own postage + packaging + other costs. */
  totalCosts: number | null;
  fees: ProfitFeeBreakdown | null;
  estimatedNetProfit: number | null;
  /** Net profit ÷ sale revenue (incl. postage charged), %. */
  marginPct: number | null;
  /** Net profit ÷ total costs, %. */
  roiPct: number | null;
  breakEvenPrice: number | null;
  priceForMinProfit: number | null;
  priceForMinMargin: number | null;
  /** Lowest sale price meeting BOTH the minimum profit and the minimum margin. */
  minimumViablePrice: number | null;
  /** Lowest sale price where the risk-adjusted profit is ≥ 0. */
  riskAdjustedBreakEvenPrice: number | null;
  /** Return rate × cost per return. */
  returnReservePerOrder: number | null;
  riskAdjustedProfit: number | null;
  riskAdjustedNote: string;
  meetsMinProfit: boolean | null;
  meetsMinMargin: boolean | null;
  assumptions: string[];
  warnings: ProfitWarning[];
}

export interface ScenarioAmounts {
  net: number | null;
  riskAdjusted: number | null;
}

export interface VolumeScenario {
  salesPerDay: number;
  label: typeof SCENARIO_LABEL;
  daily: ScenarioAmounts;
  /** 7 days. */
  weekly: ScenarioAmounts;
  /** 30 days. */
  monthly: ScenarioAmounts;
}

export interface SensitivityRow {
  key: string;
  /** e.g. "+10%", "5%" */
  label: string;
  /** The varied parameter's value (supplier price, sale price, return rate % or ad rate %). */
  parameterValue: number | null;
  netProfit: number | null;
  marginPct: number | null;
  riskAdjustedProfit: number | null;
  deltaNet: number | null;
  deltaMarginPts: number | null;
  deltaRiskAdjusted: number | null;
  /** True when this row equals the base case. */
  isBase: boolean;
}

export interface SensitivityTable {
  key: "supplierPrice" | "salePrice" | "returnRate" | "adRate";
  title: string;
  parameterLabel: string;
  rows: SensitivityRow[];
}

export interface SensitivityTables {
  label: typeof SCENARIO_LABEL;
  base: { netProfit: number | null; marginPct: number | null; riskAdjustedProfit: number | null };
  supplierPrice: SensitivityTable;
  salePrice: SensitivityTable;
  returnRate: SensitivityTable;
  adRate: SensitivityTable;
}

// ---------------------------------------------------------------------------
// Input sanitising
// ---------------------------------------------------------------------------

const finite = (n: unknown): number | null => (typeof n === "number" && Number.isFinite(n) ? n : null);
const pctLabel = (n: number) => `${Number.isInteger(n) ? n : round2(n)}%`;
const signed = (n: number) => `${n > 0 ? "+" : ""}${pctLabel(n)}`;

function resolveInputs(input: ProfitIntelInput, warnings: ProfitWarning[]): ResolvedProfitInputs {
  const invalid = (message: string) => warnings.push({ code: "INVALID_INPUT", severity: "warning", message });

  const required = (v: unknown, name: string): number | null => {
    const n = finite(v);
    if (n !== null && n < 0) {
      invalid(`${name} can't be negative — ignored.`);
      return null;
    }
    return n;
  };
  const cost = (v: unknown, name: string): number => {
    const n = finite(v);
    if (n === null) return 0;
    if (n < 0) {
      invalid(`${name} can't be negative — treated as 0.`);
      return 0;
    }
    return n;
  };
  const pct = (v: unknown, name: string, fallback: number): number => {
    const n = finite(v);
    if (n === null) return fallback;
    if (n < 0 || n > 100) {
      invalid(`${name} must be between 0% and 100% — limited to ${n < 0 ? 0 : 100}%.`);
      return n < 0 ? 0 : 100;
    }
    return n;
  };

  const baseSupplierCost = required(input.supplierCost, "Supplier price");
  let change = finite(input.supplierPriceChangePct) ?? 0;
  if (change < -100) {
    invalid("Supplier price change can't be below −100% — limited to −100%.");
    change = -100;
  }
  const supplierCost = baseSupplierCost === null ? null : baseSupplierCost * (1 + change / 100);
  const ownPostageCost = cost(input.ownPostageCost, "Your postage cost");
  const packagingCost = cost(input.packagingCost, "Packaging cost");
  const explicitReturnCost = finite(input.returnCostPerReturn);
  let returnCostPerReturn = ownPostageCost + packagingCost;
  let returnCostAssumed = true;
  if (explicitReturnCost !== null) {
    if (explicitReturnCost < 0) invalid("Cost per return can't be negative — using the default estimate.");
    else {
      returnCostPerReturn = explicitReturnCost;
      returnCostAssumed = false;
    }
  }
  const minProfit = finite(input.minProfit);
  const minMarginPct = finite(input.minMarginPct);

  return {
    baseSupplierCost,
    supplierCost,
    supplierShipping: cost(input.supplierShipping, "Supplier delivery"),
    salePrice: required(input.salePrice, "Sale price"),
    postageCharged: cost(input.postageCharged, "Postage charged"),
    ownPostageCost,
    packagingCost,
    otherCosts: cost(input.otherCosts, "Other costs"),
    adRatePct: finite(input.adRatePct) !== null ? pct(input.adRatePct, "Ad rate", 0) : pct(input.fees.promotedListingPct, "Promoted listing rate (settings)", 0),
    returnRatePct: pct(input.returnRatePct, "Return rate", 0),
    returnCostPerReturn,
    returnCostAssumed,
    paymentCostPct: pct(input.paymentCostPct, "Extra payment costs", 0),
    supplierPriceChangePct: change,
    minProfit,
    minMarginPct,
  };
}

/** VAT multiplier eBay applies to its own fees for non-VAT-registered sellers. */
function feeVatMultiplier(fees: FeeSettings): number {
  return !fees.vatRegistered && fees.applyVatToFees ? 1 + fees.vatRatePct / 100 : 1;
}

// ---------------------------------------------------------------------------
// Main calculation
// ---------------------------------------------------------------------------

export function computeProfitIntelligence(input: ProfitIntelInput): ProfitIntelligence {
  const warnings: ProfitWarning[] = [];
  const currency = input.currency ?? "GBP";
  const money = (n: number | null) => formatMoney(n, currency);
  const r = resolveInputs(input, warnings);
  const fees = input.fees;

  // Fee settings with the chosen ad rate — the real fee breakdown uses these.
  const feesForCalc: FeeSettings = { ...fees, promotedListingPct: r.adRatePct };
  // For the price solver, extra payment % is folded into the variable fee rate. solvePrice
  // multiplies variable fees by the VAT-on-fees multiplier, so it is divided out here: the
  // payment cost itself carries no VAT. With payment 0% this is identical to feesForCalc.
  const feesForSolver: FeeSettings = { ...feesForCalc, promotedListingPct: r.adRatePct + r.paymentCostPct / feeVatMultiplier(fees) };

  const missing: string[] = [];
  if (r.supplierCost === null) missing.push("Supplier price");
  if (r.salePrice === null) missing.push("Sale price");
  const excludes: string[] = [];
  if (input.ownPostageCost === null || input.ownPostageCost === undefined) excludes.push("Your postage cost");
  if (input.supplierShipping === null) excludes.push("Supplier delivery");
  const complete = missing.length === 0;

  const costBase = (f: FeeSettings): Omit<ProfitInput, "salePrice"> | null =>
    r.supplierCost === null
      ? null
      : {
          supplierPrice: r.supplierCost,
          supplierShipping: r.supplierShipping,
          postageCharged: r.postageCharged,
          shippingCost: r.ownPostageCost,
          otherCosts: r.packagingCost + r.otherCosts,
          fees: f,
        };
  const calcBase = costBase(feesForCalc);
  const solverBase = costBase(feesForSolver);

  // Per-order figures ------------------------------------------------------------------
  const saleRevenue = r.salePrice === null ? null : round2(r.salePrice + r.postageCharged);
  const costOfGoods = r.supplierCost === null ? null : round2(r.supplierCost + r.supplierShipping);
  const grossProfit = saleRevenue !== null && costOfGoods !== null ? round2(saleRevenue - costOfGoods) : null;

  let feeBreakdown: ProfitFeeBreakdown | null = null;
  let estimatedNetProfit: number | null = null;
  let marginPct: number | null = null;
  let roiPct: number | null = null;
  let totalCosts: number | null = costOfGoods === null ? null : round2(costOfGoods + r.ownPostageCost + r.packagingCost + r.otherCosts);

  if (calcBase && r.salePrice !== null) {
    const result = calculateProfit({ ...calcBase, salePrice: r.salePrice });
    const gross = result.grossRevenue;
    const paymentCost = round2((gross * r.paymentCostPct) / 100);
    estimatedNetProfit = round2(result.profit - paymentCost);
    totalCosts = result.totalCost;
    marginPct = gross > 0 ? round2((estimatedNetProfit / gross) * 100) : null;
    roiPct = result.totalCost > 0 ? round2((estimatedNetProfit / result.totalCost) * 100) : null;
    feeBreakdown = breakdown(result.fees, paymentCost, result.outputVat, result.inputVat, r, fees);
  }

  // Target prices ------------------------------------------------------------------------
  const breakEvenPrice = solverBase ? solvePrice(solverBase, { profit: 0 }) : null;
  const priceForMinProfit = solverBase && r.minProfit !== null ? solvePrice(solverBase, { profit: r.minProfit }) : null;
  const priceForMinMargin = solverBase && r.minMarginPct !== null ? solvePrice(solverBase, { marginPct: r.minMarginPct }) : null;

  let minimumViablePrice: number | null = null;
  if (solverBase) {
    const goals = [r.minProfit !== null ? priceForMinProfit : undefined, r.minMarginPct !== null ? priceForMinMargin : undefined].filter((g) => g !== undefined);
    if (!goals.length) {
      warnings.push({ code: "NO_GOALS", severity: "info", message: "Set a minimum profit and minimum margin to calculate the minimum viable price." });
    } else if (goals.some((g) => g === null) || breakEvenPrice === null) {
      warnings.push({
        code: "MIN_VIABLE_UNREACHABLE",
        severity: "warning",
        message:
          r.minMarginPct !== null && priceForMinMargin === null
            ? `A ${pctLabel(r.minMarginPct)} margin can't be reached with these fee and VAT rates — the minimum viable price is unavailable.`
            : "No sale price covers these costs with these fee rates — the minimum viable price is unavailable.",
      });
    } else {
      minimumViablePrice = Math.max(breakEvenPrice, ...(goals as number[]));
    }
  }

  // Returns & risk ---------------------------------------------------------------------------
  const rate = r.returnRatePct / 100;
  const returnReservePerOrder = round2(rate * r.returnCostPerReturn);
  const riskAdjustedProfit = estimatedNetProfit === null ? null : round2((1 - rate) * estimatedNetProfit - rate * r.returnCostPerReturn);
  const riskAdjustedBreakEvenPrice = solverBase && rate < 1 ? solvePrice(solverBase, { profit: (rate * r.returnCostPerReturn) / (1 - rate) }) : null;

  const meetsMinProfit = estimatedNetProfit !== null && r.minProfit !== null ? estimatedNetProfit >= r.minProfit : null;
  const meetsMinMargin = marginPct !== null && r.minMarginPct !== null ? marginPct >= r.minMarginPct : null;

  // Warnings -----------------------------------------------------------------------------------
  if (r.supplierCost === null) warnings.unshift({ code: "MISSING_SUPPLIER_COST", severity: "warning", message: "Enter the supplier price to calculate profit." });
  if (r.salePrice === null)
    warnings.unshift({
      code: "MISSING_SALE_PRICE",
      severity: "warning",
      message: r.supplierCost === null ? "Enter a sale price to calculate profit." : "Enter a sale price to calculate profit — break-even and minimum viable price are shown without it.",
    });
  if (estimatedNetProfit !== null) {
    if (estimatedNetProfit < 0) {
      warnings.push({
        code: "NEGATIVE_PROFIT",
        severity: "critical",
        message: `Estimated net profit is ${money(estimatedNetProfit)} — this price loses money on every order${breakEvenPrice !== null ? ` (break-even is ${money(breakEvenPrice)})` : ""}.`,
      });
    } else if (meetsMinProfit === false) {
      warnings.push({ code: "BELOW_MIN_PROFIT", severity: "warning", message: `Estimated net profit ${money(estimatedNetProfit)} is below your minimum of ${money(r.minProfit)}.` });
    }
    if (meetsMinMargin === false && marginPct !== null) {
      warnings.push({ code: "BELOW_MIN_MARGIN", severity: estimatedNetProfit < 0 ? "critical" : "warning", message: `Margin ${marginPct.toFixed(1)}% is below your minimum of ${pctLabel(r.minMarginPct!)}.` });
    }
    if (riskAdjustedProfit !== null && riskAdjustedProfit < 0 && estimatedNetProfit >= 0) {
      warnings.push({
        code: "RETURNS_MAKE_LOSS",
        severity: "critical",
        message: `With a ${pctLabel(r.returnRatePct)} return rate the expected profit per order is ${money(riskAdjustedProfit)} — returns would turn this into a loss on average.`,
      });
    }
  }

  return {
    inputs: r,
    complete,
    missing,
    excludes,
    saleRevenue,
    costOfGoods,
    grossProfit,
    totalCosts,
    fees: feeBreakdown,
    estimatedNetProfit,
    marginPct,
    roiPct,
    breakEvenPrice,
    priceForMinProfit,
    priceForMinMargin,
    minimumViablePrice,
    riskAdjustedBreakEvenPrice,
    returnReservePerOrder: complete ? returnReservePerOrder : null,
    riskAdjustedProfit,
    riskAdjustedNote: RISK_ADJUSTED_NOTE,
    meetsMinProfit,
    meetsMinMargin,
    assumptions: assumptionsFor(r, fees, money),
    warnings,
  };
}

function breakdown(f: FeeBreakdown, paymentCost: number, outputVat: number, inputVat: number, r: ResolvedProfitInputs, fees: FeeSettings): ProfitFeeBreakdown {
  return {
    finalValueFee: f.finalValueFee,
    regulatoryFee: f.regulatoryFee,
    perOrderFee: f.perOrderFee,
    adFee: f.promotedFee,
    vatOnFees: f.vatOnFees,
    ebayFeesTotal: f.total,
    paymentCost,
    totalFees: round2(f.total + paymentCost),
    outputVat,
    inputVat,
    rates: {
      finalValueFeePct: fees.finalValueFeePct,
      regulatoryFeePct: fees.regulatoryFeePct,
      adRatePct: r.adRatePct,
      paymentCostPct: r.paymentCostPct,
      vatOnFeesPct: !fees.vatRegistered && fees.applyVatToFees ? fees.vatRatePct : null,
    },
  };
}

function assumptionsFor(r: ResolvedProfitInputs, fees: FeeSettings, money: (n: number | null) => string): string[] {
  const out: string[] = [];
  out.push(
    `eBay fees from your settings: ${pctLabel(fees.finalValueFeePct)} final value fee + ${pctLabel(fees.regulatoryFeePct)} regulatory fee on the total sale (item + postage), plus a per-order fee of ${money(fees.perOrderFeeSmall)} (orders up to ${money(fees.perOrderThreshold)}) or ${money(fees.perOrderFeeLarge)} above that.`,
  );
  if (fees.vatRegistered) {
    out.push(`VAT registered: ${pctLabel(fees.vatRatePct)} VAT included in the sale price is deducted; supplier VAT is ${fees.supplierVatReclaimable ? "reclaimed" : "not reclaimed"}.`);
  } else if (fees.applyVatToFees) {
    out.push(`Not VAT registered: ${pctLabel(fees.vatRatePct)} VAT is added to eBay fees and can't be reclaimed.`);
  } else {
    out.push("Not VAT registered; VAT on eBay fees is not applied (per your settings).");
  }
  out.push(
    r.adRatePct > 0
      ? `Promoted listing ad rate ${pctLabel(r.adRatePct)} is applied to every order — a cautious assumption, as eBay only charges it when a sale comes through the ad.`
      : "No promoted listing ad fee.",
  );
  out.push(PAYMENT_FEES_NOTE);
  if (r.paymentCostPct > 0) out.push(`Extra payment costs: ${pctLabel(r.paymentCostPct)} of the total sale (your figure, no VAT applied).`);
  out.push(
    r.returnCostAssumed
      ? `Cost per return ${money(r.returnCostPerReturn)} is an ASSUMPTION: your postage + packaging, used as a return-postage estimate. Change it if you pay for return labels or can't resell returned items.`
      : `Cost per return ${money(r.returnCostPerReturn)} (your figure).`,
  );
  if (r.supplierPriceChangePct !== 0 && r.baseSupplierCost !== null) {
    out.push(`What-if: supplier price ${signed(r.supplierPriceChangePct)} (${money(r.baseSupplierCost)} → ${money(round2(r.supplierCost ?? 0))}).`);
  }
  out.push("All figures are per order, before income tax.");
  return out;
}

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------

const scale = (perOrder: number | null, units: number) => (perOrder === null ? null : round2(perOrder * units));

/**
 * Daily / weekly (7 d) / monthly (30 d) totals at fixed sales-per-day volumes.
 * Invalid volumes (negative, non-finite) are skipped. Not a forecast.
 */
export function volumeScenarios(base: Pick<ProfitIntelligence, "estimatedNetProfit" | "riskAdjustedProfit">, volumes: number[]): VolumeScenario[] {
  return volumes
    .filter((v) => typeof v === "number" && Number.isFinite(v) && v >= 0)
    .map((v) => ({
      salesPerDay: v,
      label: SCENARIO_LABEL,
      daily: { net: scale(base.estimatedNetProfit, v), riskAdjusted: scale(base.riskAdjustedProfit, v) },
      weekly: { net: scale(base.estimatedNetProfit, v * 7), riskAdjusted: scale(base.riskAdjustedProfit, v * 7) },
      monthly: { net: scale(base.estimatedNetProfit, v * 30), riskAdjusted: scale(base.riskAdjustedProfit, v * 30) },
    }));
}

// ---------------------------------------------------------------------------
// Sensitivity
// ---------------------------------------------------------------------------

const diff = (a: number | null, b: number | null) => (a === null || b === null ? null : round2(a - b));

/** How net, margin and risk-adjusted profit move when one input changes. */
export function sensitivity(input: ProfitIntelInput): SensitivityTables {
  const base = computeProfitIntelligence(input);
  const b = base.inputs;
  const row = (key: string, label: string, parameterValue: number | null, variant: ProfitIntelInput, isBase: boolean): SensitivityRow => {
    const v = computeProfitIntelligence(variant);
    return {
      key,
      label,
      parameterValue: parameterValue === null ? null : round2(parameterValue),
      netProfit: v.estimatedNetProfit,
      marginPct: v.marginPct,
      riskAdjustedProfit: v.riskAdjustedProfit,
      deltaNet: diff(v.estimatedNetProfit, base.estimatedNetProfit),
      deltaMarginPts: diff(v.marginPct, base.marginPct),
      deltaRiskAdjusted: diff(v.riskAdjustedProfit, base.riskAdjustedProfit),
      isBase,
    };
  };

  // Supplier changes stack on top of any what-if change already applied.
  const supplierRows = SENSITIVITY_STEPS.supplierPricePct.map((p) =>
    row(`supplier+${p}`, signed(p), b.supplierCost === null ? null : b.supplierCost * (1 + p / 100), { ...input, supplierCost: b.supplierCost, supplierPriceChangePct: p }, false),
  );
  const saleRows = SENSITIVITY_STEPS.salePricePct.map((p) => {
    const price = b.salePrice === null ? null : round2(b.salePrice * (1 + p / 100));
    return row(`sale${p}`, signed(p), price, { ...input, salePrice: price }, false);
  });
  const returnRows = SENSITIVITY_STEPS.returnRatePct.map((p) => row(`returns${p}`, pctLabel(p), p, { ...input, returnRatePct: p }, p === b.returnRatePct));
  const adRows = SENSITIVITY_STEPS.adRatePct.map((p) => row(`ads${p}`, pctLabel(p), p, { ...input, adRatePct: p }, p === b.adRatePct));

  return {
    label: SCENARIO_LABEL,
    base: { netProfit: base.estimatedNetProfit, marginPct: base.marginPct, riskAdjustedProfit: base.riskAdjustedProfit },
    supplierPrice: { key: "supplierPrice", title: "Supplier price rises", parameterLabel: "Supplier price", rows: supplierRows },
    salePrice: { key: "salePrice", title: "Sale price cuts", parameterLabel: "Sale price", rows: saleRows },
    returnRate: { key: "returnRate", title: "Return rate", parameterLabel: "Return rate", rows: returnRows },
    adRate: { key: "adRate", title: "Promoted listing ad rate", parameterLabel: "Ad rate", rows: adRows },
  };
}
