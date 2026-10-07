CREATE TABLE "external_fx_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"base" text NOT NULL,
	"quote" text NOT NULL,
	"rate" double precision NOT NULL,
	"rate_date" text NOT NULL,
	"source" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "external_fx_rates_rate_check" CHECK ("external_fx_rates"."rate" > 0),
	CONSTRAINT "external_fx_rates_date_check" CHECK ("external_fx_rates"."rate_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
);
--> statement-breakpoint
CREATE TABLE "external_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"product_id" uuid,
	"provider" text NOT NULL,
	"source_type" text NOT NULL,
	"signal_class" text NOT NULL,
	"metric" text NOT NULL,
	"metric_label" text NOT NULL,
	"query" text NOT NULL,
	"region" text,
	"source_url" text,
	"source_id" text,
	"raw_number" double precision,
	"raw_text" text,
	"unit" text,
	"interpretation" text NOT NULL,
	"provenance" text NOT NULL,
	"provenance_label" text NOT NULL,
	"confidence" real NOT NULL,
	"missing_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"origin" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"captured_at" timestamp with time zone NOT NULL,
	"observed_at" timestamp with time zone,
	"dedupe_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "external_observations_provider_check" CHECK ("external_observations"."provider" in ('youtube', 'companies_house', 'gdelt', 'fx', 'open_food_facts', 'ebay', 'amazon_creators', 'descripio', 'pinterest')),
	CONSTRAINT "external_observations_signal_check" CHECK ("external_observations"."signal_class" in ('social_interest', 'news_attention', 'company_registration', 'fx_reference', 'product_reference', 'third_party_reviews')),
	CONSTRAINT "external_observations_provenance_check" CHECK ("external_observations"."provenance" in ('EXTERNAL_API', 'THIRD_PARTY')),
	CONSTRAINT "external_observations_origin_check" CHECK ("external_observations"."origin" in ('observed', 'inferred')),
	CONSTRAINT "external_observations_confidence_check" CHECK ("external_observations"."confidence" >= 0 and "external_observations"."confidence" <= 1),
	CONSTRAINT "external_observations_raw_check" CHECK ("external_observations"."raw_number" is null or "external_observations"."raw_text" is null)
);
--> statement-breakpoint
CREATE TABLE "external_provider_status" (
	"provider" text PRIMARY KEY NOT NULL,
	"last_status" text NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error_at" timestamp with time zone,
	"last_error_code" text,
	"rate_limited_until" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "external_provider_status_check" CHECK ("external_provider_status"."last_status" in ('CONNECTED', 'NOT_CONFIGURED', 'ERROR', 'RATE_LIMITED', 'OPTIONAL'))
);
--> statement-breakpoint
ALTER TABLE "external_observations" ADD CONSTRAINT "external_observations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_observations" ADD CONSTRAINT "external_observations_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "external_fx_rates_pair_date_idx" ON "external_fx_rates" USING btree ("base","quote","rate_date");--> statement-breakpoint
CREATE UNIQUE INDEX "external_observations_user_dedupe_idx" ON "external_observations" USING btree ("user_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "external_observations_user_product_idx" ON "external_observations" USING btree ("user_id","product_id","captured_at");--> statement-breakpoint
CREATE INDEX "external_observations_user_provider_idx" ON "external_observations" USING btree ("user_id","provider","captured_at");--> statement-breakpoint
CREATE INDEX "external_observations_product_idx" ON "external_observations" USING btree ("product_id");--> statement-breakpoint
-- Row Level Security for External Intelligence (same model as 0003/0005–0009): the server writes as
-- the table owner. Via the Supabase Data API a signed-in user can only READ their own external
-- observations; the provider-status table and the shared public FX-rate cache are server-only
-- (RLS on, no policies, no grants). anon gets nothing. On local PGlite the Supabase part is skipped.
ALTER TABLE "external_observations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "external_provider_status" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "external_fx_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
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
  -- user-owned: owner can read their own rows, nothing else
  EXECUTE 'REVOKE ALL ON TABLE public.external_observations FROM anon';
  EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.external_observations FROM authenticated';
  EXECUTE 'GRANT SELECT ON TABLE public.external_observations TO authenticated';
  EXECUTE 'DROP POLICY IF EXISTS external_observations_owner_select ON public.external_observations';
  EXECUTE 'CREATE POLICY external_observations_owner_select ON public.external_observations FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()))';
  -- server-only tables: no client access at all
  FOREACH t IN ARRAY ARRAY['external_provider_status', 'external_fx_rates'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
  END LOOP;
END $$;
