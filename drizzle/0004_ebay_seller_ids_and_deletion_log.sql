CREATE TABLE "ebay_account_deletions" (
	"notification_id" text PRIMARY KEY NOT NULL,
	"event_date" timestamp with time zone,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"status" text DEFAULT 'processing' NOT NULL,
	"result" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	CONSTRAINT "ebay_account_deletions_status_check" CHECK ("ebay_account_deletions"."status" in ('processing', 'processed', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "sellers" ADD COLUMN "ebay_user_id" text;--> statement-breakpoint
CREATE INDEX "sellers_ebay_user_idx" ON "sellers" USING btree ("ebay_user_id");--> statement-breakpoint
-- Server-only compliance log: RLS on with no policies, and no Data API privileges (Supabase only).
ALTER TABLE "ebay_account_deletions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.ebay_account_deletions FROM anon, authenticated';
  END IF;
END $$;
