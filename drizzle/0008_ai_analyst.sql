CREATE TABLE "analyst_conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"mode" text DEFAULT 'AUTO' NOT NULL,
	"message_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "analyst_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"intent" text,
	"mode" text,
	"answer" jsonb,
	"verdict" text,
	"confidence_score" integer,
	"confidence_level" text,
	"product_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"seller_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"evidence_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"provider" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "analyst_messages_role_check" CHECK ("analyst_messages"."role" in ('user', 'analyst')),
	CONSTRAINT "analyst_messages_confidence_check" CHECK ("analyst_messages"."confidence_score" is null or "analyst_messages"."confidence_score" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "analyst_conversations" ADD CONSTRAINT "analyst_conversations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analyst_messages" ADD CONSTRAINT "analyst_messages_conversation_id_analyst_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."analyst_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analyst_messages" ADD CONSTRAINT "analyst_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "analyst_conversations_user_updated_idx" ON "analyst_conversations" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "analyst_messages_conversation_idx" ON "analyst_messages" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "analyst_messages_user_time_idx" ON "analyst_messages" USING btree ("user_id","created_at");--> statement-breakpoint
-- Row Level Security for the AI Analyst tables (same model as 0003/0005/0006/0007): the server
-- writes as the table owner; via the Supabase Data API a signed-in user can only READ their own
-- conversations and messages. anon gets nothing. On local PGlite the Supabase part is skipped.
ALTER TABLE "analyst_conversations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "analyst_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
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
  FOREACH t IN ARRAY ARRAY['analyst_conversations', 'analyst_messages'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM authenticated', t);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_owner_select', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()))', t || '_owner_select', t);
  END LOOP;
END $$;
