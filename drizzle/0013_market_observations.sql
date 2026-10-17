CREATE TABLE "market_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"product_id" uuid,
	"item_id" text,
	"title" text NOT NULL,
	"url" text,
	"price" numeric(12, 2),
	"postage" numeric(12, 2),
	"currency" text,
	"condition" text,
	"seller" text,
	"status" text NOT NULL,
	"ended_at" timestamp with time zone,
	"quantity_sold" integer,
	"quantity_sold_text" text,
	"best_offer" text DEFAULT 'none' NOT NULL,
	"promoted" boolean DEFAULT false NOT NULL,
	"position" integer,
	"page_number" integer,
	"identifiers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"item_specifics" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"match_class" text NOT NULL,
	"match_score" integer NOT NULL,
	"match_reasons" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "market_obs_status_check" CHECK ("market_observations"."status" in ('active', 'sold', 'unsold')),
	CONSTRAINT "market_obs_best_offer_check" CHECK ("market_observations"."best_offer" in ('none', 'available', 'accepted')),
	CONSTRAINT "market_obs_match_check" CHECK ("market_observations"."match_class" in ('EXACT', 'STRONG', 'POSSIBLE', 'WEAK', 'NONE') and "market_observations"."match_score" between 0 and 100),
	CONSTRAINT "market_obs_values_check" CHECK (("market_observations"."price" is null or "market_observations"."price" >= 0) and ("market_observations"."postage" is null or "market_observations"."postage" >= 0) and ("market_observations"."quantity_sold" is null or "market_observations"."quantity_sold" >= 0))
);
--> statement-breakpoint
CREATE TABLE "market_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"product_id" uuid,
	"capture_row_id" uuid NOT NULL,
	"marketplace" text DEFAULT 'ebay_uk' NOT NULL,
	"kind" text NOT NULL,
	"query" text,
	"filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"page_number" integer,
	"total_results" integer,
	"rows_on_page" integer NOT NULL,
	"sorted_by_recent" boolean,
	"source_url" text NOT NULL,
	"currency" text,
	"observed_at" timestamp with time zone NOT NULL,
	"provenance" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "market_snapshots_kind_check" CHECK ("market_snapshots"."kind" in ('search', 'sold', 'completed', 'listing')),
	CONSTRAINT "market_snapshots_counts_check" CHECK ("market_snapshots"."rows_on_page" >= 0 and ("market_snapshots"."total_results" is null or "market_snapshots"."total_results" >= 0) and ("market_snapshots"."page_number" is null or "market_snapshots"."page_number" >= 1))
);
--> statement-breakpoint
ALTER TABLE "companion_captures" DROP CONSTRAINT "companion_captures_page_type_check";--> statement-breakpoint
ALTER TABLE "market_observations" ADD CONSTRAINT "market_observations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_observations" ADD CONSTRAINT "market_observations_snapshot_id_market_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."market_snapshots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_observations" ADD CONSTRAINT "market_observations_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_snapshots" ADD CONSTRAINT "market_snapshots_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_snapshots" ADD CONSTRAINT "market_snapshots_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_snapshots" ADD CONSTRAINT "market_snapshots_capture_row_id_companion_captures_id_fk" FOREIGN KEY ("capture_row_id") REFERENCES "public"."companion_captures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "market_obs_product_time_idx" ON "market_observations" USING btree ("product_id","observed_at");--> statement-breakpoint
CREATE INDEX "market_obs_user_time_idx" ON "market_observations" USING btree ("user_id","observed_at");--> statement-breakpoint
CREATE INDEX "market_obs_snapshot_idx" ON "market_observations" USING btree ("snapshot_id");--> statement-breakpoint
CREATE INDEX "market_obs_user_item_idx" ON "market_observations" USING btree ("user_id","item_id");--> statement-breakpoint
CREATE INDEX "market_snapshots_user_time_idx" ON "market_snapshots" USING btree ("user_id","observed_at");--> statement-breakpoint
CREATE INDEX "market_snapshots_product_time_idx" ON "market_snapshots" USING btree ("product_id","observed_at");--> statement-breakpoint
ALTER TABLE "companion_captures" ADD CONSTRAINT "companion_captures_page_type_check" CHECK ("companion_captures"."page_type" in ('product', 'listing', 'reviews', 'supplier', 'trend', 'generic', 'search_results'));--> statement-breakpoint
ALTER TABLE public.market_snapshots ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.market_observations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='auth' AND p.proname='uid')
    AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON TABLE public.market_snapshots FROM anon, authenticated;
    REVOKE ALL ON TABLE public.market_observations FROM anon, authenticated;
    GRANT SELECT ON TABLE public.market_snapshots TO authenticated;
    GRANT SELECT ON TABLE public.market_observations TO authenticated;
    CREATE POLICY market_snapshots_owner_select ON public.market_snapshots FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
    CREATE POLICY market_observations_owner_select ON public.market_observations FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
  END IF;
END $$;
