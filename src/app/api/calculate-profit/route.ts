import { apiRoute, readJson } from "@/lib/api/handler";
import { calculateProfit, solvePrice } from "@/lib/domain/profit";
import { getUserContext } from "@/lib/services/settings-service";
import { calculateProfitSchema } from "@/lib/validation/schemas";

/** POST /api/calculate-profit — profit, margin, ROI, break-even and target prices from your fee settings. */
export const POST = apiRoute(async ({ req, user }) => {
  const input = calculateProfitSchema.parse(await readJson(req));
  const { settings } = await getUserContext(user.id);
  const base = {
    supplierPrice: input.supplierPrice,
    supplierShipping: input.supplierShipping,
    postageCharged: input.postageCharged,
    shippingCost: input.shippingCost,
    otherCosts: input.otherCosts,
    feeOverride: input.feeOverride ?? null,
    fees: settings.fees,
  };
  const result = calculateProfit({ ...base, salePrice: input.salePrice });
  return {
    result,
    feesSource: input.feeOverride != null ? "user" : "estimated",
    targets: {
      breakEven: result.breakEvenPrice,
      forProfit: input.desiredProfit != null ? solvePrice(base, { profit: input.desiredProfit }) : solvePrice(base, { profit: settings.minProfit }),
      forMargin: input.desiredMarginPct != null ? solvePrice(base, { marginPct: input.desiredMarginPct }) : solvePrice(base, { marginPct: settings.minMarginPct }),
      forMarkup: input.desiredMarkupPct != null ? solvePrice(base, { markupPct: input.desiredMarkupPct }) : null,
    },
  };
});
