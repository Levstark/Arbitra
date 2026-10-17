import { z } from "zod";

/** Request validation for every API route (shared with client forms where useful). */

const money = z.coerce.number().min(0, "Must be zero or more").max(100_000, "That amount looks too large");
const optionalMoney = z
  .union([z.literal(""), z.null(), z.undefined(), money])
  .transform((v) => (v === "" || v === undefined ? null : v));

export const manualProductSchema = z.object({
  features: z.array(z.string().trim().min(1).max(300)).max(12).optional(),
  title: z.string().trim().min(5, "Enter the product title").max(500),
  price: optionalMoney,
  shipping: optionalMoney.optional(),
  brand: z.string().trim().max(100).nullish(),
  model: z.string().trim().max(100).nullish(),
  mpn: z.string().trim().max(100).nullish(),
  gtin: z
    .string()
    .trim()
    .regex(/^\d{8,14}$/, "GTIN/EAN/UPC must be 8–14 digits")
    .nullish()
    .or(z.literal("").transform(() => null)),
  category: z.string().trim().max(120).nullish(),
  imageUrl: z.string().trim().url().max(1000).nullish().or(z.literal("").transform(() => null)),
  rating: z.preprocess((v) => v === "" ? null : v, z.coerce.number().min(0).max(5).nullish()),
  reviewCount: z.preprocess((v) => v === "" ? null : v, z.coerce.number().int().min(0).nullish()),
  prime: z.boolean().nullish(),
  availability: z.enum(["in_stock", "limited", "out_of_stock", "unknown"]).optional(),
  colour: z.string().trim().max(50).nullish(),
  size: z.string().trim().max(50).nullish(),
  packSize: z.coerce.number().int().min(1).max(1000).nullish(),
});

export const overridesSchema = z.object({
  supplierPrice: optionalMoney.optional(),
  targetSalePrice: optionalMoney.optional(),
  shippingCost: optionalMoney.optional(),
  otherCosts: optionalMoney.optional(),
});

export const analyseProductSchema = z.object({
  url: z.string().trim().min(1, "Paste an Amazon product URL").max(2048),
  manual: manualProductSchema.optional(),
  overrides: overridesSchema.optional(),
});

export const matchSchema = z.object({
  source: z.object({
    title: z.string().min(2).max(500),
    brand: z.string().max(100).nullish(),
    model: z.string().max(100).nullish(),
    gtin: z.string().max(20).nullish(),
  }),
  candidates: z
    .array(
      z.object({
        id: z.string().max(100).optional(),
        title: z.string().min(2).max(500),
        brand: z.string().max(100).nullish(),
        mpn: z.string().max(100).nullish(),
        gtin: z.string().max(20).nullish(),
        condition: z.string().max(40).nullish(),
      }),
    )
    .min(1)
    .max(100),
});

export const calculateProfitSchema = z.object({
  supplierPrice: money,
  supplierShipping: money.default(0),
  salePrice: money,
  postageCharged: money.default(0),
  shippingCost: money.default(0),
  otherCosts: money.default(0),
  feeOverride: optionalMoney.optional(),
  desiredProfit: optionalMoney.optional(),
  desiredMarginPct: z.coerce.number().min(0).max(95).nullish(),
  desiredMarkupPct: z.coerce.number().min(0).max(1000).nullish(),
});

export const watchlistSchema = z.object({
  productId: z.string().uuid(),
  note: z.string().max(500).nullish(),
});

export const ALERT_TYPES = [
  "supplier_price_below",
  "opportunity_above",
  "competitors_below",
  "margin_above",
  "out_of_stock",
  "source_price_increase",
] as const;

export const alertSchema = z
  .object({
    productId: z.string().uuid(),
    type: z.enum(ALERT_TYPES),
    threshold: z.coerce.number().min(0).max(100_000).nullish(),
  })
  .refine((a) => a.type === "out_of_stock" || a.type === "source_price_increase" || (a.threshold !== null && a.threshold !== undefined), {
    message: "This alert needs a threshold value",
    path: ["threshold"],
  });

const salesPeriod = z.coerce.number().refine((v) => [7, 30, 60, 90].includes(v), "Period must be 7, 30, 60 or 90 days");

export const scanFiltersSchema = z.object({
  minSold: z.coerce.number().int().min(0).max(10_000).default(3),
  period: salesPeriod.default(30),
  additionalSold: z.coerce.number().int().min(0).max(10_000).nullish(),
  minPrice: z.coerce.number().min(0).max(100_000).nullish(),
  maxPrice: z.coerce.number().min(0).max(100_000).nullish(),
  minMarginPct: z.coerce.number().min(-100).max(100).nullish(),
  maxCompetition: z.coerce.number().int().min(0).max(1000).nullish(),
  minOpportunity: z.coerce.number().int().min(0).max(100).nullish(),
});

export const createScanSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("asin_list"),
    name: z.string().trim().max(100).optional(),
    urls: z.array(z.string().trim().min(1).max(2048)).min(1, "Add at least one Amazon URL or ASIN").max(50, "A scan can include up to 50 products"),
    filters: scanFiltersSchema.partial().optional(),
  }),
  z.object({
    type: z.literal("seller"),
    name: z.string().trim().max(100).optional(),
    seller: z.string().trim().min(1, "Enter an eBay seller username").max(64).regex(/^[A-Za-z0-9._\-*]+$/, "That doesn't look like an eBay username"),
    keyword: z.string().trim().max(100).nullish(),
    maxListings: z.coerce.number().int().min(1).max(100).default(30),
    filters: scanFiltersSchema.partial().optional(),
  }),
  z.object({
    type: z.literal("discover"),
    name: z.string().trim().max(100).optional(),
    keyword: z.string().trim().max(100).nullish(),
    categoryId: z.string().trim().max(20).nullish(),
    maxListings: z.coerce.number().int().min(1).max(100).default(40),
    filters: scanFiltersSchema.partial().optional(),
  }),
]);

export const sellerAnalyseSchema = z.object({
  seller: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9._\-*]+$/, "That doesn't look like an eBay username"),
  keyword: z.string().trim().max(100).nullish(),
  filters: scanFiltersSchema.partial().optional(),
});

export const settingsSchema = z.object({
  ebayMarketplace: z.enum(["EBAY_GB", "EBAY_US", "EBAY_DE", "EBAY_FR", "EBAY_IT", "EBAY_ES", "EBAY_CA", "EBAY_AU"]),
  minSellingPrice: z.coerce.number().min(0).max(100_000),
  minProfit: z.coerce.number().min(0).max(100_000),
  minMarginPct: z.coerce.number().min(0).max(95),
  maxCompetitors: z.coerce.number().int().min(1).max(1000),
  minSales: z.coerce.number().int().min(0).max(10_000),
  salesPeriodDays: z.union([z.literal(7), z.literal(30), z.literal(60), z.literal(90)]),
  competitorMatchThreshold: z.coerce.number().int().min(50).max(100),
  similarMatchThreshold: z.coerce.number().int().min(10).max(90),
  weights: z.object({
    demand: z.coerce.number().min(0).max(100),
    competition: z.coerce.number().min(0).max(100),
    profit: z.coerce.number().min(0).max(100),
    risk: z.coerce.number().min(0).max(100),
  }),
  ratioThresholds: z.object({
    veryStrong: z.coerce.number().min(0).max(100),
    healthy: z.coerce.number().min(0).max(100),
    moderate: z.coerce.number().min(0).max(100),
    crowded: z.coerce.number().min(0).max(100),
  }),
  minDataConfidence: z.coerce.number().int().min(0).max(100),
  lowDemandMaxSales30: z.coerce.number().int().min(0).max(1000),
  oversaturatedMinCompetitors: z.coerce.number().int().min(1).max(1000),
  strongSales30: z.coerce.number().int().min(1).max(10_000),
  strongSales7: z.coerce.number().int().min(1).max(10_000),
  productResearchAvailable: z.boolean().default(false),
  fees: z.object({
    sellerType: z.enum(["business", "private"]),
    finalValueFeePct: z.coerce.number().min(0).max(50),
    perOrderFeeSmall: z.coerce.number().min(0).max(10),
    perOrderFeeLarge: z.coerce.number().min(0).max(10),
    perOrderThreshold: z.coerce.number().min(0).max(1000),
    regulatoryFeePct: z.coerce.number().min(0).max(10),
    promotedListingPct: z.coerce.number().min(0).max(100),
    vatRegistered: z.boolean(),
    vatRatePct: z.coerce.number().min(0).max(50),
    applyVatToFees: z.boolean(),
    supplierVatReclaimable: z.boolean(),
    otherCostsPerOrder: z.coerce.number().min(0).max(1000),
    postageCostPerOrder: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.coerce.number().min(0).max(1000).nullable()).default(null),
  }),
});

export const dataModeSchema = z.object({ dataMode: z.enum(["auto", "demo"]) });

export const connectionSchema = z.discriminatedUnion("provider", [
  z.object({
    provider: z.literal("ebay"),
    clientId: z.string().trim().min(10, "Paste your eBay App ID (Client ID)").max(200),
    clientSecret: z.string().trim().min(10, "Paste your eBay Cert ID (Client Secret)").max(200),
    environment: z.enum(["production", "sandbox"]).default("production"),
  }),
  z.object({
    provider: z.literal("amazon_creators"),
    credentialId: z.string().trim().min(5).max(300),
    credentialSecret: z.string().trim().min(5).max(500),
    version: z.string().trim().regex(/^[23]\.[123]$/, "Version looks like 3.2"),
    partnerTag: z.string().trim().min(3).max(60),
  }),
  z.object({ provider: z.literal("keepa"), apiKey: z.string().trim().min(10).max(200) }),
]);

export const authSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(254),
  password: z.string().min(8, "Use at least 8 characters").max(200),
  displayName: z.string().trim().max(80).optional(),
});

export const csvImportSchema = z.object({
  csv: z.string().min(10).max(2_000_000),
});
