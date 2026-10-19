CREATE TABLE "marketplace_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"action_key" text NOT NULL,
	"kind" text NOT NULL,
	"product_id" uuid,
	"state" text NOT NULL,
	"proposal" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketplace_actions_state_check" CHECK ("marketplace_actions"."state" in ('approved', 'dismissed', 'done')),
	CONSTRAINT "marketplace_actions_kind_check" CHECK ("marketplace_actions"."kind" in ('price', 'stock', 'listing', 'research'))
);
--> statement-breakpoint
ALTER TABLE "marketplace_actions" ADD CONSTRAINT "marketplace_actions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketplace_actions" ADD CONSTRAINT "marketplace_actions_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "marketplace_actions_user_key" ON "marketplace_actions" USING btree ("user_id","action_key");--> statement-breakpoint
CREATE INDEX "marketplace_actions_user_time_idx" ON "marketplace_actions" USING btree ("user_id","decided_at");--> statement-breakpoint
ALTER TABLE public.marketplace_actions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='auth' AND p.proname='uid')
    AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON TABLE public.marketplace_actions FROM anon, authenticated;
    GRANT SELECT ON TABLE public.marketplace_actions TO authenticated;
    CREATE POLICY marketplace_actions_owner_select ON public.marketplace_actions FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
  END IF;
END $$;
