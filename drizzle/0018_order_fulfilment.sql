CREATE TABLE "order_fulfilments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"state" text NOT NULL,
	"method" text,
	"supplier" text,
	"supplier_ref" text,
	"supplier_cost" numeric(12, 2),
	"events" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_fulfilments_state_check" CHECK ("order_fulfilments"."state" in ('new', 'ordered', 'dispatched', 'delivered', 'issue', 'cancelled')),
	CONSTRAINT "order_fulfilments_method_check" CHECK ("order_fulfilments"."method" is null or "order_fulfilments"."method" in ('own_stock', 'supplier_to_buyer', 'supplier_to_me')),
	CONSTRAINT "order_fulfilments_cost_check" CHECK ("order_fulfilments"."supplier_cost" is null or "order_fulfilments"."supplier_cost" >= 0)
);
--> statement-breakpoint
ALTER TABLE "own_sales" ADD COLUMN "order_ref" text;--> statement-breakpoint
ALTER TABLE "own_sales" ADD COLUMN "dispatched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order_fulfilments" ADD CONSTRAINT "order_fulfilments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_fulfilments" ADD CONSTRAINT "order_fulfilments_sale_id_own_sales_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."own_sales"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_fulfilments_user_sale" ON "order_fulfilments" USING btree ("user_id","sale_id");--> statement-breakpoint
CREATE INDEX "order_fulfilments_user_state_idx" ON "order_fulfilments" USING btree ("user_id","state");--> statement-breakpoint
ALTER TABLE public.order_fulfilments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='auth' AND p.proname='uid')
    AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON TABLE public.order_fulfilments FROM anon, authenticated;
    GRANT SELECT ON TABLE public.order_fulfilments TO authenticated;
    CREATE POLICY order_fulfilments_owner_select ON public.order_fulfilments FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
  END IF;
END $$;
