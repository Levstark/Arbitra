import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Database schema (PostgreSQL / Supabase).
 *
 * Conventions
 *  - Every marketplace number that came from outside has a `data_source` column
 *    (ebay_api, amazon_api, keepa, user, csv_import, observed, estimated, demo…).
 *  - Demo rows are flagged `is_demo` so they can never be mistaken for real data.
 *  - Money is numeric(12,2); counts that may be estimates are numeric(10,1).
 */

const ts = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => numeric(name, { precision: 12, scale: 2, mode: "number" });

// ---------------------------------------------------------------------------
// Users & auth
// ---------------------------------------------------------------------------

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull(),
  displayName: text("display_name"),
  passwordHash: text("password_hash"), // local auth only; null for Supabase users
  authProvider: text("auth_provider").notNull().default("local"),
  createdAt: ts("created_at").notNull().defaultNow(),
  lastLoginAt: ts("last_login_at"),
}, (t) => [
  uniqueIndex("users_email_key").on(t.email), // always stored lower-cased
  check("users_auth_provider_check", sql`${t.authProvider} in ('local', 'supabase')`),
]);

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(), // HMAC of the session token — the raw token only lives in the cookie
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: ts("expires_at").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  userAgent: text("user_agent"),
}, (t) => [index("sessions_user_idx").on(t.userId), index("sessions_expires_idx").on(t.expiresAt)]);

export const userSettings = pgTable("user_settings", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  settings: jsonb("settings").notNull().default({}),
  dataMode: text("data_mode").notNull().default("auto"), // auto | demo
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [check("user_settings_data_mode_check", sql`${t.dataMode} in ('auto', 'demo')`)]);

export const apiConnections = pgTable("api_connections", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(), // ebay | amazon_creators | keepa
  encryptedCredentials: text("encrypted_credentials").notNull(), // AES-256-GCM, see security/crypto.ts
  status: text("status").notNull().default("unverified"), // unverified | ok | failed
  lastError: text("last_error"),
  lastVerifiedAt: ts("last_verified_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("api_connections_user_provider_key").on(t.userId, t.provider),
  check("api_connections_status_check", sql`${t.status} in ('unverified', 'ok', 'failed')`),
]);

// ---------------------------------------------------------------------------
// Source products (supplier side)
// ---------------------------------------------------------------------------

export const products = pgTable("products", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  sourceMarketplace: text("source_marketplace").notNull(), // AMAZON_UK
  sourceUrl: text("source_url").notNull(),
  sourceProductId: text("source_product_id").notNull(), // ASIN
  asin: text("asin"),
  title: text("title").notNull(),
  brand: text("brand"),
  model: text("model"),
  mpn: text("mpn"),
  gtin: text("gtin"),
  category: text("category"),
  imageUrl: text("image_url"),
  specs: jsonb("specs").notNull().default({}),
  features: jsonb("features").notNull().default([]),
  /** The user's own numbers from the profit calculator (supplier price, target price, costs). */
  overrides: jsonb("overrides").notNull().default({}),
  dataSource: text("data_source").notNull(),
  isDemo: boolean("is_demo").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("products_user_source_key").on(t.userId, t.sourceMarketplace, t.sourceProductId),
  index("products_user_updated_idx").on(t.userId, t.updatedAt),
  index("products_gtin_idx").on(t.gtin),
]);

export const sourceProductSnapshots = pgTable("source_product_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  price: money("price"),
  shipping: money("shipping"),
  currency: text("currency").notNull().default("GBP"),
  availability: text("availability"),
  rating: real("rating"),
  reviewCount: integer("review_count"),
  dataSource: text("data_source").notNull(),
  capturedAt: ts("captured_at").notNull().defaultNow(),
}, (t) => [
  index("source_snapshots_product_time_idx").on(t.productId, t.capturedAt),
  check("source_snapshots_amounts_check", sql`(${t.price} is null or ${t.price} >= 0) and (${t.shipping} is null or ${t.shipping} >= 0) and (${t.reviewCount} is null or ${t.reviewCount} >= 0)`),
]);

// ---------------------------------------------------------------------------
// Marketplace side (shared cache of public listing data)
// ---------------------------------------------------------------------------

export const sellers = pgTable("sellers", {
  id: uuid("id").primaryKey().defaultRandom(),
  marketplace: text("marketplace").notNull(),
  sellerId: text("seller_id").notNull(), // lower-cased username
  username: text("username").notNull(),
  feedbackScore: integer("feedback_score"),
  feedbackPercentage: real("feedback_percentage"),
  topRated: boolean("top_rated"),
  accountType: text("account_type"),
  /** eBay's immutable user id (from Browse getItem), so account-deletion notices that carry only a userId can be honoured. */
  ebayUserId: text("ebay_user_id"),
  dataSource: text("data_source").notNull(),
  isDemo: boolean("is_demo").notNull().default(false),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("sellers_marketplace_seller_key").on(t.marketplace, t.sellerId), index("sellers_ebay_user_idx").on(t.ebayUserId)]);

export const marketplaceListings = pgTable("marketplace_listings", {
  id: uuid("id").primaryKey().defaultRandom(),
  marketplace: text("marketplace").notNull(),
  listingId: text("listing_id").notNull(), // eBay RESTful item id (v1|123|0)
  legacyItemId: text("legacy_item_id"),
  sellerId: text("seller_id"), // lower-cased username → sellers.seller_id
  title: text("title").notNull(),
  price: money("price"),
  shipping: money("shipping"),
  currency: text("currency").notNull().default("GBP"),
  url: text("url"),
  imageUrl: text("image_url"),
  condition: text("condition"),
  brand: text("brand"),
  mpn: text("mpn"),
  gtin: text("gtin"),
  categoryId: text("category_id"),
  categoryName: text("category_name"),
  aspects: jsonb("aspects").notNull().default({}),
  itemCreationDate: ts("item_creation_date"),
  lifetimeSoldQuantity: integer("lifetime_sold_quantity"),
  availableQuantity: integer("available_quantity"),
  active: boolean("active").notNull().default(true),
  dataSource: text("data_source").notNull(),
  isDemo: boolean("is_demo").notNull().default(false),
  firstSeenAt: ts("first_seen_at").notNull().defaultNow(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("listings_marketplace_listing_key").on(t.marketplace, t.listingId),
  index("listings_seller_idx").on(t.marketplace, t.sellerId),
  index("listings_gtin_idx").on(t.gtin),
  index("listings_legacy_idx").on(t.legacyItemId),
  check(
    "listings_amounts_check",
    sql`(${t.price} is null or ${t.price} >= 0) and (${t.shipping} is null or ${t.shipping} >= 0) and (${t.lifetimeSoldQuantity} is null or ${t.lifetimeSoldQuantity} >= 0) and (${t.availableQuantity} is null or ${t.availableQuantity} >= 0)`,
  ),
]);

/** Which listings matched which product, with the match evidence. */
export const productListingMatches = pgTable("product_listing_matches", {
  id: uuid("id").primaryKey().defaultRandom(),
  productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  listingUuid: uuid("listing_uuid").notNull().references(() => marketplaceListings.id, { onDelete: "cascade" }),
  matchConfidence: integer("match_confidence").notNull(),
  band: text("band").notNull(),
  role: text("role").notNull(), // competitor | similar | excluded
  details: jsonb("details").notNull().default({}),
  analysedAt: ts("analysed_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("matches_product_listing_key").on(t.productId, t.listingUuid),
  index("matches_product_role_idx").on(t.productId, t.role),
  index("matches_listing_idx").on(t.listingUuid),
  check("matches_confidence_check", sql`${t.matchConfidence} between 0 and 100`),
  check("matches_role_check", sql`${t.role} in ('competitor', 'similar', 'excluded')`),
]);

/** Our own repeated observations of a listing (price + eBay's lifetime sold counter). */
export const listingSnapshots = pgTable("listing_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  listingUuid: uuid("listing_uuid").notNull().references(() => marketplaceListings.id, { onDelete: "cascade" }),
  price: money("price"),
  shipping: money("shipping"),
  lifetimeSoldQuantity: integer("lifetime_sold_quantity"),
  availableQuantity: integer("available_quantity"),
  dataSource: text("data_source").notNull(),
  capturedAt: ts("captured_at").notNull().defaultNow(),
}, (t) => [
  index("listing_snapshots_listing_time_idx").on(t.listingUuid, t.capturedAt),
  check(
    "listing_snapshots_amounts_check",
    sql`(${t.price} is null or ${t.price} >= 0) and (${t.shipping} is null or ${t.shipping} >= 0) and (${t.lifetimeSoldQuantity} is null or ${t.lifetimeSoldQuantity} >= 0)`,
  ),
]);

/** Sold quantities for a period, from any source (Insights API, CSV import, observed, demo). */
export const salesObservations = pgTable("sales_observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  listingUuid: uuid("listing_uuid").notNull().references(() => marketplaceListings.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }), // set for user CSV imports
  soldQuantity: numeric("sold_quantity", { precision: 10, scale: 1, mode: "number" }).notNull(),
  periodStart: ts("period_start").notNull(),
  periodEnd: ts("period_end").notNull(),
  windowDays: integer("window_days"),
  lastSoldAt: ts("last_sold_at"),
  dataSource: text("data_source").notNull(),
  method: text("method").notNull(),
  confidence: real("confidence").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  index("sales_obs_listing_period_idx").on(t.listingUuid, t.periodEnd),
  index("sales_obs_user_source_idx").on(t.userId, t.dataSource),
  check("sales_obs_values_check", sql`${t.soldQuantity} >= 0 and ${t.periodEnd} >= ${t.periodStart} and ${t.confidence} between 0 and 1`),
]);

// ---------------------------------------------------------------------------
// Analysis, watchlist & alerts
// ---------------------------------------------------------------------------

export const productAnalysis = pgTable("product_analysis", {
  id: uuid("id").primaryKey().defaultRandom(),
  productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  demandScore: integer("demand_score"),
  competitionScore: integer("competition_score"),
  profitScore: integer("profit_score"),
  riskScore: integer("risk_score"),
  opportunityScore: integer("opportunity_score"),
  verdict: text("verdict").notNull(),
  dataConfidence: integer("data_confidence").notNull(),
  matchConfidence: integer("match_confidence"),
  sales7d: numeric("sales_7d", { precision: 10, scale: 1, mode: "number" }),
  sales30d: numeric("sales_30d", { precision: 10, scale: 1, mode: "number" }),
  salesSource: text("sales_source"),
  competitorCount: integer("competitor_count").notNull().default(0),
  uniqueSellers: integer("unique_sellers").notNull().default(0),
  medianPrice: money("median_price"),
  sourcePrice: money("source_price"),
  estimatedProfit: money("estimated_profit"),
  estimatedMargin: numeric("estimated_margin", { precision: 7, scale: 2, mode: "number" }),
  isDemo: boolean("is_demo").notNull().default(false),
  result: jsonb("result").notNull(), // full AnalysisResult for the detail page
  calculatedAt: ts("calculated_at").notNull().defaultNow(),
}, (t) => [
  index("analysis_product_time_idx").on(t.productId, t.calculatedAt),
  index("analysis_user_time_idx").on(t.userId, t.calculatedAt),
]);

export const watchlists = pgTable("watchlists", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  note: text("note"),
  baseline: jsonb("baseline").notNull().default({}), // metrics when saved, for "£11.99 → £9.99" comparisons
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("watchlists_user_product_key").on(t.userId, t.productId), index("watchlists_product_idx").on(t.productId)]);

export const alerts = pgTable("alerts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // supplier_price_below | opportunity_above | competitors_below | margin_above | out_of_stock | source_price_increase
  threshold: numeric("threshold", { precision: 12, scale: 2, mode: "number" }),
  active: boolean("active").notNull().default(true),
  lastTriggeredAt: ts("last_triggered_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [index("alerts_user_idx").on(t.userId), index("alerts_product_idx").on(t.productId)]);

export const alertEvents = pgTable("alert_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  alertId: uuid("alert_id").notNull().references(() => alerts.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  message: text("message").notNull(),
  value: numeric("value", { precision: 12, scale: 2, mode: "number" }),
  triggeredAt: ts("triggered_at").notNull().defaultNow(),
  readAt: ts("read_at"),
}, (t) => [
  index("alert_events_user_time_idx").on(t.userId, t.triggeredAt),
  index("alert_events_alert_idx").on(t.alertId),
  index("alert_events_product_idx").on(t.productId),
]);

// ---------------------------------------------------------------------------
// Scans (background jobs)
// ---------------------------------------------------------------------------

export const scans = pgTable("scans", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // asin_list | seller | discover
  name: text("name").notNull(),
  status: text("status").notNull().default("queued"), // queued | running | completed | failed | cancelled
  stage: text("stage"),
  params: jsonb("params").notNull().default({}),
  paramsHash: text("params_hash").notNull(),
  total: integer("total").notNull().default(0),
  processed: integer("processed").notNull().default(0),
  matchesFound: integer("matches_found").notNull().default(0),
  strongFound: integer("strong_found").notNull().default(0),
  warnings: jsonb("warnings").notNull().default([]),
  error: text("error"),
  isDemo: boolean("is_demo").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
  startedAt: ts("started_at"),
  finishedAt: ts("finished_at"),
  heartbeatAt: ts("heartbeat_at"),
}, (t) => [
  index("scans_user_time_idx").on(t.userId, t.createdAt),
  index("scans_user_hash_idx").on(t.userId, t.paramsHash, t.status),
  check("scans_status_check", sql`${t.status} in ('queued', 'running', 'completed', 'failed', 'cancelled')`),
  check("scans_counters_check", sql`${t.total} >= 0 and ${t.processed} >= 0 and ${t.matchesFound} >= 0 and ${t.strongFound} >= 0`),
]);

export const scanResults = pgTable("scan_results", {
  id: uuid("id").primaryKey().defaultRandom(),
  scanId: uuid("scan_id").notNull().references(() => scans.id, { onDelete: "cascade" }),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  listingUuid: uuid("listing_uuid").references(() => marketplaceListings.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  imageUrl: text("image_url"),
  price: money("price"),
  sold30d: numeric("sold_30d", { precision: 10, scale: 1, mode: "number" }),
  marginPct: numeric("margin_pct", { precision: 7, scale: 2, mode: "number" }),
  competitors: integer("competitors"),
  opportunityScore: integer("opportunity_score"),
  verdict: text("verdict"),
  data: jsonb("data").notNull().default({}),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  index("scan_results_scan_idx").on(t.scanId),
  index("scan_results_scan_score_idx").on(t.scanId, t.opportunityScore),
  index("scan_results_product_idx").on(t.productId),
  index("scan_results_listing_idx").on(t.listingUuid),
]);

// ---------------------------------------------------------------------------
// Commerce Intelligence: historical observations and signals
// ---------------------------------------------------------------------------

/**
 * What Arbitra actually saw for one of the user's products at one analysis (section 16).
 * History starts with the first row — it is never back-filled. Initial analyses have
 * one row each; imports and changed cost assumptions append separate observations.
 */
export const productObservations = pgTable("product_observations", {
  /** Immutable canonical monitoring facts, populated once after the observation is recorded. */
  monitoring: jsonb("monitoring"),
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  analysisId: uuid("analysis_id").references(() => productAnalysis.id, { onDelete: "set null" }),
  observedAt: ts("observed_at").notNull(),
  isDemo: boolean("is_demo").notNull().default(false),
  dataSource: text("data_source").notNull(),
  supplierPrice: money("supplier_price"),
  supplierPriceSource: text("supplier_price_source"),
  marketMedianPrice: money("market_median_price"),
  marketLowestPrice: money("market_lowest_price"),
  marketHighestPrice: money("market_highest_price"),
  competitorCount: integer("competitor_count"),
  uniqueSellers: integer("unique_sellers"),
  similarCount: integer("similar_count"),
  /** Marketplace listing ids of the competitor set (public item ids). */
  competitorListingIds: jsonb("competitor_listing_ids").notNull().default([]),
  /** sellers.id UUIDs of the competitor set — never usernames. */
  competitorSellerKeys: jsonb("competitor_seller_keys").notNull().default([]),
  marginPct: numeric("margin_pct", { precision: 7, scale: 2, mode: "number" }),
  netProfit: numeric("net_profit", { precision: 12, scale: 2, mode: "number" }),
  matchConfidence: integer("match_confidence"),
  dataConfidence: integer("data_confidence"),
  opportunityScore: integer("opportunity_score"),
  demandScore: integer("demand_score"),
  competitionScore: integer("competition_score"),
  profitabilityScore: integer("profitability_score"),
  riskScore: integer("risk_score"),
  momentumScore: integer("momentum_score"),
  classification: text("classification"),
  salesEvidence: text("sales_evidence").notNull(),
  // Real Data Ingestion (0006): imported evidence behind the observation.
  sellThroughPct: numeric("sell_through_pct", { precision: 6, scale: 2, mode: "number" }),
  researchSellerCount: integer("research_seller_count"),
  researchAvgSoldPrice: money("research_avg_sold_price"),
  searchInterest: integer("search_interest"),
  stockStatus: text("stock_status"),
  evidenceSources: jsonb("evidence_sources").notNull().default([]),
  /** analysis | import — what created the observation. */
  trigger: text("trigger").notNull().default("analysis"),
  importId: uuid("import_id").references(() => dataImports.id, { onDelete: "set null" }),
  // Browser Companion (0007): review strength observed on the product page.
  reviewRating: numeric("review_rating", { precision: 3, scale: 2, mode: "number" }),
  reviewCount: integer("review_count"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  index("product_obs_product_time_idx").on(t.productId, t.observedAt),
  index("product_obs_user_time_idx").on(t.userId, t.observedAt),
  uniqueIndex("product_obs_analysis_key").on(t.analysisId),
  check("product_obs_sales_evidence_check", sql`${t.salesEvidence} in ('real', 'own_sales', 'research', 'observed', 'estimated', 'none')`),
  check("product_obs_trigger_check", sql`${t.trigger} in ('analysis', 'import')`),
  check(
    "product_obs_imported_check",
    sql`(${t.sellThroughPct} is null or ${t.sellThroughPct} between 0 and 9999) and (${t.researchSellerCount} is null or ${t.researchSellerCount} >= 0) and (${t.researchAvgSoldPrice} is null or ${t.researchAvgSoldPrice} >= 0) and (${t.searchInterest} is null or ${t.searchInterest} between 0 and 100) and (${t.reviewRating} is null or ${t.reviewRating} between 0 and 5) and (${t.reviewCount} is null or ${t.reviewCount} >= 0)`,
  ),
  check(
    "product_obs_scores_check",
    sql`(${t.opportunityScore} is null or ${t.opportunityScore} between 0 and 100) and (${t.demandScore} is null or ${t.demandScore} between 0 and 100) and (${t.competitionScore} is null or ${t.competitionScore} between 0 and 100) and (${t.profitabilityScore} is null or ${t.profitabilityScore} between 0 and 100) and (${t.riskScore} is null or ${t.riskScore} between 0 and 100) and (${t.momentumScore} is null or ${t.momentumScore} between 0 and 100) and (${t.matchConfidence} is null or ${t.matchConfidence} between 0 and 100) and (${t.dataConfidence} is null or ${t.dataConfidence} between 0 and 100)`,
  ),
  check(
    "product_obs_amounts_check",
    sql`(${t.supplierPrice} is null or ${t.supplierPrice} >= 0) and (${t.marketMedianPrice} is null or ${t.marketMedianPrice} >= 0) and (${t.marketLowestPrice} is null or ${t.marketLowestPrice} >= 0) and (${t.marketHighestPrice} is null or ${t.marketHighestPrice} >= 0) and (${t.competitorCount} is null or ${t.competitorCount} >= 0) and (${t.uniqueSellers} is null or ${t.uniqueSellers} >= 0) and (${t.similarCount} is null or ${t.similarCount} >= 0)`,
  ),
]);

/** One look at a seller's listings during the user's seller research (seller activity over time). */
export const sellerObservations = pgTable("seller_observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** sellers.id — deleting the seller (e.g. an eBay account-deletion notice) deletes these rows. */
  sellerUuid: uuid("seller_uuid").notNull().references(() => sellers.id, { onDelete: "cascade" }),
  observedAt: ts("observed_at").notNull().defaultNow(),
  feedbackScore: integer("feedback_score"),
  feedbackPercentage: real("feedback_percentage"),
  activeListingsSeen: integer("active_listings_seen").notNull(),
  listingIds: jsonb("listing_ids").notNull().default([]),
  isDemo: boolean("is_demo").notNull().default(false),
  dataSource: text("data_source").notNull(),
}, (t) => [
  index("seller_obs_seller_time_idx").on(t.sellerUuid, t.observedAt),
  index("seller_obs_user_time_idx").on(t.userId, t.observedAt),
  check("seller_obs_counts_check", sql`${t.activeListingsSeen} >= 0 and (${t.feedbackScore} is null or ${t.feedbackScore} >= 0)`),
]);

/** Deterministic signals detected between stored observations (section 17). Idempotent per key. */
export const intelligenceSignals = pgTable("intelligence_signals", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  signalKey: text("signal_key").notNull(),
  type: text("type").notNull(),
  severity: text("severity").notNull(),
  detectedAt: ts("detected_at").notNull(),
  fromObservedAt: ts("from_observed_at"),
  toObservedAt: ts("to_observed_at").notNull(),
  title: text("title").notNull(),
  detail: text("detail").notNull(),
  before: numeric("before_value", { precision: 14, scale: 4, mode: "number" }),
  after: numeric("after_value", { precision: 14, scale: 4, mode: "number" }),
  change: numeric("change_value", { precision: 14, scale: 4, mode: "number" }),
  changePct: numeric("change_pct", { precision: 10, scale: 2, mode: "number" }),
  eventId: text("event_id"),
  evidence: jsonb("evidence").notNull().default([]),
  confidence: jsonb("confidence").notNull().default({}),
  isDemo: boolean("is_demo").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("signals_user_key").on(t.userId, t.signalKey),
  index("signals_user_time_idx").on(t.userId, t.detectedAt),
  index("signals_product_time_idx").on(t.productId, t.detectedAt),
  check(
    "signals_type_check",
    sql`${t.type} in ('COMPETITION_DROP', 'COMPETITION_SPIKE', 'SUPPLIER_PRICE_DROP', 'SUPPLIER_PRICE_INCREASE', 'MARGIN_EXPANSION', 'MARGIN_COMPRESSION', 'PRICE_ANOMALY', 'MATCH_CONFIDENCE_DROP', 'SEASONAL_WINDOW_OPENING', 'SEASONAL_WINDOW_CLOSING', 'SELL_THROUGH_RISE', 'SELL_THROUGH_DROP', 'SEARCH_INTEREST_RISE', 'SEARCH_INTEREST_DROP', 'STOCK_OUT', 'BACK_IN_STOCK')`,
  ),
  check("signals_severity_check", sql`${t.severity} in ('positive', 'info', 'warning', 'critical')`),
]);

// ---------------------------------------------------------------------------
// Real Data Ingestion (0006): imports and the records they produced
// ---------------------------------------------------------------------------
//
// Every row is a historical observation with provenance (source, source type, import date,
// observation date, confidence, raw reference). Buyer personal data is stripped on the
// user's device before upload and is never stored — there are no buyer columns here.

const pct = (name: string) => numeric(name, { precision: 6, scale: 2, mode: "number" });

/** One import or capture (file, paste, manual entry or future companion capture). */
export const dataImports = pgTable("data_imports", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  sourceType: text("source_type").notNull(),
  /** open while records are being uploaded in chunks; completed once intelligence was refreshed. */
  status: text("status").notNull().default("open"),
  fileName: text("file_name"),
  fileHash: text("file_hash"),
  rowsTotal: integer("rows_total").notNull().default(0),
  rowsImported: integer("rows_imported").notNull().default(0),
  rowsSkipped: integer("rows_skipped").notNull().default(0),
  duplicates: integer("duplicates").notNull().default(0),
  warnings: integer("warnings").notNull().default(0),
  /** Column NAMES removed for privacy (never their values). */
  piiColumnsRemoved: jsonb("pii_columns_removed").notNull().default([]),
  ignoredColumns: jsonb("ignored_columns").notNull().default([]),
  /** Row issues (code, row, message) — capped; messages never contain personal data. */
  issues: jsonb("issues").notNull().default([]),
  periodStart: ts("period_start"),
  periodEnd: ts("period_end"),
  currency: text("currency"),
  stale: boolean("stale").notNull().default(false),
  confidence: jsonb("confidence").notNull().default({}),
  /** Products this import's records were linked to. */
  affectedProductIds: jsonb("affected_product_ids").notNull().default([]),
  /** Bookkeeping: products created / re-analysed from supplier captures in this import. */
  meta: jsonb("meta").notNull().default({}),
  importedAt: ts("imported_at").notNull().defaultNow(),
}, (t) => [
  index("data_imports_user_time_idx").on(t.userId, t.importedAt),
  check("data_imports_kind_check", sql`${t.kind} in ('seller_hub_orders', 'seller_hub_listings', 'seller_hub_traffic', 'seller_hub_marketing', 'product_research', 'supplier_products', 'google_trends')`),
  check("data_imports_source_type_check", sql`${t.sourceType} in ('csv', 'xlsx', 'json', 'manual', 'paste', 'clipboard', 'companion')`),
  check("data_imports_status_check", sql`${t.status} in ('open', 'completed')`),
  check("data_imports_counts_check", sql`${t.rowsTotal} >= 0 and ${t.rowsImported} >= 0 and ${t.rowsSkipped} >= 0 and ${t.duplicates} >= 0 and ${t.warnings} >= 0`),
]);

/** The user's own sales (Seller Hub orders / transaction reports). No buyer data, no order numbers. */
export const ownSales = pgTable("own_sales", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  importId: uuid("import_id").references(() => dataImports.id, { onDelete: "cascade" }),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  dedupeKey: text("dedupe_key").notNull(),
  itemId: text("item_id"),
  sku: text("sku"),
  title: text("title").notNull(),
  quantity: integer("quantity").notNull(),
  unitPrice: money("unit_price"),
  postageCharged: money("postage_charged"),
  totalPrice: money("total_price"),
  ebayFees: money("ebay_fees"),
  adFees: money("ad_fees"),
  soldViaPromoted: boolean("sold_via_promoted"),
  currency: text("currency").notNull(),
  saleDate: ts("sale_date").notNull(),
  variation: text("variation"),
  /** "Sales record N" from the orders report (Checkpoint J) — never the eBay order number or buyer details. */
  orderRef: text("order_ref"),
  /** Dispatch date shown in the orders report (tracking numbers are stripped on import). */
  dispatchedAt: ts("dispatched_at"),
  provenance: jsonb("provenance").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("own_sales_user_key").on(t.userId, t.dedupeKey),
  index("own_sales_user_date_idx").on(t.userId, t.saleDate),
  index("own_sales_user_item_idx").on(t.userId, t.itemId),
  check("own_sales_values_check", sql`${t.quantity} > 0 and (${t.unitPrice} is null or ${t.unitPrice} >= 0) and (${t.totalPrice} is null or ${t.totalPrice} >= 0) and (${t.postageCharged} is null or ${t.postageCharged} >= 0)`),
]);

/** Snapshots of the user's own listings (listings and traffic reports). */
export const ownListingSnapshots = pgTable("own_listing_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  importId: uuid("import_id").references(() => dataImports.id, { onDelete: "cascade" }),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  dedupeKey: text("dedupe_key").notNull(),
  itemId: text("item_id").notNull(),
  sku: text("sku"),
  title: text("title").notNull(),
  price: money("price"),
  currency: text("currency").notNull(),
  quantityAvailable: integer("quantity_available"),
  quantitySold: integer("quantity_sold"),
  watchers: integer("watchers"),
  status: text("status"),
  startDate: ts("start_date"),
  categoryName: text("category_name"),
  impressions: integer("impressions"),
  pageViews: integer("page_views"),
  clickThroughPct: pct("click_through_pct"),
  salesConversionPct: pct("sales_conversion_pct"),
  promotedStatus: text("promoted_status"),
  periodStart: ts("period_start"),
  periodEnd: ts("period_end"),
  observedAt: ts("observed_at").notNull(),
  provenance: jsonb("provenance").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("own_listings_user_key").on(t.userId, t.dedupeKey),
  index("own_listings_user_item_idx").on(t.userId, t.itemId, t.observedAt),
]);

/** Promoted Listings performance (marketing reports). */
export const ownAdStats = pgTable("own_ad_stats", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  importId: uuid("import_id").references(() => dataImports.id, { onDelete: "cascade" }),
  dedupeKey: text("dedupe_key").notNull(),
  itemId: text("item_id"),
  title: text("title"),
  campaign: text("campaign"),
  impressions: integer("impressions"),
  clicks: integer("clicks"),
  soldQuantity: integer("sold_quantity"),
  salesAmount: money("sales_amount"),
  adFees: money("ad_fees"),
  adRatePct: pct("ad_rate_pct"),
  currency: text("currency").notNull(),
  periodStart: ts("period_start"),
  periodEnd: ts("period_end"),
  provenance: jsonb("provenance").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("own_ad_stats_user_key").on(t.userId, t.dedupeKey)]);

/** eBay Product Research values the user supplied (provenance EBAY_PRODUCT_RESEARCH_USER_SUPPLIED). */
export const marketResearchObservations = pgTable("market_research_observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  importId: uuid("import_id").references(() => dataImports.id, { onDelete: "cascade" }),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  dedupeKey: text("dedupe_key").notNull(),
  query: text("query").notNull(),
  marketplace: text("marketplace").notNull(),
  periodLabel: text("period_label"),
  periodDays: integer("period_days"),
  avgSoldPrice: money("avg_sold_price"),
  soldPriceMin: money("sold_price_min"),
  soldPriceMax: money("sold_price_max"),
  sellThroughPct: pct("sell_through_pct"),
  totalSold: integer("total_sold"),
  sellerCount: integer("seller_count"),
  avgShipping: money("avg_shipping"),
  freeShippingPct: pct("free_shipping_pct"),
  trend: text("trend"),
  filters: text("filters"),
  notes: text("notes"),
  currency: text("currency").notNull(),
  observedAt: ts("observed_at").notNull(),
  provenanceLabel: text("provenance_label").notNull().default("EBAY_PRODUCT_RESEARCH_USER_SUPPLIED"),
  provenance: jsonb("provenance").notNull(),
  confidence: real("confidence").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("research_obs_user_key").on(t.userId, t.dedupeKey),
  index("research_obs_product_time_idx").on(t.productId, t.observedAt),
  index("research_obs_user_time_idx").on(t.userId, t.observedAt),
  check("research_obs_values_check", sql`(${t.sellThroughPct} is null or ${t.sellThroughPct} between 0 and 9999) and (${t.freeShippingPct} is null or ${t.freeShippingPct} between 0 and 100) and (${t.totalSold} is null or ${t.totalSold} >= 0) and (${t.sellerCount} is null or ${t.sellerCount} >= 0) and (${t.avgSoldPrice} is null or ${t.avgSoldPrice} >= 0) and ${t.confidence} between 0 and 1`),
  check("research_obs_trend_check", sql`${t.trend} is null or ${t.trend} in ('up', 'down', 'flat')`),
]);

/** Supplier product pages the user captured (price, postage, stock, delivery at that time). */
export const supplierObservations = pgTable("supplier_observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  importId: uuid("import_id").references(() => dataImports.id, { onDelete: "cascade" }),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  dedupeKey: text("dedupe_key").notNull(),
  supplier: text("supplier").notNull(),
  productUrl: text("product_url"),
  supplierRef: text("supplier_ref"),
  title: text("title").notNull(),
  price: money("price"),
  postage: money("postage"),
  currency: text("currency").notNull(),
  deliveryEstimate: text("delivery_estimate"),
  deliveryDaysMin: integer("delivery_days_min"),
  deliveryDaysMax: integer("delivery_days_max"),
  stockStatus: text("stock_status").notNull(),
  variation: text("variation"),
  brand: text("brand"),
  attributes: jsonb("attributes").notNull().default({}),
  observedAt: ts("observed_at").notNull(),
  provenance: jsonb("provenance").notNull(),
  confidence: real("confidence").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("supplier_obs_user_key").on(t.userId, t.dedupeKey),
  index("supplier_obs_product_time_idx").on(t.productId, t.observedAt),
  index("supplier_obs_user_ref_idx").on(t.userId, t.supplierRef),
  check("supplier_obs_values_check", sql`(${t.price} is null or ${t.price} >= 0) and (${t.postage} is null or ${t.postage} >= 0) and ${t.confidence} between 0 and 1`),
  check("supplier_obs_stock_check", sql`${t.stockStatus} in ('in_stock', 'low_stock', 'out_of_stock', 'unknown')`),
]);

/** Google Trends exports — relative search interest, never sales. */
export const trendObservations = pgTable("trend_observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  importId: uuid("import_id").references(() => dataImports.id, { onDelete: "cascade" }),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  dedupeKey: text("dedupe_key").notNull(),
  keyword: text("keyword").notNull(),
  geo: text("geo"),
  dateFrom: ts("date_from").notNull(),
  dateTo: ts("date_to").notNull(),
  points: jsonb("points").notNull().default([]),
  direction: text("direction").notNull(),
  changePct: numeric("change_pct", { precision: 10, scale: 2, mode: "number" }),
  latestValue: integer("latest_value"),
  relatedTerms: jsonb("related_terms").notNull().default([]),
  observedAt: ts("observed_at").notNull(),
  provenance: jsonb("provenance").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("trend_obs_user_key").on(t.userId, t.dedupeKey),
  index("trend_obs_product_time_idx").on(t.productId, t.observedAt),
  check("trend_obs_direction_check", sql`${t.direction} in ('rising', 'falling', 'flat', 'insufficient')`),
  check("trend_obs_latest_check", sql`${t.latestValue} is null or ${t.latestValue} between 0 and 100`),
]);

// ---------------------------------------------------------------------------
// Browser Companion (0007): user-initiated captures from pages the user is viewing
// ---------------------------------------------------------------------------
//
// Browser-observed data is NEVER labelled as marketplace API data. Every capture keeps its
// source URL/domain, capture method, adapter, per-field origin (observed / user supplied /
// inferred) and the fields that weren't available.

/** Personal capture tokens for the browser extension (only a SHA-256 hash is stored). */
export const companionTokens = pgTable("companion_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull(),
  /** First characters of the token, shown so the user can recognise it. */
  tokenPrefix: text("token_prefix").notNull(),
  /** Only "capture" exists: tokens can send captures and nothing else. */
  scopes: jsonb("scopes").notNull().default(["capture"]),
  createdAt: ts("created_at").notNull().defaultNow(),
  lastUsedAt: ts("last_used_at"),
  expiresAt: ts("expires_at"),
  revokedAt: ts("revoked_at"),
}, (t) => [uniqueIndex("companion_tokens_hash_key").on(t.tokenHash), index("companion_tokens_user_idx").on(t.userId)]);

/** Capture history: one row per accepted capture (idempotent per client capture id). */
export const companionCaptures = pgTable("companion_captures", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  captureId: uuid("capture_id").notNull(),
  dedupeKey: text("dedupe_key").notNull(),
  sourceUrl: text("source_url").notNull(),
  sourceDomain: text("source_domain").notNull(),
  pageTitle: text("page_title"),
  adapter: text("adapter").notNull(),
  adapterVersion: integer("adapter_version").notNull(),
  pageType: text("page_type").notNull(),
  captureMethod: text("capture_method").notNull(),
  provenanceCategory: text("provenance_category").notNull(),
  capturedAt: ts("captured_at").notNull(),
  receivedAt: ts("received_at").notNull().defaultNow(),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  importId: uuid("import_id").references(() => dataImports.id, { onDelete: "set null" }),
  tokenId: uuid("token_id").references(() => companionTokens.id, { onDelete: "set null" }),
  /** The validated, privacy-filtered capture (product / listing / reviews / supplier / trend). */
  payload: jsonb("payload").notNull(),
  fieldOrigins: jsonb("field_origins").notNull().default({}),
  unavailable: jsonb("unavailable").notNull().default([]),
  confidence: real("confidence").notNull(),
  /** saved | duplicate (same page, same values, same day). */
  status: text("status").notNull().default("saved"),
}, (t) => [
  uniqueIndex("companion_captures_user_capture_key").on(t.userId, t.captureId),
  index("companion_captures_user_dedupe_idx").on(t.userId, t.dedupeKey),
  index("companion_captures_user_time_idx").on(t.userId, t.receivedAt),
  index("companion_captures_product_time_idx").on(t.productId, t.capturedAt),
  check("companion_captures_page_type_check", sql`${t.pageType} in ('product', 'listing', 'reviews', 'supplier', 'trend', 'generic', 'search_results', 'source_list')`),
  check("companion_captures_method_check", sql`${t.captureMethod} in ('page_adapter', 'user_selection', 'manual_entry', 'paste')`),
  check("companion_captures_category_check", sql`${t.provenanceCategory} in ('DIRECTLY_OBSERVED', 'USER_SUPPLIED')`),
  check("companion_captures_status_check", sql`${t.status} in ('saved', 'duplicate')`),
  check("companion_captures_confidence_check", sql`${t.confidence} between 0 and 1`),
]);

/** Review strength seen on a product / review page (summary + user-chosen excerpts, no reviewer names). */
export const reviewObservations = pgTable("review_observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  captureRowId: uuid("capture_row_id").notNull().references(() => companionCaptures.id, { onDelete: "cascade" }),
  sourceUrl: text("source_url").notNull(),
  sourceDomain: text("source_domain").notNull(),
  averageRating: numeric("average_rating", { precision: 3, scale: 2, mode: "number" }),
  reviewCount: integer("review_count"),
  distribution: jsonb("distribution"),
  excerpts: jsonb("excerpts").notNull().default([]),
  positiveThemes: jsonb("positive_themes").notNull().default([]),
  complaints: jsonb("complaints").notNull().default([]),
  recurringProblems: jsonb("recurring_problems").notNull().default([]),
  /** Where the themes came from: observed / user_supplied / inferred (derived from the excerpts). */
  themesOrigin: text("themes_origin"),
  observedAt: ts("observed_at").notNull(),
  provenance: jsonb("provenance").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  index("review_obs_product_time_idx").on(t.productId, t.observedAt),
  index("review_obs_user_time_idx").on(t.userId, t.observedAt),
  check("review_obs_values_check", sql`(${t.averageRating} is null or ${t.averageRating} between 0 and 5) and (${t.reviewCount} is null or ${t.reviewCount} >= 0)`),
]);

/** A marketplace listing the user viewed (e.g. a competitor's eBay listing) — what the page visibly showed. */
export const listingObservations = pgTable("listing_observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  captureRowId: uuid("capture_row_id").notNull().references(() => companionCaptures.id, { onDelete: "cascade" }),
  sourceUrl: text("source_url").notNull(),
  sourceDomain: text("source_domain").notNull(),
  listingId: text("listing_id"),
  title: text("title"),
  price: money("price"),
  postage: money("postage"),
  currency: text("currency"),
  condition: text("condition"),
  /** Public seller name as shown; scrubbed by the eBay account-deletion handler like other seller data. */
  seller: text("seller"),
  sellerFeedbackScore: integer("seller_feedback_score"),
  sellerFeedbackPct: numeric("seller_feedback_pct", { precision: 5, scale: 2, mode: "number" }),
  /** Only when the page visibly showed it (e.g. "47 sold"); never treated as sales history. */
  soldIndicator: text("sold_indicator"),
  soldCount: integer("sold_count"),
  observedAt: ts("observed_at").notNull(),
  provenance: jsonb("provenance").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  index("listing_obs_product_time_idx").on(t.productId, t.observedAt),
  index("listing_obs_user_time_idx").on(t.userId, t.observedAt),
  check("listing_obs_values_check", sql`(${t.price} is null or ${t.price} >= 0) and (${t.postage} is null or ${t.postage} >= 0) and (${t.soldCount} is null or ${t.soldCount} >= 0)`),
]);

// ---------------------------------------------------------------------------
// Market observations (public eBay pages the user captured) — historical, never overwritten
// ---------------------------------------------------------------------------

/** One captured public results page (search / sold / completed) or listing page. */
export const marketSnapshots = pgTable("market_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  captureRowId: uuid("capture_row_id").notNull().references(() => companionCaptures.id, { onDelete: "cascade" }),
  marketplace: text("marketplace").notNull().default("ebay_uk"),
  /** search (active results) · sold · completed · listing */
  kind: text("kind").notNull(),
  query: text("query"),
  /** The page's own filters (sold, completed, condition, buy-it-now, price range, sort). */
  filters: jsonb("filters").notNull().default({}),
  pageNumber: integer("page_number"),
  /** The visible "N results" figure, when the page showed it. */
  totalResults: integer("total_results"),
  rowsOnPage: integer("rows_on_page").notNull(),
  sortedByRecent: boolean("sorted_by_recent"),
  sourceUrl: text("source_url").notNull(),
  currency: text("currency"),
  observedAt: ts("observed_at").notNull(),
  provenance: jsonb("provenance").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  index("market_snapshots_user_time_idx").on(t.userId, t.observedAt),
  index("market_snapshots_product_time_idx").on(t.productId, t.observedAt),
  check("market_snapshots_kind_check", sql`${t.kind} in ('search', 'sold', 'completed', 'listing')`),
  check("market_snapshots_counts_check", sql`${t.rowsOnPage} >= 0 and (${t.totalResults} is null or ${t.totalResults} >= 0) and (${t.pageNumber} is null or ${t.pageNumber} >= 1)`),
]);

/** One result row exactly as the page showed it, with its identity match to the linked product. */
export const marketObservations = pgTable("market_observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  snapshotId: uuid("snapshot_id").notNull().references(() => marketSnapshots.id, { onDelete: "cascade" }),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  itemId: text("item_id"),
  title: text("title").notNull(),
  url: text("url"),
  price: money("price"),
  postage: money("postage"),
  currency: text("currency"),
  condition: text("condition"),
  /** Public seller name as shown; scrubbed by the eBay account-deletion handler. */
  seller: text("seller"),
  /** active · sold · unsold (ended without selling) */
  status: text("status").notNull(),
  /** Sold / ended date shown on the page. */
  endedAt: ts("ended_at"),
  quantitySold: integer("quantity_sold"),
  quantitySoldText: text("quantity_sold_text"),
  /** none · available ("or Best Offer") · accepted ("Best offer accepted": the real price isn't shown) */
  bestOffer: text("best_offer").notNull().default("none"),
  promoted: boolean("promoted").notNull().default(false),
  position: integer("position"),
  pageNumber: integer("page_number"),
  identifiers: jsonb("identifiers").notNull().default({}),
  itemSpecifics: jsonb("item_specifics").notNull().default({}),
  matchClass: text("match_class").notNull(),
  matchScore: integer("match_score").notNull(),
  matchReasons: jsonb("match_reasons").notNull().default({}),
  observedAt: ts("observed_at").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  index("market_obs_product_time_idx").on(t.productId, t.observedAt),
  index("market_obs_user_time_idx").on(t.userId, t.observedAt),
  index("market_obs_snapshot_idx").on(t.snapshotId),
  index("market_obs_user_item_idx").on(t.userId, t.itemId),
  check("market_obs_status_check", sql`${t.status} in ('active', 'sold', 'unsold')`),
  check("market_obs_best_offer_check", sql`${t.bestOffer} in ('none', 'available', 'accepted')`),
  check("market_obs_match_check", sql`${t.matchClass} in ('EXACT', 'STRONG', 'POSSIBLE', 'WEAK', 'NONE') and ${t.matchScore} between 0 and 100`),
  check("market_obs_values_check", sql`(${t.price} is null or ${t.price} >= 0) and (${t.postage} is null or ${t.postage} >= 0) and (${t.quantitySold} is null or ${t.quantitySold} >= 0)`),
]);

// ---------------------------------------------------------------------------
// eBay Marketplace Account Deletion notifications (compliance)
// ---------------------------------------------------------------------------

/**
 * One row per eBay notification id, for idempotency (eBay re-sends until acknowledged).
 * Deliberately stores NO username, userId or eiasToken — only counts of what was deleted.
 */
export const ebayAccountDeletions = pgTable("ebay_account_deletions", {
  notificationId: text("notification_id").primaryKey(),
  eventDate: ts("event_date"),
  receivedAt: ts("received_at").notNull().defaultNow(),
  processedAt: ts("processed_at"),
  status: text("status").notNull().default("processing"), // processing | processed | failed
  result: jsonb("result").notNull().default({}),
  error: text("error"),
}, (t) => [check("ebay_account_deletions_status_check", sql`${t.status} in ('processing', 'processed', 'failed')`)]);

// ---------------------------------------------------------------------------
// Usage (dashboard counters + rate limiting)
// ---------------------------------------------------------------------------

export const usageEvents = pgTable("usage_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // analysis | scan | seller | ai | csv_import
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [index("usage_user_kind_time_idx").on(t.userId, t.kind, t.createdAt)]);

// ---------------------------------------------------------------------------
// AI Analyst conversations (Phase 6)
// ---------------------------------------------------------------------------

/** One analyst conversation per thread, owned by a user. */
export const analystConversations = pgTable("analyst_conversations", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  mode: text("mode").notNull().default("AUTO"),
  messageCount: integer("message_count").notNull().default(0),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("analyst_conversations_user_updated_idx").on(t.userId, t.updatedAt)]);

/**
 * Messages: the user's question, or the analyst's answer stored as a STRUCTURED, user-visible
 * summary (verdict, statements, evidence references with provenance, confidence factors).
 * No hidden chain-of-thought is generated or stored.
 */
export const analystMessages = pgTable("analyst_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  conversationId: uuid("conversation_id").notNull().references(() => analystConversations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  /** The question text (user) or the answer headline (analyst). */
  content: text("content").notNull(),
  intent: text("intent"),
  mode: text("mode"),
  answer: jsonb("answer"),
  verdict: text("verdict"),
  confidenceScore: integer("confidence_score"),
  confidenceLevel: text("confidence_level"),
  productIds: jsonb("product_ids").notNull().default([]),
  sellerKeys: jsonb("seller_keys").notNull().default([]),
  evidenceIds: jsonb("evidence_ids").notNull().default([]),
  provider: text("provider"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  index("analyst_messages_conversation_idx").on(t.conversationId, t.createdAt),
  index("analyst_messages_user_time_idx").on(t.userId, t.createdAt),
  check("analyst_messages_role_check", sql`${t.role} in ('user', 'analyst')`),
  check("analyst_messages_confidence_check", sql`${t.confidenceScore} is null or ${t.confidenceScore} between 0 and 100`),
]);

// ---------------------------------------------------------------------------
// Multi-agent intelligence (Phase 7)
// ---------------------------------------------------------------------------

/**
 * One ARBITRA CORE run: the objective, the agents selected/skipped, the Evidence Auditor's
 * report, disagreements and the final verdict — stored as a STRUCTURED summary (no hidden
 * chain-of-thought is generated or stored). Owned by one user; RLS lets a signed-in user read
 * only their own runs.
 */
export const agentRuns = pgTable("agent_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  objective: text("objective").notNull(),
  intent: text("intent"),
  status: text("status").notNull(),
  verdict: text("verdict"),
  verdictLabel: text("verdict_label"),
  headline: text("headline").notNull(),
  confidenceScore: integer("confidence_score"),
  confidenceLevel: text("confidence_level"),
  auditStatus: text("audit_status"),
  agentsInvoked: integer("agents_invoked").notNull().default(0),
  agentsFailed: integer("agents_failed").notNull().default(0),
  disagreements: integer("disagreements").notNull().default(0),
  productIds: jsonb("product_ids").notNull().default([]),
  sellerKeys: jsonb("seller_keys").notNull().default([]),
  /** The AI Analyst conversation this run was started from (optional, same owner). */
  analystConversationId: uuid("analyst_conversation_id").references(() => analystConversations.id, { onDelete: "set null" }),
  provider: text("provider"),
  result: jsonb("result").notNull(),
  startedAt: ts("started_at").notNull(),
  finishedAt: ts("finished_at").notNull(),
  durationMs: integer("duration_ms").notNull().default(0),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  index("agent_runs_user_created_idx").on(t.userId, t.createdAt),
  index("agent_runs_conversation_idx").on(t.analystConversationId),
  check("agent_runs_status_check", sql`${t.status} in ('completed', 'partial', 'failed')`),
  check("agent_runs_confidence_check", sql`${t.confidenceScore} is null or ${t.confidenceScore} between 0 and 100`),
]);

/** One agent actually invoked in a run (agents that were skipped are listed in the run, never stored as results). */
export const agentResults = pgTable("agent_results", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => agentRuns.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  wave: integer("wave").notNull().default(1),
  status: text("status").notNull(),
  verdict: text("verdict"),
  stance: text("stance"),
  headline: text("headline").notNull(),
  confidenceScore: integer("confidence_score"),
  evidenceIds: jsonb("evidence_ids").notNull().default([]),
  provenance: jsonb("provenance").notNull().default({}),
  result: jsonb("result").notNull(),
  error: text("error"),
  startedAt: ts("started_at").notNull(),
  finishedAt: ts("finished_at").notNull(),
  durationMs: integer("duration_ms").notNull().default(0),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("agent_results_run_role_idx").on(t.runId, t.role),
  index("agent_results_user_created_idx").on(t.userId, t.createdAt),
  check("agent_results_status_check", sql`${t.status} in ('completed', 'failed')`),
  check("agent_results_confidence_check", sql`${t.confidenceScore} is null or ${t.confidenceScore} between 0 and 100`),
]);

// ---------------------------------------------------------------------------
// External Intelligence (Phase 9) — YouTube, Companies House, GDELT, FX, Open Food Facts
// ---------------------------------------------------------------------------

/**
 * One normalised external observation, owned by the user who requested it (history is kept;
 * nothing is overwritten). Social interest, news attention, company registration, FX reference
 * rates and community product data are CONTEXT — the provenance columns travel with every row so
 * nothing can be mistaken for sales, demand or official marketplace data. Never holds a credential.
 */
export const externalObservations = pgTable("external_observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  productId: uuid("product_id").references(() => products.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  sourceType: text("source_type").notNull(),
  signalClass: text("signal_class").notNull(),
  metric: text("metric").notNull(),
  metricLabel: text("metric_label").notNull(),
  query: text("query").notNull(),
  region: text("region"),
  sourceUrl: text("source_url"),
  sourceId: text("source_id"),
  /** Numeric raw value (counts, rates); null when the raw value is text or unavailable. */
  rawNumber: doublePrecision("raw_number"),
  /** Text raw value (status, date, name); null when numeric or unavailable. */
  rawText: text("raw_text"),
  unit: text("unit"),
  interpretation: text("interpretation").notNull(),
  provenance: text("provenance").notNull(),
  provenanceLabel: text("provenance_label").notNull(),
  confidence: real("confidence").notNull(),
  missingFields: jsonb("missing_fields").notNull().default([]),
  origin: text("origin").notNull(),
  details: jsonb("details").notNull().default({}),
  capturedAt: ts("captured_at").notNull(),
  observedAt: ts("observed_at"),
  dedupeKey: text("dedupe_key").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("external_observations_user_dedupe_idx").on(t.userId, t.dedupeKey),
  index("external_observations_user_product_idx").on(t.userId, t.productId, t.capturedAt),
  index("external_observations_user_provider_idx").on(t.userId, t.provider, t.capturedAt),
  index("external_observations_product_idx").on(t.productId),
  check("external_observations_provider_check", sql`${t.provider} in ('youtube', 'companies_house', 'gdelt', 'fx', 'open_food_facts', 'ebay', 'amazon_creators', 'descripio', 'pinterest')`),
  check("external_observations_signal_check", sql`${t.signalClass} in ('social_interest', 'news_attention', 'company_registration', 'fx_reference', 'product_reference', 'third_party_reviews')`),
  check("external_observations_provenance_check", sql`${t.provenance} in ('EXTERNAL_API', 'THIRD_PARTY')`),
  check("external_observations_origin_check", sql`${t.origin} in ('observed', 'inferred')`),
  check("external_observations_confidence_check", sql`${t.confidence} >= 0 and ${t.confidence} <= 1`),
  check("external_observations_raw_check", sql`${t.rawNumber} is null or ${t.rawText} is null`),
]);

/**
 * Deployment-level connector health (server only — no client access, no credentials): the last
 * error code and rate-limit window, so Settings can say ERROR / RATE LIMITED after a restart.
 */
export const externalProviderStatus = pgTable("external_provider_status", {
  provider: text("provider").primaryKey(),
  lastStatus: text("last_status").notNull(),
  lastCheckedAt: ts("last_checked_at"),
  lastSuccessAt: ts("last_success_at"),
  lastErrorAt: ts("last_error_at"),
  lastErrorCode: text("last_error_code"),
  rateLimitedUntil: ts("rate_limited_until"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [
  check("external_provider_status_check", sql`${t.lastStatus} in ('CONNECTED', 'NOT_CONFIGURED', 'ERROR', 'RATE_LIMITED', 'OPTIONAL')`),
]);

/**
 * Shared cache of PUBLISHED reference FX rates (public data, identical for every user; server
 * only). One row per currency pair per rate date — a rate is never re-labelled as current.
 */
export const externalFxRates = pgTable("external_fx_rates", {
  id: uuid("id").primaryKey().defaultRandom(),
  base: text("base").notNull(),
  quote: text("quote").notNull(),
  rate: doublePrecision("rate").notNull(),
  rateDate: text("rate_date").notNull(),
  source: text("source").notNull(),
  fetchedAt: ts("fetched_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("external_fx_rates_pair_date_idx").on(t.base, t.quote, t.rateDate),
  check("external_fx_rates_rate_check", sql`${t.rate} > 0`),
  check("external_fx_rates_date_check", sql`${t.rateDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`),
]);

export type User = typeof users.$inferSelect;
export type Product = typeof products.$inferSelect;
export type ProductAnalysisRow = typeof productAnalysis.$inferSelect;
export type Scan = typeof scans.$inferSelect;
export type ScanResultRow = typeof scanResults.$inferSelect;
export type AlertRow = typeof alerts.$inferSelect;
export type WatchlistRow = typeof watchlists.$inferSelect;
export type AgentRunRow = typeof agentRuns.$inferSelect;
export type AgentResultRow = typeof agentResults.$inferSelect;
export type ExternalObservationRow = typeof externalObservations.$inferSelect;

/** Private editable listing drafts. No marketplace posting or purchasing capability. */
export const listingDrafts = pgTable("listing_drafts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  source: jsonb("source").notNull(),
  edit: jsonb("edit").notNull(),
  status: text("status").notNull().default("draft"),
  revision: integer("revision").notNull().default(1),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [
  index("listing_drafts_user_updated_idx").on(t.userId, t.updatedAt),
  check("listing_drafts_status_check", sql`${t.status} in ('draft', 'approved')`),
]);

/** Immutable snapshots written atomically with each successful draft revision. */
export const listingDraftRevisions = pgTable("listing_draft_revisions", {
  id: uuid("id").primaryKey().defaultRandom(),
  draftId: uuid("draft_id").notNull().references(() => listingDrafts.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  revision: integer("revision").notNull(),
  edit: jsonb("edit").notNull(),
  status: text("status").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("draft_revisions_draft_revision_idx").on(t.draftId, t.revision),
  index("draft_revisions_user_idx").on(t.userId),
]);

/**
 * Opportunity Radar — the user's own choices about discovered candidates (never marketplace data).
 * One row per candidate key: REJECTED hides it from the radar; PROMOTED records the product it
 * became. `keys` holds every identity key the candidate had (ASIN, GTIN, brand+model, eBay item
 * ids, product id) so the choice sticks when the same product is seen again in a later capture.
 */
export const opportunityActions = pgTable("opportunity_actions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  candidateKey: text("candidate_key").notNull(),
  keys: jsonb("keys").notNull().default([]),
  state: text("state").notNull(),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  reason: text("reason"),
  title: text("title"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("opportunity_actions_user_key_idx").on(t.userId, t.candidateKey),
  index("opportunity_actions_user_state_idx").on(t.userId, t.state),
  check("opportunity_actions_state_check", sql`${t.state} in ('rejected', 'promoted')`),
]);

// ---------------------------------------------------------------------------
// Competitor research sessions (0016)
// ---------------------------------------------------------------------------

/**
 * A saved bulk competitor research: which sellers the user selected, the period, and the summary
 * computed from their own stored captures at that time (so a session can be reopened and exported).
 */
export const competitorResearchSessions = pgTable("competitor_research_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  sellers: jsonb("sellers").notNull().default([]),
  periodDays: integer("period_days").notNull(),
  results: jsonb("results").notNull().default([]),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  index("competitor_sessions_user_time_idx").on(t.userId, t.createdAt),
  check("competitor_sessions_period_check", sql`${t.periodDays} between 1 and 365`),
]);

/**
 * Action queue decisions (Checkpoint I). Actions themselves are DERIVED from the monitoring,
 * profit and draft engines on every read; this table stores only the user's decision for one
 * exact proposal (`action_key` = kind + product + proposal fingerprint) so a new proposal for
 * the same product is a new action. Nothing here means a marketplace was changed: without an
 * authorised eBay write connection an APPROVED action is applied by the user in Seller Hub and
 * marked DONE by them.
 */
export const marketplaceActions = pgTable("marketplace_actions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  actionKey: text("action_key").notNull(),
  kind: text("kind").notNull(),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  state: text("state").notNull(),
  proposal: jsonb("proposal").notNull().default({}),
  decidedAt: ts("decided_at").notNull().defaultNow(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("marketplace_actions_user_key").on(t.userId, t.actionKey),
  index("marketplace_actions_user_time_idx").on(t.userId, t.decidedAt),
  check("marketplace_actions_state_check", sql`${t.state} in ('approved', 'dismissed', 'done')`),
  check("marketplace_actions_kind_check", sql`${t.kind} in ('price', 'stock', 'listing', 'research')`),
]);

/**
 * Order fulfilment (Checkpoint J): the user's own progress on one order line from their Seller
 * Hub orders report. Arbitra never places supplier orders or stores buyer details — the user
 * orders from a wholesale supplier themselves and records it here.
 */
export const orderFulfilments = pgTable("order_fulfilments", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  saleId: uuid("sale_id").notNull().references(() => ownSales.id, { onDelete: "cascade" }),
  state: text("state").notNull(),
  method: text("method"),
  supplier: text("supplier"),
  supplierRef: text("supplier_ref"),
  supplierCost: money("supplier_cost"),
  events: jsonb("events").notNull().default([]),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("order_fulfilments_user_sale").on(t.userId, t.saleId),
  index("order_fulfilments_user_state_idx").on(t.userId, t.state),
  check("order_fulfilments_state_check", sql`${t.state} in ('new', 'ordered', 'dispatched', 'delivered', 'issue', 'cancelled')`),
  check("order_fulfilments_method_check", sql`${t.method} is null or ${t.method} in ('own_stock', 'supplier_to_buyer', 'supplier_to_me')`),
  check("order_fulfilments_cost_check", sql`${t.supplierCost} is null or ${t.supplierCost} >= 0`),
]);
