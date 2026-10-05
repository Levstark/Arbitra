CREATE TABLE "companion_captures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"capture_id" uuid NOT NULL,
	"dedupe_key" text NOT NULL,
	"source_url" text NOT NULL,
	"source_domain" text NOT NULL,
	"page_title" text,
	"adapter" text NOT NULL,
	"adapter_version" integer NOT NULL,
	"page_type" text NOT NULL,
	"capture_method" text NOT NULL,
	"provenance_category" text NOT NULL,
	"captured_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"product_id" uuid,
	"import_id" uuid,
	"token_id" uuid,
	"payload" jsonb NOT NULL,
	"field_origins" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"unavailable" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"confidence" real NOT NULL,
	"status" text DEFAULT 'saved' NOT NULL,
	CONSTRAINT "companion_captures_page_type_check" CHECK ("companion_captures"."page_type" in ('product', 'listing', 'reviews', 'supplier', 'trend', 'generic')),
	CONSTRAINT "companion_captures_method_check" CHECK ("companion_captures"."capture_method" in ('page_adapter', 'user_selection', 'manual_entry', 'paste')),
	CONSTRAINT "companion_captures_category_check" CHECK ("companion_captures"."provenance_category" in ('DIRECTLY_OBSERVED', 'USER_SUPPLIED')),
	CONSTRAINT "companion_captures_status_check" CHECK ("companion_captures"."status" in ('saved', 'duplicate')),
	CONSTRAINT "companion_captures_confidence_check" CHECK ("companion_captures"."confidence" between 0 and 1)
);
--> statement-breakpoint
CREATE TABLE "companion_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"token_prefix" text NOT NULL,
	"scopes" jsonb DEFAULT '["capture"]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "listing_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"product_id" uuid,
	"capture_row_id" uuid NOT NULL,
	"source_url" text NOT NULL,
	"source_domain" text NOT NULL,
	"listing_id" text,
	"title" text,
	"price" numeric(12, 2),
	"postage" numeric(12, 2),
	"currency" text,
	"condition" text,
	"seller" text,
	"seller_feedback_score" integer,
	"seller_feedback_pct" numeric(5, 2),
	"sold_indicator" text,
	"sold_count" integer,
	"observed_at" timestamp with time zone NOT NULL,
	"provenance" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listing_obs_values_check" CHECK (("listing_observations"."price" is null or "listing_observations"."price" >= 0) and ("listing_observations"."postage" is null or "listing_observations"."postage" >= 0) and ("listing_observations"."sold_count" is null or "listing_observations"."sold_count" >= 0))
);
--> statement-breakpoint
CREATE TABLE "review_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"product_id" uuid,
	"capture_row_id" uuid NOT NULL,
	"source_url" text NOT NULL,
	"source_domain" text NOT NULL,
	"average_rating" numeric(3, 2),
	"review_count" integer,
	"distribution" jsonb,
	"excerpts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"positive_themes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"complaints" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"recurring_problems" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"themes_origin" text,
	"observed_at" timestamp with time zone NOT NULL,
	"provenance" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_obs_values_check" CHECK (("review_observations"."average_rating" is null or "review_observations"."average_rating" between 0 and 5) and ("review_observations"."review_count" is null or "review_observations"."review_count" >= 0))
);
--> statement-breakpoint
ALTER TABLE "product_observations" DROP CONSTRAINT "product_obs_imported_check";--> statement-breakpoint
ALTER TABLE "product_observations" ADD COLUMN "review_rating" numeric(3, 2);--> statement-breakpoint
ALTER TABLE "product_observations" ADD COLUMN "review_count" integer;--> statement-breakpoint
ALTER TABLE "companion_captures" ADD CONSTRAINT "companion_captures_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_captures" ADD CONSTRAINT "companion_captures_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_captures" ADD CONSTRAINT "companion_captures_import_id_data_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."data_imports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_captures" ADD CONSTRAINT "companion_captures_token_id_companion_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."companion_tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_tokens" ADD CONSTRAINT "companion_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_observations" ADD CONSTRAINT "listing_observations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_observations" ADD CONSTRAINT "listing_observations_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_observations" ADD CONSTRAINT "listing_observations_capture_row_id_companion_captures_id_fk" FOREIGN KEY ("capture_row_id") REFERENCES "public"."companion_captures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_observations" ADD CONSTRAINT "review_observations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_observations" ADD CONSTRAINT "review_observations_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_observations" ADD CONSTRAINT "review_observations_capture_row_id_companion_captures_id_fk" FOREIGN KEY ("capture_row_id") REFERENCES "public"."companion_captures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "companion_captures_user_capture_key" ON "companion_captures" USING btree ("user_id","capture_id");--> statement-breakpoint
CREATE INDEX "companion_captures_user_dedupe_idx" ON "companion_captures" USING btree ("user_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "companion_captures_user_time_idx" ON "companion_captures" USING btree ("user_id","received_at");--> statement-breakpoint
CREATE INDEX "companion_captures_product_time_idx" ON "companion_captures" USING btree ("product_id","captured_at");--> statement-breakpoint
CREATE UNIQUE INDEX "companion_tokens_hash_key" ON "companion_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "companion_tokens_user_idx" ON "companion_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "listing_obs_product_time_idx" ON "listing_observations" USING btree ("product_id","observed_at");--> statement-breakpoint
CREATE INDEX "listing_obs_user_time_idx" ON "listing_observations" USING btree ("user_id","observed_at");--> statement-breakpoint
CREATE INDEX "review_obs_product_time_idx" ON "review_observations" USING btree ("product_id","observed_at");--> statement-breakpoint
CREATE INDEX "review_obs_user_time_idx" ON "review_observations" USING btree ("user_id","observed_at");--> statement-breakpoint
ALTER TABLE "product_observations" ADD CONSTRAINT "product_obs_imported_check" CHECK (("product_observations"."sell_through_pct" is null or "product_observations"."sell_through_pct" between 0 and 9999) and ("product_observations"."research_seller_count" is null or "product_observations"."research_seller_count" >= 0) and ("product_observations"."research_avg_sold_price" is null or "product_observations"."research_avg_sold_price" >= 0) and ("product_observations"."search_interest" is null or "product_observations"."search_interest" between 0 and 100) and ("product_observations"."review_rating" is null or "product_observations"."review_rating" between 0 and 5) and ("product_observations"."review_count" is null or "product_observations"."review_count" >= 0));--> statement-breakpoint
-- Row Level Security for the Browser Companion tables (same model as 0003/0005/0006): the server
-- writes as the table owner; via the Supabase Data API signed-in users can only READ their own
-- captures and observations. companion_tokens gets NO client access at all (token hashes stay
-- server-side). On local PGlite the Supabase part is skipped.
ALTER TABLE "companion_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "companion_captures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "review_observations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "listing_observations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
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
  EXECUTE 'REVOKE ALL ON TABLE public.companion_tokens FROM anon, authenticated';
  FOREACH t IN ARRAY ARRAY['companion_captures', 'review_observations', 'listing_observations'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM authenticated', t);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_owner_select', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()))', t || '_owner_select', t);
  END LOOP;
END $$;
