CREATE TABLE "agent_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"wave" integer DEFAULT 1 NOT NULL,
	"status" text NOT NULL,
	"verdict" text,
	"stance" text,
	"headline" text NOT NULL,
	"confidence_score" integer,
	"evidence_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"provenance" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"result" jsonb NOT NULL,
	"error" text,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_results_status_check" CHECK ("agent_results"."status" in ('completed', 'failed')),
	CONSTRAINT "agent_results_confidence_check" CHECK ("agent_results"."confidence_score" is null or "agent_results"."confidence_score" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "agent_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"objective" text NOT NULL,
	"intent" text,
	"status" text NOT NULL,
	"verdict" text,
	"verdict_label" text,
	"headline" text NOT NULL,
	"confidence_score" integer,
	"confidence_level" text,
	"audit_status" text,
	"agents_invoked" integer DEFAULT 0 NOT NULL,
	"agents_failed" integer DEFAULT 0 NOT NULL,
	"disagreements" integer DEFAULT 0 NOT NULL,
	"product_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"seller_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"analyst_conversation_id" uuid,
	"provider" text,
	"result" jsonb NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_runs_status_check" CHECK ("agent_runs"."status" in ('completed', 'partial', 'failed')),
	CONSTRAINT "agent_runs_confidence_check" CHECK ("agent_runs"."confidence_score" is null or "agent_runs"."confidence_score" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "agent_results" ADD CONSTRAINT "agent_results_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_results" ADD CONSTRAINT "agent_results_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_analyst_conversation_id_analyst_conversations_id_fk" FOREIGN KEY ("analyst_conversation_id") REFERENCES "public"."analyst_conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_results_run_role_idx" ON "agent_results" USING btree ("run_id","role");--> statement-breakpoint
CREATE INDEX "agent_results_user_created_idx" ON "agent_results" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_runs_user_created_idx" ON "agent_runs" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_runs_conversation_idx" ON "agent_runs" USING btree ("analyst_conversation_id");--> statement-breakpoint
-- Row Level Security for the multi-agent tables (same model as 0003/0005/0006/0007/0008): the
-- server writes as the table owner; via the Supabase Data API a signed-in user can only READ
-- their own runs and agent results. anon gets nothing. On local PGlite the Supabase part is skipped.
ALTER TABLE "agent_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_results" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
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
  FOREACH t IN ARRAY ARRAY['agent_runs', 'agent_results'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM authenticated', t);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_owner_select', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()))', t || '_owner_select', t);
  END LOOP;
END $$;
