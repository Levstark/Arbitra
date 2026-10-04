import { calculateFees, type FeeBreakdown } from "@/lib/domain/profit";
import type { FeeSettings } from "@/lib/domain/settings";
import type { DataSource } from "@/lib/domain/types";

/**
 * Marketplace fee provider. Fees are an ESTIMATE built from the user's own fee
 * assumptions (Settings → Fees), defaulting to eBay UK business-seller rates.
 * eBay does not offer a public "fee quote" API for arbitrary items, so the
 * result is always labelled `estimated`, never presented as eBay's figure.
 */

export interface FeeEstimate {
  breakdown: FeeBreakdown;
  source: DataSource;
  basis: string;
}

export interface FeeProvider {
  estimate(totalSale: number, fees: FeeSettings): FeeEstimate;
}

export class UserAssumptionFeeProvider implements FeeProvider {
  estimate(totalSale: number, fees: FeeSettings): FeeEstimate {
    const breakdown = calculateFees(totalSale, fees);
    const parts = [
      `${fees.finalValueFeePct}% final value fee`,
      `${fees.regulatoryFeePct}% regulatory fee`,
      `£${fees.perOrderFeeSmall.toFixed(2)}/£${fees.perOrderFeeLarge.toFixed(2)} per order`,
    ];
    if (fees.promotedListingPct > 0) parts.push(`${fees.promotedListingPct}% promoted listing`);
    if (!fees.vatRegistered && fees.applyVatToFees) parts.push(`+${fees.vatRatePct}% VAT on fees`);
    return { breakdown, source: "estimated", basis: parts.join(", ") };
  }
}

export const feeProvider: FeeProvider = new UserAssumptionFeeProvider();
