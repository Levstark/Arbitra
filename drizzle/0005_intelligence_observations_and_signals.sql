CREATE TABLE "intelligence_signals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"signal_key" text NOT NULL,
	"type" text NOT NULL,
	"severity" text NOT NULL,
	"detected_at" timestamp with time zone NOT NULL,
	"from_observed_at" timestamp with time zone,
	"to_observed_at" timestamp with time zone NOT NULL,
	"title" text NOT NULL,
	"detail" text NOT NULL,
	"before_value" numeric(14, 4),
	"after_value" numeric(14, 4),
	"change_value" numeric(14, 4),
	"change_pct" numeric(10, 2),
	"event_id" text,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"confidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signals_type_check" CHECK ("intelligence_signals"."type" in ('COMPETITION_DROP', 'COMPETITION_SPIKE', 'SUPPLIER_PRICE_DROP', 'SUPPLIER_PRICE_INCREASE', 'MARGIN_EXPANSION', 'MARGIN_COMPRESSION', 'PRICE_ANOMALY', 'MATCH_CONFIDENCE_DROP', 'SEASONAL_WINDOW_OPENING', 'SEASONAL_WINDOW_CLOSING')),
	CONSTRAINT "signals_severity_check" CHECK ("intelligence_signals"."severity" in ('positive', 'info', 'warning', 'critical'))
);
--> statement-breakpoint
CREATE TABLE "product_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"analysis_id" uuid,
	"observed_at" timestamp with time zone NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"data_source" text NOT NULL,
	"supplier_price" numeric(12, 2),
	"supplier_price_source" text,
	"market_median_price" numeric(12, 2),
	"market_lowest_price" numeric(12, 2),
	"market_highest_price" numeric(12, 2),
	"competitor_count" integer,
	"unique_sellers" integer,
	"similar_count" integer,
	"competitor_listing_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"competitor_seller_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"margin_pct" numeric(7, 2),
	"net_profit" numeric(12, 2),
	"match_confidence" integer,
	"data_confidence" integer,
	"opportunity_score" integer,
	"demand_score" integer,
	"competition_score" integer,
	"profitability_score" integer,
	"risk_score" integer,
	"momentum_score" integer,
	"classification" text,
	"sales_evidence" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_obs_sales_evidence_check" CHECK ("product_observations"."sales_evidence" in ('real', 'observed', 'estimated', 'none')),
	CONSTRAINT "product_obs_scores_check" CHECK (("product_observations"."opportunity_score" is null or "product_observations"."opportunity_score" between 0 and 100) and ("product_observations"."demand_score" is null or "product_observations"."demand_score" between 0 and 100) and ("product_observations"."competition_score" is null or "product_observations"."competition_score" between 0 and 100) and ("product_observations"."profitability_score" is null or "product_observations"."profitability_score" between 0 and 100) and ("product_observations"."risk_score" is null or "product_observations"."risk_score" between 0 and 100) and ("product_observations"."momentum_score" is null or "product_observations"."momentum_score" between 0 and 100) and ("product_observations"."match_confidence" is null or "product_observations"."match_confidence" between 0 and 100) and ("product_observations"."data_confidence" is null or "product_observations"."data_confidence" between 0 and 100)),
	CONSTRAINT "product_obs_amounts_check" CHECK (("product_observations"."supplier_price" is null or "product_observations"."supplier_price" >= 0) and ("product_observations"."market_median_price" is null or "product_observations"."market_median_price" >= 0) and ("product_observations"."market_lowest_price" is null or "product_observations"."market_lowest_price" >= 0) and ("product_observations"."market_highest_price" is null or "product_observations"."market_highest_price" >= 0) and ("product_observations"."competitor_count" is null or "product_observations"."competitor_count" >= 0) and ("product_observations"."unique_sellers" is null or "product_observations"."unique_sellers" >= 0) and ("product_observations"."similar_count" is null or "product_observations"."similar_count" >= 0))
);
--> statement-breakpoint
CREATE TABLE "seller_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"seller_uuid" uuid NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"feedback_score" integer,
	"feedback_percentage" real,
	"active_listings_seen" integer NOT NULL,
	"listing_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"data_source" text NOT NULL,
	CONSTRAINT "seller_obs_counts_check" CHECK ("seller_observations"."active_listings_seen" >= 0 and ("seller_observations"."feedback_score" is null or "seller_observations"."feedback_score" >= 0))
);
--> statement-breakpoint
ALTER TABLE "intelligence_signals" ADD CONSTRAINT "intelligence_signals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intelligence_signals" ADD CONSTRAINT "intelligence_signals_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_observations" ADD CONSTRAINT "product_observations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_observations" ADD CONSTRAINT "product_observations_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_observations" ADD CONSTRAINT "product_observations_analysis_id_product_analysis_id_fk" FOREIGN KEY ("analysis_id") REFERENCES "public"."product_analysis"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seller_observations" ADD CONSTRAINT "seller_observations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seller_observations" ADD CONSTRAINT "seller_observations_seller_uuid_sellers_id_fk" FOREIGN KEY ("seller_uuid") REFERENCES "public"."sellers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "signals_user_key" ON "intelligence_signals" USING btree ("user_id","signal_key");--> statement-breakpoint
CREATE INDEX "signals_user_time_idx" ON "intelligence_signals" USING btree ("user_id","detected_at");--> statement-breakpoint
CREATE INDEX "signals_product_time_idx" ON "intelligence_signals" USING btree ("product_id","detected_at");--> statement-breakpoint
CREATE INDEX "product_obs_product_time_idx" ON "product_observations" USING btree ("product_id","observed_at");--> statement-breakpoint
CREATE INDEX "product_obs_user_time_idx" ON "product_observations" USING btree ("user_id","observed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "product_obs_analysis_key" ON "product_observations" USING btree ("analysis_id");--> statement-breakpoint
CREATE INDEX "seller_obs_seller_time_idx" ON "seller_observations" USING btree ("seller_uuid","observed_at");--> statement-breakpoint
CREATE INDEX "seller_obs_user_time_idx" ON "seller_observations" USING btree ("user_id","observed_at");--> statement-breakpoint
-- Row Level Security for the Commerce Intelligence tables (same model as 0003):
-- the server writes as the table owner; through the Supabase Data API signed-in users can only
-- READ their own rows, anonymous users nothing. On local PGlite the Supabase part is skipped.
ALTER TABLE "product_observations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "seller_observations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "intelligence_signals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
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
  FOREACH t IN ARRAY ARRAY['product_observations', 'seller_observations', 'intelligence_signals'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM authenticated', t);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_owner_select', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()))', t || '_owner_select', t);
  END LOOP;
END $$;
