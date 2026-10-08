CREATE TABLE "listing_draft_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"draft_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"edit" jsonb NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "listing_draft_revisions" ADD CONSTRAINT "listing_draft_revisions_draft_id_listing_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."listing_drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_draft_revisions" ADD CONSTRAINT "listing_draft_revisions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "draft_revisions_draft_revision_idx" ON "listing_draft_revisions" USING btree ("draft_id","revision");--> statement-breakpoint
CREATE INDEX "draft_revisions_user_idx" ON "listing_draft_revisions" USING btree ("user_id");
--> statement-breakpoint
ALTER TABLE public.listing_draft_revisions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='auth' AND p.proname='uid')
    AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON TABLE public.listing_draft_revisions FROM anon, authenticated;
    GRANT SELECT ON TABLE public.listing_draft_revisions TO authenticated;
    CREATE POLICY draft_revisions_owner_select ON public.listing_draft_revisions FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
  END IF;
END $$;
