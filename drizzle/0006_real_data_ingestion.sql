CREATE TABLE "data_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"source_type" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"file_name" text,
	"file_hash" text,
	"rows_total" integer DEFAULT 0 NOT NULL,
	"rows_imported" integer DEFAULT 0 NOT NULL,
	"rows_skipped" integer DEFAULT 0 NOT NULL,
	"duplicates" integer DEFAULT 0 NOT NULL,
	"warnings" integer DEFAULT 0 NOT NULL,
	"pii_columns_removed" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ignored_columns" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"period_start" timestamp with time zone,
	"period_end" timestamp with time zone,
	"currency" text,
	"stale" boolean DEFAULT false NOT NULL,
	"confidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"affected_product_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "data_imports_kind_check" CHECK ("data_imports"."kind" in ('seller_hub_orders', 'seller_hub_listings', 'seller_hub_traffic', 'seller_hub_marketing', 'product_research', 'supplier_products', 'google_trends')),
	CONSTRAINT "data_imports_source_type_check" CHECK ("data_imports"."source_type" in ('csv', 'xlsx', 'json', 'manual', 'paste', 'clipboard', 'companion')),
	CONSTRAINT "data_imports_status_check" CHECK ("data_imports"."status" in ('open', 'completed')),
	CONSTRAINT "data_imports_counts_check" CHECK ("data_imports"."rows_total" >= 0 and "data_imports"."rows_imported" >= 0 and "data_imports"."rows_skipped" >= 0 and "data_imports"."duplicates" >= 0 and "data_imports"."warnings" >= 0)
);
--> statement-breakpoint
CREATE TABLE "market_research_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"import_id" uuid,
	"product_id" uuid,
	"dedupe_key" text NOT NULL,
	"query" text NOT NULL,
	"marketplace" text NOT NULL,
	"period_label" text,
	"period_days" integer,
	"avg_sold_price" numeric(12, 2),
	"sold_price_min" numeric(12, 2),
	"sold_price_max" numeric(12, 2),
	"sell_through_pct" numeric(6, 2),
	"total_sold" integer,
	"seller_count" integer,
	"avg_shipping" numeric(12, 2),
	"free_shipping_pct" numeric(6, 2),
	"trend" text,
	"filters" text,
	"notes" text,
	"currency" text NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"provenance_label" text DEFAULT 'EBAY_PRODUCT_RESEARCH_USER_SUPPLIED' NOT NULL,
	"provenance" jsonb NOT NULL,
	"confidence" real NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_obs_values_check" CHECK (("market_research_observations"."sell_through_pct" is null or "market_research_observations"."sell_through_pct" between 0 and 9999) and ("market_research_observations"."free_shipping_pct" is null or "market_research_observations"."free_shipping_pct" between 0 and 100) and ("market_research_observations"."total_sold" is null or "market_research_observations"."total_sold" >= 0) and ("market_research_observations"."seller_count" is null or "market_research_observations"."seller_count" >= 0) and ("market_research_observations"."avg_sold_price" is null or "market_research_observations"."avg_sold_price" >= 0) and "market_research_observations"."confidence" between 0 and 1),
	CONSTRAINT "research_obs_trend_check" CHECK ("market_research_observations"."trend" is null or "market_research_observations"."trend" in ('up', 'down', 'flat'))
);
--> statement-breakpoint
CREATE TABLE "own_ad_stats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"import_id" uuid,
	"dedupe_key" text NOT NULL,
	"item_id" text,
	"title" text,
	"campaign" text,
	"impressions" integer,
	"clicks" integer,
	"sold_quantity" integer,
	"sales_amount" numeric(12, 2),
	"ad_fees" numeric(12, 2),
	"ad_rate_pct" numeric(6, 2),
	"currency" text NOT NULL,
	"period_start" timestamp with time zone,
	"period_end" timestamp with time zone,
	"provenance" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "own_listing_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"import_id" uuid,
	"product_id" uuid,
	"dedupe_key" text NOT NULL,
	"item_id" text NOT NULL,
	"sku" text,
	"title" text NOT NULL,
	"price" numeric(12, 2),
	"currency" text NOT NULL,
	"quantity_available" integer,
	"quantity_sold" integer,
	"watchers" integer,
	"status" text,
	"start_date" timestamp with time zone,
	"category_name" text,
	"impressions" integer,
	"page_views" integer,
	"click_through_pct" numeric(6, 2),
	"sales_conversion_pct" numeric(6, 2),
	"promoted_status" text,
	"period_start" timestamp with time zone,
	"period_end" timestamp with time zone,
	"observed_at" timestamp with time zone NOT NULL,
	"provenance" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "own_sales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"import_id" uuid,
	"product_id" uuid,
	"dedupe_key" text NOT NULL,
	"item_id" text,
	"sku" text,
	"title" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price" numeric(12, 2),
	"postage_charged" numeric(12, 2),
	"total_price" numeric(12, 2),
	"ebay_fees" numeric(12, 2),
	"ad_fees" numeric(12, 2),
	"sold_via_promoted" boolean,
	"currency" text NOT NULL,
	"sale_date" timestamp with time zone NOT NULL,
	"variation" text,
	"provenance" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "own_sales_values_check" CHECK ("own_sales"."quantity" > 0 and ("own_sales"."unit_price" is null or "own_sales"."unit_price" >= 0) and ("own_sales"."total_price" is null or "own_sales"."total_price" >= 0) and ("own_sales"."postage_charged" is null or "own_sales"."postage_charged" >= 0))
);
--> statement-breakpoint
CREATE TABLE "supplier_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"import_id" uuid,
	"product_id" uuid,
	"dedupe_key" text NOT NULL,
	"supplier" text NOT NULL,
	"product_url" text,
	"supplier_ref" text,
	"title" text NOT NULL,
	"price" numeric(12, 2),
	"postage" numeric(12, 2),
	"currency" text NOT NULL,
	"delivery_estimate" text,
	"delivery_days_min" integer,
	"delivery_days_max" integer,
	"stock_status" text NOT NULL,
	"variation" text,
	"brand" text,
	"attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"provenance" jsonb NOT NULL,
	"confidence" real NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_obs_values_check" CHECK (("supplier_observations"."price" is null or "supplier_observations"."price" >= 0) and ("supplier_observations"."postage" is null or "supplier_observations"."postage" >= 0) and "supplier_observations"."confidence" between 0 and 1),
	CONSTRAINT "supplier_obs_stock_check" CHECK ("supplier_observations"."stock_status" in ('in_stock', 'low_stock', 'out_of_stock', 'unknown'))
);
--> statement-breakpoint
CREATE TABLE "trend_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"import_id" uuid,
	"product_id" uuid,
	"dedupe_key" text NOT NULL,
	"keyword" text NOT NULL,
	"geo" text,
	"date_from" timestamp with time zone NOT NULL,
	"date_to" timestamp with time zone NOT NULL,
	"points" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"direction" text NOT NULL,
	"change_pct" numeric(10, 2),
	"latest_value" integer,
	"related_terms" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"provenance" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trend_obs_direction_check" CHECK ("trend_observations"."direction" in ('rising', 'falling', 'flat', 'insufficient')),
	CONSTRAINT "trend_obs_latest_check" CHECK ("trend_observations"."latest_value" is null or "trend_observations"."latest_value" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "intelligence_signals" DROP CONSTRAINT "signals_type_check";--> statement-breakpoint
ALTER TABLE "product_observations" DROP CONSTRAINT "product_obs_sales_evidence_check";--> statement-breakpoint
ALTER TABLE "product_observations" ADD COLUMN "sell_through_pct" numeric(6, 2);--> statement-breakpoint
ALTER TABLE "product_observations" ADD COLUMN "research_seller_count" integer;--> statement-breakpoint
ALTER TABLE "product_observations" ADD COLUMN "research_avg_sold_price" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "product_observations" ADD COLUMN "search_interest" integer;--> statement-breakpoint
ALTER TABLE "product_observations" ADD COLUMN "stock_status" text;--> statement-breakpoint
ALTER TABLE "product_observations" ADD COLUMN "evidence_sources" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "product_observations" ADD COLUMN "trigger" text DEFAULT 'analysis' NOT NULL;--> statement-breakpoint
ALTER TABLE "product_observations" ADD COLUMN "import_id" uuid;--> statement-breakpoint
ALTER TABLE "data_imports" ADD CONSTRAINT "data_imports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_research_observations" ADD CONSTRAINT "market_research_observations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_research_observations" ADD CONSTRAINT "market_research_observations_import_id_data_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."data_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_research_observations" ADD CONSTRAINT "market_research_observations_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "own_ad_stats" ADD CONSTRAINT "own_ad_stats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "own_ad_stats" ADD CONSTRAINT "own_ad_stats_import_id_data_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."data_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "own_listing_snapshots" ADD CONSTRAINT "own_listing_snapshots_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "own_listing_snapshots" ADD CONSTRAINT "own_listing_snapshots_import_id_data_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."data_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "own_listing_snapshots" ADD CONSTRAINT "own_listing_snapshots_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "own_sales" ADD CONSTRAINT "own_sales_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "own_sales" ADD CONSTRAINT "own_sales_import_id_data_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."data_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "own_sales" ADD CONSTRAINT "own_sales_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_observations" ADD CONSTRAINT "supplier_observations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_observations" ADD CONSTRAINT "supplier_observations_import_id_data_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."data_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_observations" ADD CONSTRAINT "supplier_observations_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trend_observations" ADD CONSTRAINT "trend_observations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trend_observations" ADD CONSTRAINT "trend_observations_import_id_data_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."data_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trend_observations" ADD CONSTRAINT "trend_observations_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "data_imports_user_time_idx" ON "data_imports" USING btree ("user_id","imported_at");--> statement-breakpoint
CREATE UNIQUE INDEX "research_obs_user_key" ON "market_research_observations" USING btree ("user_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "research_obs_product_time_idx" ON "market_research_observations" USING btree ("product_id","observed_at");--> statement-breakpoint
CREATE INDEX "research_obs_user_time_idx" ON "market_research_observations" USING btree ("user_id","observed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "own_ad_stats_user_key" ON "own_ad_stats" USING btree ("user_id","dedupe_key");--> statement-breakpoint
CREATE UNIQUE INDEX "own_listings_user_key" ON "own_listing_snapshots" USING btree ("user_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "own_listings_user_item_idx" ON "own_listing_snapshots" USING btree ("user_id","item_id","observed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "own_sales_user_key" ON "own_sales" USING btree ("user_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "own_sales_user_date_idx" ON "own_sales" USING btree ("user_id","sale_date");--> statement-breakpoint
CREATE INDEX "own_sales_user_item_idx" ON "own_sales" USING btree ("user_id","item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_obs_user_key" ON "supplier_observations" USING btree ("user_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "supplier_obs_product_time_idx" ON "supplier_observations" USING btree ("product_id","observed_at");--> statement-breakpoint
CREATE INDEX "supplier_obs_user_ref_idx" ON "supplier_observations" USING btree ("user_id","supplier_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "trend_obs_user_key" ON "trend_observations" USING btree ("user_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "trend_obs_product_time_idx" ON "trend_observations" USING btree ("product_id","observed_at");--> statement-breakpoint
ALTER TABLE "product_observations" ADD CONSTRAINT "product_observations_import_id_data_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."data_imports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intelligence_signals" ADD CONSTRAINT "signals_type_check" CHECK ("intelligence_signals"."type" in ('COMPETITION_DROP', 'COMPETITION_SPIKE', 'SUPPLIER_PRICE_DROP', 'SUPPLIER_PRICE_INCREASE', 'MARGIN_EXPANSION', 'MARGIN_COMPRESSION', 'PRICE_ANOMALY', 'MATCH_CONFIDENCE_DROP', 'SEASONAL_WINDOW_OPENING', 'SEASONAL_WINDOW_CLOSING', 'SELL_THROUGH_RISE', 'SELL_THROUGH_DROP', 'SEARCH_INTEREST_RISE', 'SEARCH_INTEREST_DROP', 'STOCK_OUT', 'BACK_IN_STOCK'));--> statement-breakpoint
ALTER TABLE "product_observations" ADD CONSTRAINT "product_obs_trigger_check" CHECK ("product_observations"."trigger" in ('analysis', 'import'));--> statement-breakpoint
ALTER TABLE "product_observations" ADD CONSTRAINT "product_obs_imported_check" CHECK (("product_observations"."sell_through_pct" is null or "product_observations"."sell_through_pct" between 0 and 9999) and ("product_observations"."research_seller_count" is null or "product_observations"."research_seller_count" >= 0) and ("product_observations"."research_avg_sold_price" is null or "product_observations"."research_avg_sold_price" >= 0) and ("product_observations"."search_interest" is null or "product_observations"."search_interest" between 0 and 100));--> statement-breakpoint
ALTER TABLE "product_observations" ADD CONSTRAINT "product_obs_sales_evidence_check" CHECK ("product_observations"."sales_evidence" in ('real', 'own_sales', 'research', 'observed', 'estimated', 'none'));--> statement-breakpoint
-- Row Level Security for the Real Data Ingestion tables (same model as 0003/0005):
-- the server writes as the table owner; through the Supabase Data API signed-in users can only
-- READ their own rows, anonymous users nothing. On local PGlite the Supabase part is skipped.
ALTER TABLE "data_imports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "own_sales" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "own_listing_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "own_ad_stats" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "market_research_observations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "supplier_observations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "trend_observations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
DECLARE
  t text;
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'auth' AND p.proname = 'uid')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    RAISE NOTICE 'Supabase auth schema/roles not found; skipping owner policies (local database).';
    RETURN;
  END IF;
  FOREACH t IN ARRAY ARRAY['data_imports', 'own_sales', 'own_listing_snapshots', 'own_ad_stats', 'market_research_observations', 'supplier_observations', 'trend_observations'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM authenticated', t);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_owner_select', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()))', t || '_owner_select', t);
  END LOOP;
END $$;
