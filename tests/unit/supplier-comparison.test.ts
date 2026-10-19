import { describe, expect, it } from 'vitest';
import { isExactSupplierMatch, supplierEconomics } from '@/lib/domain/supplier-comparison';
import { DEFAULT_SETTINGS } from '@/lib/domain/settings';
import { calculateProfit } from '@/lib/domain/profit';
const listing = { price: 30, shipping: 2, currency: 'GBP' };
const supplier = { price: 10, shipping: 3, currency: 'GBP' };
const fees = { ...DEFAULT_SETTINGS.fees, postageCostPerOrder: 4, otherCostsPerOrder: 1 };
describe('supplier comparison reliability', () => {
  it('does not call a title-only match identical', () => {
    expect(isExactSupplierMatch({matchScore:89,differences:[]})).toBe(false);
    expect(isExactSupplierMatch({matchScore:95,differences:['Different pack size']})).toBe(false);
    expect(isExactSupplierMatch({matchScore:95,differences:[]})).toBe(true);
  });
  it('includes delivered cost, seller postage and configured expenses', () => {
    const result = supplierEconomics(listing,supplier,fees);
    const expected = calculateProfit({salePrice:30,postageCharged:2,supplierPrice:10,supplierShipping:3,shippingCost:4,fees});
    expect(result).toMatchObject({deliveredCost:13,sellPrice:32,estimatedProfit:expected.profit,estimatedMarginPct:expected.marginPct,profitLimitations:[]});
    expect(result.estimatedProfit).toBeLessThan(calculateProfit({salePrice:32,supplierPrice:10,fees}).profit);
  });
  it.each(['supplier','listing','own'] as const)('unknown %s shipping is not free shipping', kind => {
    const result=supplierEconomics(kind==='listing'?{...listing,shipping:null}:listing,kind==='supplier'?{...supplier,shipping:null}:supplier,kind==='own'?{...fees,postageCostPerOrder:null}:fees);
    expect(result.estimatedProfit).toBeNull();
    expect(result.profitLimitations.length).toBeGreaterThan(0);
  });
  it('accepts explicitly confirmed zero shipping', () => {
    expect(supplierEconomics({...listing,shipping:0},{...supplier,shipping:0},{...fees,postageCostPerOrder:0}).estimatedProfit).not.toBeNull();
  });
  it('never subtracts unconverted foreign quotes from GBP revenue', () => {
    expect(supplierEconomics(listing,{...supplier,currency:'USD'},fees).estimatedProfit).toBeNull();
    expect(supplierEconomics({...listing,currency:'EUR'},supplier,fees).priceDifference).toBeNull();
  });
});
