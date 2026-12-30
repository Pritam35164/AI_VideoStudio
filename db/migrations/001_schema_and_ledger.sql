-- =============================================================================
-- 001_schema_and_ledger.sql
-- EDXSO AI Video Studio — core schema, append-only credit ledger, and
-- transactional job/credit state-machine functions.
--
-- Apply in the Supabase SQL editor (or psql against the Supabase database).
-- Depends on auth.users. Apply 002_rls_and_storage.sql immediately after this file.
--
-- Credit model:
--   generation cost = 10 credits (overridable per call, default 10)
--   available_balance  = spendable credits
--   reserved_balance   = credits held for in-flight jobs
--   credit_ledger      = append-only history (grant | reserve | finalize | refund)
--
-- Clients MUST NOT mutate balances, roles, or job status. All money movement
-- goes through the SECURITY DEFINER functions at the bottom of this file,
-- which are executable only by service_role (see migration 002).
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- Enumerations
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'app_role') THEN
    CREATE TYPE public.app_role AS ENUM ('user', 'admin');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'job_status') THEN
    CREATE TYPE public.job_status AS ENUM (
      'queued',
      'processing',
      'completed',
      'failed',
      'refunded',
      'enqueue_failed',
      'abandoned_refunded'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ledger_entry_type') THEN
    CREATE TYPE public.ledger_entry_type AS ENUM ('grant', 'reserve', 'finalize', 'refund');
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- profiles — role lives here and in auth app_metadata, never in user-editable body
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id            uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  email         text NOT NULL UNIQUE,
  display_name  text NOT NULL,
  role          public.app_role NOT NULL DEFAULT 'user',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_email_example_or_real CHECK (char_length(email) BETWEEN 3 AND 320),
  CONSTRAINT profiles_display_name_len CHECK (char_length(display_name) BETWEEN 1 AND 80)
);

COMMENT ON TABLE public.profiles IS
  'Application profile. role is sourced from this table / auth app_metadata and is not user-editable.';
COMMENT ON COLUMN public.profiles.role IS
  'Authorization role. Never accept this value from a client request body.';

-- -----------------------------------------------------------------------------
-- products — user-owned catalog of uploaded product metadata (no binary secrets)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.products (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  name             text NOT NULL,
  description      text,
  thumbnail_name   text,
  thumbnail_bytes  integer,
  thumbnail_mime   text,
  ad_brief         text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT products_name_len CHECK (char_length(name) BETWEEN 1 AND 120),
  CONSTRAINT products_description_len CHECK (description IS NULL OR char_length(description) <= 2000),
  CONSTRAINT products_ad_brief_len CHECK (ad_brief IS NULL OR char_length(ad_brief) <= 2000),
  CONSTRAINT products_thumbnail_bytes_nonneg CHECK (thumbnail_bytes IS NULL OR thumbnail_bytes >= 0),
  CONSTRAINT products_thumbnail_mime_safe CHECK (
    thumbnail_mime IS NULL OR thumbnail_mime IN ('image/jpeg', 'image/png', 'image/webp')
  )
);

CREATE INDEX IF NOT EXISTS products_user_id_idx ON public.products (user_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- credit_accounts — locked row used by SELECT ... FOR UPDATE
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.credit_accounts (
  user_id             uuid PRIMARY KEY REFERENCES public.profiles (id) ON DELETE CASCADE,
  available_balance   integer NOT NULL DEFAULT 0,
  reserved_balance    integer NOT NULL DEFAULT 0,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_accounts_available_nonneg CHECK (available_balance >= 0),
  CONSTRAINT credit_accounts_reserved_nonneg CHECK (reserved_balance >= 0)
);

COMMENT ON TABLE public.credit_accounts IS
  'Current balances. Mutated only inside ledger transactions. Clients have SELECT-own via RLS and no write grants.';

-- -----------------------------------------------------------------------------
-- video_jobs — one row per generation; idempotency is (user_id, idempotency_key)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.video_jobs (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  product_id             uuid REFERENCES public.products (id) ON DELETE SET NULL,
  idempotency_key        text NOT NULL,
  status                 public.job_status NOT NULL DEFAULT 'queued',
  reserved_credits       integer NOT NULL,
  attempts               integer NOT NULL DEFAULT 0,
  max_attempts           integer NOT NULL DEFAULT 3,
  request_id             text,
  ad_brief               text,
  failure_reason         text,
  output_object_path     text,
  output_content_type    text,
  bullmq_job_id          text,
  queued_at              timestamptz NOT NULL DEFAULT now(),
  processing_started_at  timestamptz,
  completed_at           timestamptz,
  failed_at              timestamptz,
  refunded_at            timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT video_jobs_idempotency_unique UNIQUE (user_id, idempotency_key),
  CONSTRAINT video_jobs_idempotency_len CHECK (char_length(idempotency_key) BETWEEN 8 AND 128),
  CONSTRAINT video_jobs_reserved_credits_pos CHECK (reserved_credits > 0),
  CONSTRAINT video_jobs_attempts_nonneg CHECK (attempts >= 0),
  CONSTRAINT video_jobs_max_attempts_pos CHECK (max_attempts BETWEEN 1 AND 10),
  CONSTRAINT video_jobs_ad_brief_len CHECK (ad_brief IS NULL OR char_length(ad_brief) <= 2000),
  CONSTRAINT video_jobs_failure_reason_len CHECK (failure_reason IS NULL OR char_length(failure_reason) <= 500)
);

CREATE INDEX IF NOT EXISTS video_jobs_user_created_idx
  ON public.video_jobs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS video_jobs_status_updated_idx
  ON public.video_jobs (status, updated_at);
CREATE INDEX IF NOT EXISTS video_jobs_stale_idx
  ON public.video_jobs (status, queued_at)
  WHERE status IN ('queued', 'processing');

COMMENT ON TABLE public.video_jobs IS
  'Generation jobs. Status transitions are performed only by service-role functions / worker.';
COMMENT ON COLUMN public.video_jobs.output_object_path IS
  'Private storage object key. Never a public URL. API issues short-lived signed URLs after ownership check.';
COMMENT ON COLUMN public.video_jobs.failure_reason IS
  'Sanitized failure text safe to return to the job owner. Do not store stack traces or internal hostnames.';

-- -----------------------------------------------------------------------------
-- credit_ledger — append-only. Unique (job_id, entry_type) blocks double reserve/refund.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.credit_ledger (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  job_id          uuid REFERENCES public.video_jobs (id) ON DELETE RESTRICT,
  entry_type      public.ledger_entry_type NOT NULL,
  delta           integer NOT NULL,
  balance_after   integer NOT NULL,
  reserved_after  integer NOT NULL,
  reason          text NOT NULL,
  request_id      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_ledger_reason_len CHECK (char_length(reason) BETWEEN 1 AND 240),
  CONSTRAINT credit_ledger_grant_has_no_job CHECK (
    (entry_type = 'grant' AND job_id IS NULL AND delta > 0)
    OR (entry_type <> 'grant' AND job_id IS NOT NULL)
  ),
  CONSTRAINT credit_ledger_reserve_delta CHECK (
    entry_type <> 'reserve' OR delta < 0
  ),
  CONSTRAINT credit_ledger_refund_delta CHECK (
    entry_type <> 'refund' OR delta > 0
  ),
  CONSTRAINT credit_ledger_finalize_delta CHECK (
    entry_type <> 'finalize' OR delta = 0
  )
);

-- One reserve / finalize / refund per job. Grants are not job-scoped.
CREATE UNIQUE INDEX IF NOT EXISTS credit_ledger_job_entry_unique
  ON public.credit_ledger (job_id, entry_type)
  WHERE job_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS credit_ledger_user_created_idx
  ON public.credit_ledger (user_id, created_at DESC);

COMMENT ON TABLE public.credit_ledger IS
  'Append-only credit history. UPDATE and DELETE are rejected by trigger for every role, including table owner sessions that hit the trigger.';

-- -----------------------------------------------------------------------------
-- audit_logs — admin and security-relevant actions
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  actor_role    public.app_role,
  action        text NOT NULL,
  target_type   text,
  target_id     text,
  request_id    text,
  metadata      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT audit_logs_action_len CHECK (char_length(action) BETWEEN 1 AND 80)
);

CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_action_idx ON public.audit_logs (action, created_at DESC);

-- -----------------------------------------------------------------------------
-- demo_catalog — fictional public items used only as the controlled scraping target
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.demo_catalog (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug            text NOT NULL UNIQUE,
  title           text NOT NULL,
  category        text NOT NULL,
  summary         text NOT NULL,
  duration_sec    integer NOT NULL,
  accent          text NOT NULL,
  is_published    boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT demo_catalog_slug_len CHECK (char_length(slug) BETWEEN 3 AND 80),
  CONSTRAINT demo_catalog_duration_pos CHECK (duration_sec BETWEEN 5 AND 180)
);

CREATE INDEX IF NOT EXISTS demo_catalog_published_idx
  ON public.demo_catalog (is_published, category, title);

-- -----------------------------------------------------------------------------
-- scrape_telemetry — server-side counter for catalog scraping tests (no PII)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.scrape_telemetry (
  id            bigserial PRIMARY KEY,
  route         text NOT NULL,
  client_kind   text NOT NULL,
  item_count    integer NOT NULL DEFAULT 0,
  request_id    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT scrape_telemetry_route_len CHECK (char_length(route) BETWEEN 1 AND 120),
  CONSTRAINT scrape_telemetry_kind_len CHECK (char_length(client_kind) BETWEEN 1 AND 40)
);

CREATE INDEX IF NOT EXISTS scrape_telemetry_created_idx
  ON public.scrape_telemetry (created_at DESC);

-- -----------------------------------------------------------------------------
-- updated_at helper
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_set_updated_at ON public.profiles;
CREATE TRIGGER profiles_set_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

DROP TRIGGER IF EXISTS products_set_updated_at ON public.products;
CREATE TRIGGER products_set_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

DROP TRIGGER IF EXISTS video_jobs_set_updated_at ON public.video_jobs;
CREATE TRIGGER video_jobs_set_updated_at
  BEFORE UPDATE ON public.video_jobs
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

DROP TRIGGER IF EXISTS credit_accounts_set_updated_at ON public.credit_accounts;
CREATE TRIGGER credit_accounts_set_updated_at
  BEFORE UPDATE ON public.credit_accounts
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

-- -----------------------------------------------------------------------------
-- Append-only ledger: reject UPDATE/DELETE for every caller
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reject_credit_ledger_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'credit_ledger is append-only; insert a compensating entry instead'
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

DROP TRIGGER IF EXISTS credit_ledger_no_update ON public.credit_ledger;
CREATE TRIGGER credit_ledger_no_update
  BEFORE UPDATE ON public.credit_ledger
  FOR EACH ROW EXECUTE PROCEDURE public.reject_credit_ledger_mutation();

DROP TRIGGER IF EXISTS credit_ledger_no_delete ON public.credit_ledger;
CREATE TRIGGER credit_ledger_no_delete
  BEFORE DELETE ON public.credit_ledger
  FOR EACH ROW EXECUTE PROCEDURE public.reject_credit_ledger_mutation();

-- -----------------------------------------------------------------------------
-- Role is not user-editable. JWT role service_role and DB superusers may change it.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_profile_role()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  jwt_role text;
BEGIN
  jwt_role := coalesce(auth.jwt() ->> 'role', '');

  IF NEW.role IS DISTINCT FROM OLD.role THEN
    IF jwt_role = 'service_role' OR current_user IN ('postgres', 'supabase_admin', 'supabase_auth_admin') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'profiles.role is not user-editable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Email is identity-bound; clients cannot rewrite it through the profile row.
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    IF jwt_role = 'service_role' OR current_user IN ('postgres', 'supabase_admin', 'supabase_auth_admin') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'profiles.email is not user-editable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_protect_role ON public.profiles;
CREATE TRIGGER profiles_protect_role
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE PROCEDURE public.protect_profile_role();

-- -----------------------------------------------------------------------------
-- New auth user -> profile + zeroed credit account.
-- Role is taken from app_metadata only (user_metadata is client-writable).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  meta_role text;
  resolved_role public.app_role;
  resolved_name text;
BEGIN
  meta_role := lower(coalesce(NEW.raw_app_meta_data ->> 'role', 'user'));
  IF meta_role = 'admin' THEN
    resolved_role := 'admin';
  ELSE
    resolved_role := 'user';
  END IF;

  resolved_name := nullif(trim(coalesce(NEW.raw_user_meta_data ->> 'display_name', '')), '');
  IF resolved_name IS NULL THEN
    resolved_name := split_part(NEW.email, '@', 1);
  END IF;

  INSERT INTO public.profiles (id, email, display_name, role)
  VALUES (NEW.id, NEW.email, left(resolved_name, 80), resolved_role)
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        display_name = EXCLUDED.display_name;

  INSERT INTO public.credit_accounts (user_id, available_balance, reserved_balance)
  VALUES (NEW.id, 0, 0)
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE PROCEDURE public.handle_new_user();

-- -----------------------------------------------------------------------------
-- Internal: lock account, write ledger row, return snapshot
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._lock_credit_account(p_user_id uuid)
RETURNS public.credit_accounts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  acct public.credit_accounts;
BEGIN
  SELECT * INTO acct
  FROM public.credit_accounts
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'credit_account_missing'
      USING ERRCODE = 'no_data_found';
  END IF;

  RETURN acct;
END;
$$;

-- -----------------------------------------------------------------------------
-- grant_credits — admin/service funding. Not callable by end users.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.grant_credits(
  p_user_id uuid,
  p_amount integer,
  p_reason text,
  p_request_id text DEFAULT NULL
)
RETURNS public.credit_accounts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  acct public.credit_accounts;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'grant_amount_must_be_positive'
      USING ERRCODE = 'check_violation';
  END IF;

  acct := public._lock_credit_account(p_user_id);

  UPDATE public.credit_accounts
  SET available_balance = available_balance + p_amount
  WHERE user_id = p_user_id
  RETURNING * INTO acct;

  INSERT INTO public.credit_ledger (
    user_id, job_id, entry_type, delta, balance_after, reserved_after, reason, request_id
  ) VALUES (
    p_user_id, NULL, 'grant', p_amount, acct.available_balance, acct.reserved_balance,
    left(coalesce(p_reason, 'grant'), 240), p_request_id
  );

  RETURN acct;
END;
$$;

-- -----------------------------------------------------------------------------
-- create_job_and_reserve_credits
-- Duplicate (user_id, idempotency_key) returns the existing job and does not
-- reserve credits again. New key: lock account, verify balance, insert job,
-- insert reserve ledger row, move available -> reserved.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_job_and_reserve_credits(
  p_user_id uuid,
  p_idempotency_key text,
  p_product_id uuid,
  p_ad_brief text,
  p_cost integer DEFAULT 10,
  p_request_id text DEFAULT NULL,
  p_max_attempts integer DEFAULT 3
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  acct public.credit_accounts;
  existing public.video_jobs;
  created public.video_jobs;
  product_owner uuid;
BEGIN
  IF p_idempotency_key IS NULL OR char_length(p_idempotency_key) < 8 THEN
    RAISE EXCEPTION 'invalid_idempotency_key'
      USING ERRCODE = 'check_violation';
  END IF;
  IF p_cost IS NULL OR p_cost <= 0 THEN
    RAISE EXCEPTION 'invalid_generation_cost'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Serialize all credit movement for this user, including idempotent replays.
  acct := public._lock_credit_account(p_user_id);

  SELECT * INTO existing
  FROM public.video_jobs
  WHERE user_id = p_user_id
    AND idempotency_key = p_idempotency_key;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'job_id', existing.id,
      'status', existing.status,
      'reserved_credits', existing.reserved_credits,
      'already_existed', true,
      'available_balance', acct.available_balance,
      'reserved_balance', acct.reserved_balance
    );
  END IF;

  IF p_product_id IS NOT NULL THEN
    SELECT user_id INTO product_owner FROM public.products WHERE id = p_product_id;
    IF product_owner IS NULL THEN
      RAISE EXCEPTION 'product_not_found'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF product_owner <> p_user_id THEN
      RAISE EXCEPTION 'product_not_owned'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  IF acct.available_balance < p_cost THEN
    RAISE EXCEPTION 'insufficient_credits'
      USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO public.video_jobs (
    user_id, product_id, idempotency_key, status, reserved_credits,
    max_attempts, request_id, ad_brief
  ) VALUES (
    p_user_id, p_product_id, p_idempotency_key, 'queued', p_cost,
    coalesce(p_max_attempts, 3), p_request_id, p_ad_brief
  )
  RETURNING * INTO created;

  UPDATE public.credit_accounts
  SET available_balance = available_balance - p_cost,
      reserved_balance = reserved_balance + p_cost
  WHERE user_id = p_user_id
  RETURNING * INTO acct;

  INSERT INTO public.credit_ledger (
    user_id, job_id, entry_type, delta, balance_after, reserved_after, reason, request_id
  ) VALUES (
    p_user_id, created.id, 'reserve', -p_cost, acct.available_balance, acct.reserved_balance,
    'reserve credits for video generation', p_request_id
  );

  RETURN jsonb_build_object(
    'job_id', created.id,
    'status', created.status,
    'reserved_credits', created.reserved_credits,
    'already_existed', false,
    'available_balance', acct.available_balance,
    'reserved_balance', acct.reserved_balance
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- mark_job_processing — guarded against duplicate BullMQ delivery
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mark_job_processing(p_job_id uuid)
RETURNS public.video_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  job public.video_jobs;
BEGIN
  SELECT * INTO job FROM public.video_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'job_not_found' USING ERRCODE = 'no_data_found';
  END IF;

  -- Duplicate delivery: already processing or terminal — return current row.
  IF job.status <> 'queued' THEN
    RETURN job;
  END IF;

  UPDATE public.video_jobs
  SET status = 'processing',
      processing_started_at = now(),
      attempts = attempts + 1
  WHERE id = p_job_id
  RETURNING * INTO job;

  RETURN job;
END;
$$;

CREATE OR REPLACE FUNCTION public.increment_job_attempt(p_job_id uuid)
RETURNS public.video_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  job public.video_jobs;
BEGIN
  SELECT * INTO job FROM public.video_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'job_not_found' USING ERRCODE = 'no_data_found';
  END IF;
  IF job.status <> 'processing' THEN
    RETURN job;
  END IF;

  UPDATE public.video_jobs
  SET attempts = attempts + 1
  WHERE id = p_job_id
  RETURNING * INTO job;

  RETURN job;
END;
$$;

-- -----------------------------------------------------------------------------
-- finalize_job_success — settle reserved credits; no second deduction
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.finalize_job_success(
  p_job_id uuid,
  p_output_object_path text,
  p_output_content_type text DEFAULT 'video/mp4',
  p_request_id text DEFAULT NULL
)
RETURNS public.video_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  job public.video_jobs;
  acct public.credit_accounts;
  existing_finalize uuid;
BEGIN
  SELECT * INTO job FROM public.video_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'job_not_found' USING ERRCODE = 'no_data_found';
  END IF;

  IF job.status = 'completed' THEN
    RETURN job;
  END IF;

  IF job.status NOT IN ('queued', 'processing') THEN
    RAISE EXCEPTION 'job_not_finalizable'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT id INTO existing_finalize
  FROM public.credit_ledger
  WHERE job_id = p_job_id AND entry_type = 'finalize';
  IF FOUND THEN
    UPDATE public.video_jobs
    SET status = 'completed',
        completed_at = coalesce(completed_at, now()),
        output_object_path = coalesce(output_object_path, p_output_object_path),
        output_content_type = coalesce(output_content_type, p_output_content_type)
    WHERE id = p_job_id
    RETURNING * INTO job;
    RETURN job;
  END IF;

  acct := public._lock_credit_account(job.user_id);

  IF acct.reserved_balance < job.reserved_credits THEN
    RAISE EXCEPTION 'reserved_balance_underflow'
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE public.credit_accounts
  SET reserved_balance = reserved_balance - job.reserved_credits
  WHERE user_id = job.user_id
  RETURNING * INTO acct;

  INSERT INTO public.credit_ledger (
    user_id, job_id, entry_type, delta, balance_after, reserved_after, reason, request_id
  ) VALUES (
    job.user_id, job.id, 'finalize', 0, acct.available_balance, acct.reserved_balance,
    'finalize settled generation debit', p_request_id
  );

  UPDATE public.video_jobs
  SET status = 'completed',
      completed_at = now(),
      output_object_path = p_output_object_path,
      output_content_type = p_output_content_type,
      failure_reason = NULL
  WHERE id = p_job_id
  RETURNING * INTO job;

  RETURN job;
END;
$$;

-- -----------------------------------------------------------------------------
-- refund_job_credits — idempotent refund. Unique (job_id, refund) prevents doubles.
-- p_terminal_status: failed | enqueue_failed | abandoned_refunded | refunded
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.refund_job_credits(
  p_job_id uuid,
  p_terminal_status public.job_status,
  p_reason text,
  p_request_id text DEFAULT NULL
)
RETURNS public.video_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  job public.video_jobs;
  acct public.credit_accounts;
  existing_refund uuid;
  existing_finalize uuid;
  sanitized_reason text;
BEGIN
  IF p_terminal_status NOT IN ('failed', 'enqueue_failed', 'abandoned_refunded', 'refunded') THEN
    RAISE EXCEPTION 'invalid_refund_status'
      USING ERRCODE = 'check_violation';
  END IF;

  sanitized_reason := left(coalesce(nullif(trim(p_reason), ''), 'generation failed'), 500);

  SELECT * INTO job FROM public.video_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'job_not_found' USING ERRCODE = 'no_data_found';
  END IF;

  IF job.status = 'completed' THEN
    RAISE EXCEPTION 'completed_job_cannot_be_refunded'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT id INTO existing_finalize
  FROM public.credit_ledger
  WHERE job_id = p_job_id AND entry_type = 'finalize';
  IF FOUND THEN
    RAISE EXCEPTION 'finalized_job_cannot_be_refunded'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Idempotency is the refund ledger row, not the job status.
  -- Friday-incident jobs can already be 'failed' while credits remain reserved.
  SELECT id INTO existing_refund
  FROM public.credit_ledger
  WHERE job_id = p_job_id AND entry_type = 'refund';

  IF existing_refund IS NOT NULL THEN
    IF job.status NOT IN ('failed', 'enqueue_failed', 'abandoned_refunded', 'refunded') THEN
      UPDATE public.video_jobs
      SET status = p_terminal_status,
          failed_at = coalesce(failed_at, now()),
          refunded_at = coalesce(refunded_at, now()),
          failure_reason = coalesce(failure_reason, sanitized_reason)
      WHERE id = p_job_id
      RETURNING * INTO job;
    END IF;
    RETURN job;
  END IF;

  acct := public._lock_credit_account(job.user_id);

  IF acct.reserved_balance >= job.reserved_credits THEN
    UPDATE public.credit_accounts
    SET reserved_balance = reserved_balance - job.reserved_credits,
        available_balance = available_balance + job.reserved_credits
    WHERE user_id = job.user_id
    RETURNING * INTO acct;
  ELSE
    -- Repair path for non-transactional deduction drift: restore spendable
    -- credits without driving reserved_balance negative.
    UPDATE public.credit_accounts
    SET available_balance = available_balance + job.reserved_credits
    WHERE user_id = job.user_id
    RETURNING * INTO acct;
  END IF;

  INSERT INTO public.credit_ledger (
    user_id, job_id, entry_type, delta, balance_after, reserved_after, reason, request_id
  ) VALUES (
    job.user_id, job.id, 'refund', job.reserved_credits,
    acct.available_balance, acct.reserved_balance,
    left('refund: ' || sanitized_reason, 240), p_request_id
  );

  UPDATE public.video_jobs
  SET status = p_terminal_status,
      failed_at = coalesce(failed_at, now()),
      refunded_at = now(),
      failure_reason = sanitized_reason
  WHERE id = p_job_id
  RETURNING * INTO job;

  RETURN job;
END;
$$;

-- -----------------------------------------------------------------------------
-- retry_failed_job — owner retry. Re-reserves credits once; never double-charges
-- an in-flight retry. Only failed / enqueue_failed jobs are eligible.
-- After refund, available_balance holds the returned credits; retry reserves again.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.retry_failed_job(
  p_user_id uuid,
  p_job_id uuid,
  p_request_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  job public.video_jobs;
  acct public.credit_accounts;
  retry_key text;
BEGIN
  SELECT * INTO job FROM public.video_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'job_not_found' USING ERRCODE = 'no_data_found';
  END IF;
  IF job.user_id <> p_user_id THEN
    RAISE EXCEPTION 'job_not_owned' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Idempotent: a retry already queued/processing is returned as-is.
  IF job.status IN ('queued', 'processing') THEN
    acct := public._lock_credit_account(p_user_id);
    RETURN jsonb_build_object(
      'job_id', job.id,
      'status', job.status,
      'reserved_credits', job.reserved_credits,
      'already_existed', true,
      'available_balance', acct.available_balance,
      'reserved_balance', acct.reserved_balance
    );
  END IF;

  IF job.status NOT IN ('failed', 'enqueue_failed') THEN
    RAISE EXCEPTION 'job_not_retryable' USING ERRCODE = 'check_violation';
  END IF;

  acct := public._lock_credit_account(p_user_id);

  IF acct.available_balance < job.reserved_credits THEN
    RAISE EXCEPTION 'insufficient_credits' USING ERRCODE = 'check_violation';
  END IF;

  -- New reservation cycle: unique (job_id, entry_type) would block a second
  -- reserve on the same job_id. Retry therefore creates a successor job that
  -- references the original idempotency key plus a retry suffix stored as a
  -- new idempotency key, preserving the original failed row for audit.
  retry_key := left(job.idempotency_key || ':retry:' || job.id::text, 128);

  RETURN public.create_job_and_reserve_credits(
    p_user_id,
    retry_key,
    job.product_id,
    job.ad_brief,
    job.reserved_credits,
    p_request_id,
    job.max_attempts
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- reconcile_stale_jobs — abandoned queued/processing jobs past TTL
-- Returns the number of jobs refunded. Safe to run repeatedly.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reconcile_stale_jobs(
  p_ttl_minutes integer DEFAULT 10,
  p_request_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  stale record;
  refunded_count integer := 0;
  cutoff timestamptz;
BEGIN
  IF p_ttl_minutes IS NULL OR p_ttl_minutes < 1 THEN
    RAISE EXCEPTION 'invalid_ttl' USING ERRCODE = 'check_violation';
  END IF;

  cutoff := now() - make_interval(mins => p_ttl_minutes);

  FOR stale IN
    SELECT id
    FROM public.video_jobs
    WHERE status IN ('queued', 'processing')
      AND updated_at < cutoff
    ORDER BY updated_at
    FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM public.refund_job_credits(
      stale.id,
      'abandoned_refunded',
      'stale job reconciled after TTL',
      p_request_id
    );
    refunded_count := refunded_count + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'refunded_count', refunded_count,
    'ttl_minutes', p_ttl_minutes,
    'cutoff', cutoff
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- record_audit_event
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_audit_event(
  p_actor_user_id uuid,
  p_action text,
  p_target_type text DEFAULT NULL,
  p_target_id text DEFAULT NULL,
  p_request_id text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor_role public.app_role;
  new_id uuid;
BEGIN
  SELECT role INTO actor_role FROM public.profiles WHERE id = p_actor_user_id;

  INSERT INTO public.audit_logs (
    actor_user_id, actor_role, action, target_type, target_id, request_id, metadata
  ) VALUES (
    p_actor_user_id, actor_role, left(p_action, 80), p_target_type, p_target_id, p_request_id,
    coalesce(p_metadata, '{}'::jsonb)
  )
  RETURNING id INTO new_id;

  RETURN new_id;
END;
$$;

-- -----------------------------------------------------------------------------
-- Fictional demo catalog seed (controlled scraping target)
-- -----------------------------------------------------------------------------
INSERT INTO public.demo_catalog (slug, title, category, summary, duration_sec, accent)
VALUES
  ('harbor-leaf-tea', 'Harbor Leaf Tea Launch', 'beverage', 'Calm 15-second pour shot for a fictional coastal tea brand.', 15, 'teal'),
  ('northline-notebook', 'Northline Notebook', 'stationery', 'Desk-light product spin for a fictional recycled notebook.', 12, 'slate'),
  ('marigold-classroom-kit', 'Marigold Classroom Kit', 'education', 'Warm classroom unboxing for a fictional K-12 supply kit.', 20, 'amber'),
  ('cedar-and-clay-mug', 'Cedar and Clay Mug', 'home', 'Morning-window lifestyle loop for a fictional ceramic mug.', 10, 'stone'),
  ('lumen-lab-goggles', 'Lumen Lab Goggles', 'education', 'Safety-demo clip for fictional student lab goggles.', 18, 'indigo'),
  ('pebble-path-shoes', 'Pebble Path Shoes', 'apparel', 'Playground walk cycle for fictional school shoes.', 16, 'teal'),
  ('atlas-pencil-tin', 'Atlas Pencil Tin', 'stationery', 'Top-down tin open for a fictional geography pencil set.', 11, 'slate'),
  ('riverbend-backpack', 'Riverbend Backpack', 'apparel', 'Hallway-ready pack shot for a fictional student backpack.', 14, 'indigo'),
  ('willow-watercolor-set', 'Willow Watercolor Set', 'art', 'Pigment bloom close-up for a fictional classroom watercolor set.', 13, 'teal'),
  ('oak-and-ink-planner', 'Oak and Ink Planner', 'stationery', 'Page-turn planner story for a fictional academic year.', 17, 'stone'),
  ('brightwell-desk-lamp', 'Brightwell Desk Lamp', 'home', 'Evening study glow for a fictional adjustable desk lamp.', 12, 'amber'),
  ('canvas-kite-festival', 'Canvas Kite Festival', 'education', 'Outdoor field-day bumper for a fictional school arts week.', 19, 'indigo')
ON CONFLICT (slug) DO NOTHING;

-- Function execute privileges are tightened in 002_rls_and_storage.sql.
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC;
REVOKE ALL ON FUNCTION public._lock_credit_account(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.grant_credits(uuid, integer, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_job_and_reserve_credits(uuid, text, uuid, text, integer, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mark_job_processing(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.increment_job_attempt(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.finalize_job_success(uuid, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.refund_job_credits(uuid, public.job_status, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.retry_failed_job(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reconcile_stale_jobs(integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_audit_event(uuid, text, text, text, text, jsonb) FROM PUBLIC;
