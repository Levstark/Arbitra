CREATE TABLE "alert_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"alert_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"message" text NOT NULL,
	"value" numeric(12, 2),
	"triggered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"type" text NOT NULL,
	"threshold" numeric(12, 2),
	"active" boolean DEFAULT true NOT NULL,
	"last_triggered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"encrypted_credentials" text NOT NULL,
	"status" text DEFAULT 'unverified' NOT NULL,
	"last_error" text,
	"last_verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "listing_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"listing_uuid" uuid NOT NULL,
	"price" numeric(12, 2),
	"shipping" numeric(12, 2),
	"lifetime_sold_quantity" integer,
	"available_quantity" integer,
	"data_source" text NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "marketplace_listings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"marketplace" text NOT NULL,
	"listing_id" text NOT NULL,
	"legacy_item_id" text,
	"seller_id" text,
	"title" text NOT NULL,
	"price" numeric(12, 2),
	"shipping" numeric(12, 2),
	"currency" text DEFAULT 'GBP' NOT NULL,
	"url" text,
	"image_url" text,
	"condition" text,
	"brand" text,
	"mpn" text,
	"gtin" text,
	"category_id" text,
	"category_name" text,
	"aspects" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"item_creation_date" timestamp with time zone,
	"lifetime_sold_quantity" integer,
	"available_quantity" integer,
	"active" boolean DEFAULT true NOT NULL,
	"data_source" text NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_analysis" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"demand_score" integer,
	"competition_score" integer,
	"profit_score" integer,
	"risk_score" integer,
	"opportunity_score" integer,
	"verdict" text NOT NULL,
	"data_confidence" integer NOT NULL,
	"match_confidence" integer,
	"sales_7d" numeric(10, 1),
	"sales_30d" numeric(10, 1),
	"sales_source" text,
	"competitor_count" integer DEFAULT 0 NOT NULL,
	"unique_sellers" integer DEFAULT 0 NOT NULL,
	"median_price" numeric(12, 2),
	"source_price" numeric(12, 2),
	"estimated_profit" numeric(12, 2),
	"estimated_margin" numeric(7, 2),
	"is_demo" boolean DEFAULT false NOT NULL,
	"result" jsonb NOT NULL,
	"calculated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_listing_matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"listing_uuid" uuid NOT NULL,
	"match_confidence" integer NOT NULL,
	"band" text NOT NULL,
	"role" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"analysed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"source_marketplace" text NOT NULL,
	"source_url" text NOT NULL,
	"source_product_id" text NOT NULL,
	"asin" text,
	"title" text NOT NULL,
	"brand" text,
	"model" text,
	"mpn" text,
	"gtin" text,
	"category" text,
	"image_url" text,
	"specs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"features" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"overrides" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"data_source" text NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"listing_uuid" uuid NOT NULL,
	"user_id" uuid,
	"sold_quantity" numeric(10, 1) NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"window_days" integer,
	"last_sold_at" timestamp with time zone,
	"data_source" text NOT NULL,
	"method" text NOT NULL,
	"confidence" real NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scan_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scan_id" uuid NOT NULL,
	"product_id" uuid,
	"listing_uuid" uuid,
	"title" text NOT NULL,
	"image_url" text,
	"price" numeric(12, 2),
	"sold_30d" numeric(10, 1),
	"margin_pct" numeric(7, 2),
	"competitors" integer,
	"opportunity_score" integer,
	"verdict" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"stage" text,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"params_hash" text NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"processed" integer DEFAULT 0 NOT NULL,
	"matches_found" integer DEFAULT 0 NOT NULL,
	"strong_found" integer DEFAULT 0 NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "sellers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"marketplace" text NOT NULL,
	"seller_id" text NOT NULL,
	"username" text NOT NULL,
	"feedback_score" integer,
	"feedback_percentage" real,
	"top_rated" boolean,
	"account_type" text,
	"data_source" text NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_agent" text
);
--> statement-breakpoint
CREATE TABLE "source_product_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"price" numeric(12, 2),
	"shipping" numeric(12, 2),
	"currency" text DEFAULT 'GBP' NOT NULL,
	"availability" text,
	"rating" real,
	"review_count" integer,
	"data_source" text NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usage_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"data_mode" text DEFAULT 'auto' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"display_name" text,
	"password_hash" text,
	"auth_provider" text DEFAULT 'local' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_login_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "watchlists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"note" text,
	"baseline" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_alert_id_alerts_id_fk" FOREIGN KEY ("alert_id") REFERENCES "public"."alerts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_connections" ADD CONSTRAINT "api_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_snapshots" ADD CONSTRAINT "listing_snapshots_listing_uuid_marketplace_listings_id_fk" FOREIGN KEY ("listing_uuid") REFERENCES "public"."marketplace_listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_analysis" ADD CONSTRAINT "product_analysis_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_analysis" ADD CONSTRAINT "product_analysis_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_listing_matches" ADD CONSTRAINT "product_listing_matches_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_listing_matches" ADD CONSTRAINT "product_listing_matches_listing_uuid_marketplace_listings_id_fk" FOREIGN KEY ("listing_uuid") REFERENCES "public"."marketplace_listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_observations" ADD CONSTRAINT "sales_observations_listing_uuid_marketplace_listings_id_fk" FOREIGN KEY ("listing_uuid") REFERENCES "public"."marketplace_listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_observations" ADD CONSTRAINT "sales_observations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scan_results" ADD CONSTRAINT "scan_results_scan_id_scans_id_fk" FOREIGN KEY ("scan_id") REFERENCES "public"."scans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scan_results" ADD CONSTRAINT "scan_results_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scan_results" ADD CONSTRAINT "scan_results_listing_uuid_marketplace_listings_id_fk" FOREIGN KEY ("listing_uuid") REFERENCES "public"."marketplace_listings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_product_snapshots" ADD CONSTRAINT "source_product_snapshots_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watchlists" ADD CONSTRAINT "watchlists_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watchlists" ADD CONSTRAINT "watchlists_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "alert_events_user_time_idx" ON "alert_events" USING btree ("user_id","triggered_at");--> statement-breakpoint
CREATE INDEX "alerts_user_idx" ON "alerts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "alerts_product_idx" ON "alerts" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "api_connections_user_provider_key" ON "api_connections" USING btree ("user_id","provider");--> statement-breakpoint
CREATE INDEX "listing_snapshots_listing_time_idx" ON "listing_snapshots" USING btree ("listing_uuid","captured_at");--> statement-breakpoint
CREATE UNIQUE INDEX "listings_marketplace_listing_key" ON "marketplace_listings" USING btree ("marketplace","listing_id");--> statement-breakpoint
CREATE INDEX "listings_seller_idx" ON "marketplace_listings" USING btree ("marketplace","seller_id");--> statement-breakpoint
CREATE INDEX "listings_gtin_idx" ON "marketplace_listings" USING btree ("gtin");--> statement-breakpoint
CREATE INDEX "listings_legacy_idx" ON "marketplace_listings" USING btree ("legacy_item_id");--> statement-breakpoint
CREATE INDEX "analysis_product_time_idx" ON "product_analysis" USING btree ("product_id","calculated_at");--> statement-breakpoint
CREATE INDEX "analysis_user_time_idx" ON "product_analysis" USING btree ("user_id","calculated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "matches_product_listing_key" ON "product_listing_matches" USING btree ("product_id","listing_uuid");--> statement-breakpoint
CREATE INDEX "matches_product_role_idx" ON "product_listing_matches" USING btree ("product_id","role");--> statement-breakpoint
CREATE UNIQUE INDEX "products_user_source_key" ON "products" USING btree ("user_id","source_marketplace","source_product_id");--> statement-breakpoint
CREATE INDEX "products_user_updated_idx" ON "products" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "products_gtin_idx" ON "products" USING btree ("gtin");--> statement-breakpoint
CREATE INDEX "sales_obs_listing_period_idx" ON "sales_observations" USING btree ("listing_uuid","period_end");--> statement-breakpoint
CREATE INDEX "sales_obs_user_source_idx" ON "sales_observations" USING btree ("user_id","data_source");--> statement-breakpoint
CREATE INDEX "scan_results_scan_idx" ON "scan_results" USING btree ("scan_id");--> statement-breakpoint
CREATE INDEX "scan_results_scan_score_idx" ON "scan_results" USING btree ("scan_id","opportunity_score");--> statement-breakpoint
CREATE INDEX "scans_user_time_idx" ON "scans" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "scans_user_hash_idx" ON "scans" USING btree ("user_id","params_hash","status");--> statement-breakpoint
CREATE UNIQUE INDEX "sellers_marketplace_seller_key" ON "sellers" USING btree ("marketplace","seller_id");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expires_idx" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "source_snapshots_product_time_idx" ON "source_product_snapshots" USING btree ("product_id","captured_at");--> statement-breakpoint
CREATE INDEX "usage_user_kind_time_idx" ON "usage_events" USING btree ("user_id","kind","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_key" ON "users" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "watchlists_user_product_key" ON "watchlists" USING btree ("user_id","product_id");