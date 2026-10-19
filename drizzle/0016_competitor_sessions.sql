CREATE TABLE "competitor_research_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sellers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"period_days" integer NOT NULL,
	"results" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "competitor_sessions_period_check" CHECK ("competitor_research_sessions"."period_days" between 1 and 365)
);
--> statement-breakpoint
ALTER TABLE "competitor_research_sessions" ADD CONSTRAINT "competitor_research_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "competitor_sessions_user_time_idx" ON "competitor_research_sessions" USING btree ("user_id","created_at");--> statement-breakpoint
ALTER TABLE public.competitor_research_sessions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='auth' AND p.proname='uid')
    AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON TABLE public.competitor_research_sessions FROM anon, authenticated;
    GRANT SELECT ON TABLE public.competitor_research_sessions TO authenticated;
    CREATE POLICY competitor_research_sessions_owner_select ON public.competitor_research_sessions FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
  END IF;
END $$;
