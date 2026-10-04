-- Supabase Row Level Security: owner-only access for each user's private research data.
--
-- How access works:
--  * The Next.js server connects with its own database role (the table owner). It bypasses RLS
--    and scopes every query to the signed-in user in code (see src/lib/services/*).
--  * Supabase also exposes the public schema through its Data API to anyone holding the
--    publishable key. These policies make that path safe as defence in depth:
--      - anon (no signed-in user): no table privileges at all.
--      - authenticated: read-only, and only rows that belong to that user (auth.uid()).
--        All writes go through the server (validated with Zod + database constraints).
--      - Server-only tables (sessions, encrypted API credentials) and the shared cache of public
--        marketplace data (sellers, listings, listing snapshots) have no policy, so nothing is
--        visible through the Data API.
--
-- On local PGlite there is no `auth` schema or Supabase roles, so this migration does nothing.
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

  -- Least-privilege grants for the Data API roles.
  EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon';
  EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon';
  EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM authenticated';
  EXECUTE 'GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated';
  EXECUTE 'REVOKE ALL ON TABLE public.sessions, public.api_connections FROM authenticated';
  -- Same defaults for tables this role creates in future migrations.
  EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon';
  EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon';
  EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM authenticated';

  -- Make sure RLS is on everywhere (0001 enabled it; this also covers any table added since).
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;

  -- The user's own profile row.
  EXECUTE 'DROP POLICY IF EXISTS users_owner_select ON public.users';
  EXECUTE 'CREATE POLICY users_owner_select ON public.users FOR SELECT TO authenticated USING (id = (SELECT auth.uid()))';

  -- Tables with a user_id column.
  FOREACH t IN ARRAY ARRAY[
    'user_settings', 'products', 'product_analysis', 'watchlists', 'alerts', 'alert_events',
    'scans', 'usage_events', 'sales_observations'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_owner_select', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()))',
      t || '_owner_select', t);
  END LOOP;

  -- Child rows of a user's products.
  FOREACH t IN ARRAY ARRAY['source_product_snapshots', 'product_listing_matches'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_owner_select', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_id AND p.user_id = (SELECT auth.uid())))',
      t || '_owner_select', t);
  END LOOP;

  -- Results of a user's scans.
  EXECUTE 'DROP POLICY IF EXISTS scan_results_owner_select ON public.scan_results';
  EXECUTE 'CREATE POLICY scan_results_owner_select ON public.scan_results FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.scans s WHERE s.id = scan_id AND s.user_id = (SELECT auth.uid())))';
END $$;
