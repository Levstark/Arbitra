import { calculateProfit } from './profit';
import type { FeeSettings } from './settings';

/** The matcher reserves 90+ for an identifier match; missing conflicts alone is not identity. */
export function isExactSupplierMatch(match: { matchScore: number; differences: string[] }) {
  return match.matchScore >= 90 && match.differences.length === 0;
}

export function supplierEconomics(
  listing: { price: number; shipping: number | null; currency: string },
  supplier: { price: number | null; shipping: number | null; currency: string },
  fees: FeeSettings,
) {
  const missing: string[] = [];
  if (listing.currency !== 'GBP' || supplier.currency !== 'GBP') missing.push('A verified GBP quote is required; currencies are not converted automatically.');
  if (supplier.price == null) missing.push('Supplier price not measured.');
  if (supplier.shipping == null) missing.push('Supplier delivery cost not measured.');
  if (listing.shipping == null) missing.push('Competitor postage charge not measured.');
  if (fees.postageCostPerOrder == null) missing.push('Set your postage cost in Settings.');
  const deliveredCost = supplier.price != null && supplier.shipping != null ? supplier.price + supplier.shipping : null;
  const sellPrice = listing.shipping == null ? null : listing.price + listing.shipping;
  const result = missing.length ? null : calculateProfit({
    supplierPrice: supplier.price!, supplierShipping: supplier.shipping!,
    salePrice: listing.price, postageCharged: listing.shipping!,
    shippingCost: fees.postageCostPerOrder!, fees,
  });
  return {
    deliveredCost, sellPrice,
    priceDifference: !missing.length && deliveredCost != null && sellPrice != null ? Math.round((sellPrice-deliveredCost)*100)/100 : null,
    estimatedProfit: result?.profit ?? null,
    estimatedMarginPct: result?.marginPct ?? null,
    profitLimitations: missing,
  };
}
