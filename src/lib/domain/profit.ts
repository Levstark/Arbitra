import type { FeeSettings } from "./settings";

/**
 * Profit calculator.
 *
 * All maths is linear in the sale price except the per-order fee step, so
 * break-even and target prices are solved exactly rather than by trial and error.
 *
 *   gross    = salePrice + postageCharged
 *   fees     = gross × (FVF% + regulatory% + promoted%) + perOrderFee   (+ VAT on fees if not VAT registered)
 *   outVAT   = gross × r/(1+r)                       (VAT-registered only)
 *   inVAT    = supplierCost × r/(1+r)                 (VAT-registered and reclaimable only)
 *   cost     = supplierPrice + supplierShipping + ownShipping + otherCosts
 *   profit   = gross − fees − outVAT + inVAT − cost
 */

export interface ProfitInput {
  supplierPrice: number;
  supplierShipping?: number;
  salePrice: number;
  /** Postage charged to the buyer on top of the sale price (0 = free postage). */
  postageCharged?: number;
  /** Your own shipping cost if you ship the item yourself (dropshipping usually 0). */
  shippingCost?: number;
  otherCosts?: number;
  /** Override the fee estimate with a fixed amount (fields must be editable). */
  feeOverride?: number | null;
  fees: FeeSettings;
}

export interface FeeBreakdown {
  finalValueFee: number;
  regulatoryFee: number;
  perOrderFee: number;
  promotedFee: number;
  vatOnFees: number;
  total: number;
  overridden: boolean;
}

export interface ProfitResult {
  grossRevenue: number;
  fees: FeeBreakdown;
  outputVat: number;
  inputVat: number;
  totalCost: number;
  profit: number;
  marginPct: number; // profit / gross revenue
  roiPct: number; // profit / total cost
  breakEvenPrice: number | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function feeRates(fees: FeeSettings) {
  const pct = (fees.finalValueFeePct + fees.regulatoryFeePct + fees.promotedListingPct) / 100;
  const vatMult = !fees.vatRegistered && fees.applyVatToFees ? 1 + fees.vatRatePct / 100 : 1;
  const vatFrac = fees.vatRegistered ? fees.vatRatePct / (100 + fees.vatRatePct) : 0;
  return { pct, vatMult, vatFrac };
}

export function calculateFees(gross: number, fees: FeeSettings): FeeBreakdown {
  const finalValueFee = gross * (fees.finalValueFeePct / 100);
  const regulatoryFee = gross * (fees.regulatoryFeePct / 100);
  const promotedFee = gross * (fees.promotedListingPct / 100);
  const perOrderFee = gross <= 0 ? 0 : gross > fees.perOrderThreshold ? fees.perOrderFeeLarge : fees.perOrderFeeSmall;
  const exVat = finalValueFee + regulatoryFee + promotedFee + perOrderFee;
  const vatOnFees = !fees.vatRegistered && fees.applyVatToFees ? exVat * (fees.vatRatePct / 100) : 0;
  return {
    finalValueFee: round2(finalValueFee),
    regulatoryFee: round2(regulatoryFee),
    perOrderFee: round2(perOrderFee),
    promotedFee: round2(promotedFee),
    vatOnFees: round2(vatOnFees),
    total: round2(exVat + vatOnFees),
    overridden: false,
  };
}

function supplierCost(input: Pick<ProfitInput, "supplierPrice" | "supplierShipping">) {
  return input.supplierPrice + (input.supplierShipping ?? 0);
}

function totalCostOf(input: ProfitInput) {
  return supplierCost(input) + (input.shippingCost ?? 0) + (input.otherCosts ?? input.fees.otherCostsPerOrder ?? 0);
}

function inputVatOf(input: ProfitInput) {
  const f = input.fees;
  return f.vatRegistered && f.supplierVatReclaimable ? supplierCost(input) * (f.vatRatePct / (100 + f.vatRatePct)) : 0;
}

export function calculateProfit(input: ProfitInput): ProfitResult {
  const gross = input.salePrice + (input.postageCharged ?? 0);
  const fees =
    input.feeOverride !== undefined && input.feeOverride !== null
      ? { finalValueFee: 0, regulatoryFee: 0, perOrderFee: 0, promotedFee: 0, vatOnFees: 0, total: round2(input.feeOverride), overridden: true }
      : calculateFees(gross, input.fees);
  const { vatFrac } = feeRates(input.fees);
  const outputVat = gross * vatFrac;
  const inputVat = inputVatOf(input);
  const totalCost = totalCostOf(input);
  const profit = gross - fees.total - outputVat + inputVat - totalCost;
  return {
    grossRevenue: round2(gross),
    fees,
    outputVat: round2(outputVat),
    inputVat: round2(inputVat),
    totalCost: round2(totalCost),
    profit: round2(profit),
    marginPct: gross > 0 ? round2((profit / gross) * 100) : 0,
    roiPct: totalCost > 0 ? round2((profit / totalCost) * 100) : 0,
    breakEvenPrice: solvePrice(input, { profit: 0 }),
  };
}

/**
 * Solve the sale price that achieves a target.
 *  - { profit: X }   → price where profit = X
 *  - { marginPct: m } → price where profit = m% of gross revenue
 *  - { markupPct: k } → price where net profit = k% of total cost (a RETURN-ON-COST target;
 *                       the field keeps its historical name)
 * Returns null when the target is unreachable (e.g. margin ≥ 100% − fee rate).
 */
export function solvePrice(
  input: Omit<ProfitInput, "salePrice">,
  target: { profit?: number; marginPct?: number; markupPct?: number },
): number | null {
  const f = input.fees;
  const postage = input.postageCharged ?? 0;
  const cost = totalCostOf({ ...input, salePrice: 0 });
  const inVat = inputVatOf({ ...input, salePrice: 0 });
  const { pct, vatMult, vatFrac } = feeRates(f);
  const margin = (target.marginPct ?? 0) / 100;
  const requiredProfit = target.profit ?? (target.markupPct !== undefined ? (cost * target.markupPct) / 100 : 0);

  const tryWith = (perOrder: number, overrideTotal?: number) => {
    // gross × (1 − pct×vatMult − vatFrac − margin) = cost − inVat + perOrder×vatMult + requiredProfit
    const variableFees = overrideTotal !== undefined ? 0 : pct * vatMult;
    const fixedFees = overrideTotal !== undefined ? overrideTotal : perOrder * vatMult;
    const denom = 1 - variableFees - vatFrac - margin;
    if (denom <= 0) return null;
    const gross = (cost - inVat + fixedFees + requiredProfit) / denom;
    return gross;
  };

  if (input.feeOverride !== undefined && input.feeOverride !== null) {
    const gross = tryWith(0, input.feeOverride);
    return gross === null ? null : round2(Math.max(0, gross - postage));
  }

  const grossLarge = tryWith(f.perOrderFeeLarge);
  if (grossLarge === null) return null;
  if (grossLarge > f.perOrderThreshold) return round2(Math.max(0, grossLarge - postage));
  const grossSmall = tryWith(f.perOrderFeeSmall);
  if (grossSmall === null) return null;
  return round2(Math.max(0, grossSmall - postage));
}

export interface TargetPrices {
  breakEven: number | null;
  forMinProfit: number | null;
  forMinMargin: number | null;
  forMarkup: number | null;
}

export function targetPrices(
  input: Omit<ProfitInput, "salePrice">,
  goals: { minProfit: number; minMarginPct: number; markupPct?: number },
): TargetPrices {
  return {
    breakEven: solvePrice(input, { profit: 0 }),
    forMinProfit: solvePrice(input, { profit: goals.minProfit }),
    forMinMargin: solvePrice(input, { marginPct: goals.minMarginPct }),
    forMarkup: goals.markupPct !== undefined ? solvePrice(input, { markupPct: goals.markupPct }) : null,
  };
}
