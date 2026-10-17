CREATE TABLE "opportunity_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"candidate_key" text NOT NULL,
	"keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"state" text NOT NULL,
	"product_id" uuid,
	"reason" text,
	"title" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opportunity_actions_state_check" CHECK ("opportunity_actions"."state" in ('rejected', 'promoted'))
);
--> statement-breakpoint
ALTER TABLE "companion_captures" DROP CONSTRAINT "companion_captures_page_type_check";--> statement-breakpoint
ALTER TABLE "opportunity_actions" ADD CONSTRAINT "opportunity_actions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_actions" ADD CONSTRAINT "opportunity_actions_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "opportunity_actions_user_key_idx" ON "opportunity_actions" USING btree ("user_id","candidate_key");--> statement-breakpoint
CREATE INDEX "opportunity_actions_user_state_idx" ON "opportunity_actions" USING btree ("user_id","state");--> statement-breakpoint
ALTER TABLE "companion_captures" ADD CONSTRAINT "companion_captures_page_type_check" CHECK ("companion_captures"."page_type" in ('product', 'listing', 'reviews', 'supplier', 'trend', 'generic', 'search_results', 'source_list'));--> statement-breakpoint
ALTER TABLE public.opportunity_actions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='auth' AND p.proname='uid')
    AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON TABLE public.opportunity_actions FROM anon, authenticated;
    GRANT SELECT ON TABLE public.opportunity_actions TO authenticated;
    CREATE POLICY opportunity_actions_owner_select ON public.opportunity_actions FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
  END IF;
END $$;
