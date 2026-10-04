import { sql } from "drizzle-orm";
import {
  boolean,
  check,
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

export type User = typeof users.$inferSelect;
export type Product = typeof products.$inferSelect;
export type ProductAnalysisRow = typeof productAnalysis.$inferSelect;
export type Scan = typeof scans.$inferSelect;
export type ScanResultRow = typeof scanResults.$inferSelect;
export type AlertRow = typeof alerts.$inferSelect;
export type WatchlistRow = typeof watchlists.$inferSelect;
