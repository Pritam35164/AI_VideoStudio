-- =============================================================================
-- 002_rls_and_storage.sql
-- Row Level Security, least-privilege grants, and private storage policies.
-- Apply immediately after 001_schema_and_ledger.sql in the Supabase SQL editor.
--
-- Trust model:
--   anon / authenticated  -> RLS enforced; no balance, role, ledger, or job writes
--   service_role          -> bypasses RLS; used ONLY by API and worker servers
--   storage bucket        -> private; clients receive short-lived signed URLs
--                            issued by the API after an ownership check
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Helper: admin check. SECURITY DEFINER so the policy can read profiles.role
-- without recursive RLS issues. search_path is pinned.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'admin'
  );
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.current_app_role()
RETURNS public.app_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.current_app_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_app_role() TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Enable RLS on every application table
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credit_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.video_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credit_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.demo_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scrape_telemetry ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.profiles FORCE ROW LEVEL SECURITY;
ALTER TABLE public.products FORCE ROW LEVEL SECURITY;
ALTER TABLE public.credit_accounts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.video_jobs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.credit_ledger FORCE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.demo_catalog FORCE ROW LEVEL SECURITY;
ALTER TABLE public.scrape_telemetry FORCE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- Least-privilege table grants
-- Default PUBLIC grants are revoked first. authenticated receives the minimum
-- needed for defense-in-depth reads. All privileged writes go through service_role.
-- -----------------------------------------------------------------------------
REVOKE ALL ON TABLE public.profiles FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.products FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.credit_accounts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.video_jobs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.credit_ledger FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.audit_logs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.demo_catalog FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.scrape_telemetry FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.profiles TO authenticated;
GRANT UPDATE (display_name) ON TABLE public.profiles TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.products TO authenticated;

GRANT SELECT ON TABLE public.credit_accounts TO authenticated;
GRANT SELECT ON TABLE public.video_jobs TO authenticated;
GRANT SELECT ON TABLE public.credit_ledger TO authenticated;

GRANT SELECT ON TABLE public.demo_catalog TO anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.profiles TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.products TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.credit_accounts TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.video_jobs TO service_role;
GRANT SELECT, INSERT ON TABLE public.credit_ledger TO service_role;
GRANT SELECT, INSERT ON TABLE public.audit_logs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.demo_catalog TO service_role;
GRANT SELECT, INSERT ON TABLE public.scrape_telemetry TO service_role;

-- Sequences used by scrape_telemetry
GRANT USAGE, SELECT ON SEQUENCE public.scrape_telemetry_id_seq TO service_role;

-- Ledger is append-only: even service_role has no UPDATE/DELETE grant.
REVOKE UPDATE, DELETE ON TABLE public.credit_ledger FROM service_role, authenticated, anon, PUBLIC;
REVOKE UPDATE, DELETE ON TABLE public.audit_logs FROM service_role, authenticated, anon, PUBLIC;

-- -----------------------------------------------------------------------------
-- profiles policies
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS profiles_select_own_or_admin ON public.profiles;
CREATE POLICY profiles_select_own_or_admin
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS profiles_update_own_display_name ON public.profiles;
CREATE POLICY profiles_update_own_display_name
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- No INSERT/DELETE policies for authenticated: profile rows are created by the
-- auth trigger (SECURITY DEFINER) and removed only via auth user cascade.

-- -----------------------------------------------------------------------------
-- products policies — owner CRUD; admin read
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS products_select_own_or_admin ON public.products;
CREATE POLICY products_select_own_or_admin
  ON public.products
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS products_insert_own ON public.products;
CREATE POLICY products_insert_own
  ON public.products
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS products_update_own ON public.products;
CREATE POLICY products_update_own
  ON public.products
  FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS products_delete_own ON public.products;
CREATE POLICY products_delete_own
  ON public.products
  FOR DELETE
  TO authenticated
  USING (user_id = auth.uid());

-- -----------------------------------------------------------------------------
-- credit_accounts — read own or admin; no client writes
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS credit_accounts_select_own_or_admin ON public.credit_accounts;
CREATE POLICY credit_accounts_select_own_or_admin
  ON public.credit_accounts
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

-- -----------------------------------------------------------------------------
-- video_jobs — read own or admin; no client writes (status is server-owned)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS video_jobs_select_own_or_admin ON public.video_jobs;
CREATE POLICY video_jobs_select_own_or_admin
  ON public.video_jobs
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

-- -----------------------------------------------------------------------------
-- credit_ledger — read own or admin; append-only and server-written
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS credit_ledger_select_own_or_admin ON public.credit_ledger;
CREATE POLICY credit_ledger_select_own_or_admin
  ON public.credit_ledger
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

-- -----------------------------------------------------------------------------
-- audit_logs — admin read only
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS audit_logs_select_admin ON public.audit_logs;
CREATE POLICY audit_logs_select_admin
  ON public.audit_logs
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

-- -----------------------------------------------------------------------------
-- demo_catalog — public read of published fictional items
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS demo_catalog_public_read ON public.demo_catalog;
CREATE POLICY demo_catalog_public_read
  ON public.demo_catalog
  FOR SELECT
  TO anon, authenticated
  USING (is_published = true);

-- -----------------------------------------------------------------------------
-- scrape_telemetry — no client access
-- -----------------------------------------------------------------------------
-- RLS enabled and no policies for anon/authenticated => default deny.

-- -----------------------------------------------------------------------------
-- service_role policies (belt and suspenders; service_role already bypasses RLS
-- in Supabase, but FORCE ROW LEVEL SECURITY can surprise table-owner sessions)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS profiles_service_all ON public.profiles;
CREATE POLICY profiles_service_all
  ON public.profiles FOR ALL TO service_role
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS products_service_all ON public.products;
CREATE POLICY products_service_all
  ON public.products FOR ALL TO service_role
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS credit_accounts_service_all ON public.credit_accounts;
CREATE POLICY credit_accounts_service_all
  ON public.credit_accounts FOR ALL TO service_role
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS video_jobs_service_all ON public.video_jobs;
CREATE POLICY video_jobs_service_all
  ON public.video_jobs FOR ALL TO service_role
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS credit_ledger_service_select ON public.credit_ledger;
CREATE POLICY credit_ledger_service_select
  ON public.credit_ledger FOR SELECT TO service_role
  USING (true);

DROP POLICY IF EXISTS credit_ledger_service_insert ON public.credit_ledger;
CREATE POLICY credit_ledger_service_insert
  ON public.credit_ledger FOR INSERT TO service_role
  WITH CHECK (true);

DROP POLICY IF EXISTS audit_logs_service_select ON public.audit_logs;
CREATE POLICY audit_logs_service_select
  ON public.audit_logs FOR SELECT TO service_role
  USING (true);

DROP POLICY IF EXISTS audit_logs_service_insert ON public.audit_logs;
CREATE POLICY audit_logs_service_insert
  ON public.audit_logs FOR INSERT TO service_role
  WITH CHECK (true);

DROP POLICY IF EXISTS demo_catalog_service_all ON public.demo_catalog;
CREATE POLICY demo_catalog_service_all
  ON public.demo_catalog FOR ALL TO service_role
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS scrape_telemetry_service_select ON public.scrape_telemetry;
CREATE POLICY scrape_telemetry_service_select
  ON public.scrape_telemetry FOR SELECT TO service_role
  USING (true);

DROP POLICY IF EXISTS scrape_telemetry_service_insert ON public.scrape_telemetry;
CREATE POLICY scrape_telemetry_service_insert
  ON public.scrape_telemetry FOR INSERT TO service_role
  WITH CHECK (true);

-- -----------------------------------------------------------------------------
-- Function execute grants — money movement is service_role only
-- -----------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION public.grant_credits(uuid, integer, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_job_and_reserve_credits(uuid, text, uuid, text, integer, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_job_processing(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.increment_job_attempt(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_job_success(uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.refund_job_credits(uuid, public.job_status, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.retry_failed_job(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_stale_jobs(integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_audit_event(uuid, text, text, text, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.grant_credits(uuid, integer, text, text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.create_job_and_reserve_credits(uuid, text, uuid, text, integer, text, integer) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_job_processing(uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.increment_job_attempt(uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.finalize_job_success(uuid, text, text, text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.refund_job_credits(uuid, public.job_status, text, text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.retry_failed_job(uuid, uuid, text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.reconcile_stale_jobs(integer, text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.record_audit_event(uuid, text, text, text, text, jsonb) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public._lock_credit_account(uuid) FROM anon, authenticated, PUBLIC;

-- -----------------------------------------------------------------------------
-- Private storage bucket: generated-videos
-- Direct client download/list/upload is denied. The API uses the service role
-- to write objects and to mint short-lived signed URLs after ownership checks.
-- -----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'generated-videos',
  'generated-videos',
  false,
  52428800, -- 50 MiB: Supabase Free tier max object size
  ARRAY['video/mp4', 'application/json', 'text/plain']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Drop any previously created permissive policies with the same names.
DROP POLICY IF EXISTS generated_videos_no_anon_select ON storage.objects;
DROP POLICY IF EXISTS generated_videos_no_auth_select ON storage.objects;
DROP POLICY IF EXISTS generated_videos_no_anon_insert ON storage.objects;
DROP POLICY IF EXISTS generated_videos_no_auth_insert ON storage.objects;
DROP POLICY IF EXISTS generated_videos_no_anon_update ON storage.objects;
DROP POLICY IF EXISTS generated_videos_no_auth_update ON storage.objects;
DROP POLICY IF EXISTS generated_videos_no_anon_delete ON storage.objects;
DROP POLICY IF EXISTS generated_videos_no_auth_delete ON storage.objects;
DROP POLICY IF EXISTS generated_videos_service_select ON storage.objects;
DROP POLICY IF EXISTS generated_videos_service_insert ON storage.objects;
DROP POLICY IF EXISTS generated_videos_service_update ON storage.objects;
DROP POLICY IF EXISTS generated_videos_service_delete ON storage.objects;

-- RESTRICTIVE policies AND with any other permissive storage policy.
-- A row in generated-videos fails the check and is hidden from browser roles
-- even if a broader project-level storage policy exists.
CREATE POLICY generated_videos_no_anon_select
  ON storage.objects AS RESTRICTIVE FOR SELECT TO anon
  USING (bucket_id <> 'generated-videos');

CREATE POLICY generated_videos_no_auth_select
  ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id <> 'generated-videos');

CREATE POLICY generated_videos_no_anon_insert
  ON storage.objects AS RESTRICTIVE FOR INSERT TO anon
  WITH CHECK (bucket_id <> 'generated-videos');

CREATE POLICY generated_videos_no_auth_insert
  ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (bucket_id <> 'generated-videos');

CREATE POLICY generated_videos_no_anon_update
  ON storage.objects AS RESTRICTIVE FOR UPDATE TO anon
  USING (bucket_id <> 'generated-videos')
  WITH CHECK (bucket_id <> 'generated-videos');

CREATE POLICY generated_videos_no_auth_update
  ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (bucket_id <> 'generated-videos')
  WITH CHECK (bucket_id <> 'generated-videos');

CREATE POLICY generated_videos_no_anon_delete
  ON storage.objects AS RESTRICTIVE FOR DELETE TO anon
  USING (bucket_id <> 'generated-videos');

CREATE POLICY generated_videos_no_auth_delete
  ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (bucket_id <> 'generated-videos');

-- service_role access for worker uploads and API signed-URL issuance
CREATE POLICY generated_videos_service_select
  ON storage.objects FOR SELECT TO service_role
  USING (bucket_id = 'generated-videos');

CREATE POLICY generated_videos_service_insert
  ON storage.objects FOR INSERT TO service_role
  WITH CHECK (bucket_id = 'generated-videos');

CREATE POLICY generated_videos_service_update
  ON storage.objects FOR UPDATE TO service_role
  USING (bucket_id = 'generated-videos')
  WITH CHECK (bucket_id = 'generated-videos');

CREATE POLICY generated_videos_service_delete
  ON storage.objects FOR DELETE TO service_role
  USING (bucket_id = 'generated-videos');

COMMENT ON TABLE public.credit_ledger IS
  'Append-only. RLS: owner/admin SELECT. No client INSERT/UPDATE/DELETE. service_role INSERT only.';
COMMENT ON TABLE public.video_jobs IS
  'RLS: owner/admin SELECT. Status, output path, and credits are server-owned.';
COMMENT ON TABLE public.demo_catalog IS
  'Public read of published fictional items. Used as the controlled scraping-test target.';
