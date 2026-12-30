-- =============================================================================
-- reconcile_credits.sql
-- Task 5 operational SQL: identify and safely refund the Friday incident jobs.
--
-- Incident facts (fictional, assignment timeline):
--   10:20 IST  Generate Video clicks fail; credits still deducted
--   14:10 IST  Old version restored
--   Impact     312 generations failed; credits not yet refunded
--
-- HOW TO RUN
--   1. Execute SECTION A (read-only) and save the output as evidence.
--   2. Execute SECTION B (dry-run function) and confirm the candidate count.
--      Expected assignment count is 312 only if those rows were loaded.
--      Live counts are [MEASURED_AT_RUNTIME] — do not invent them.
--   3. Execute SECTION C only after a named operator records approval.
--   4. Re-run SECTION A. Open reserved balances for the incident window
--      should be zero, and each refunded job should have exactly one
--      credit_ledger row with entry_type = 'refund'.
--
-- Safety properties
--   - Identification queries are read-only.
--   - Refunds call public.refund_job_credits(), which is idempotent.
--   - Unique (job_id, entry_type) prevents a second refund ledger row.
--   - Completed / already-finalized jobs are skipped.
--   - The apply function writes one audit_logs row per run.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- SECTION A — read-only identification (safe to run anytime)
-- -----------------------------------------------------------------------------

-- A1. Incident window in UTC. 10:20–14:10 IST = 04:50–08:40 UTC.
-- Adjust the bounds if the restored-service timestamp is revised.
WITH incident AS (
  SELECT
    timestamptz '2026-01-09 04:50:00+00' AS started_at,  -- Friday 10:20 IST
    timestamptz '2026-01-09 08:40:00+00' AS restored_at  -- Friday 14:10 IST
)
SELECT
  j.id AS job_id,
  j.user_id,
  p.email,
  j.status,
  j.reserved_credits,
  j.created_at,
  j.failed_at,
  EXISTS (
    SELECT 1 FROM public.credit_ledger l
    WHERE l.job_id = j.id AND l.entry_type = 'reserve'
  ) AS has_reserve,
  EXISTS (
    SELECT 1 FROM public.credit_ledger l
    WHERE l.job_id = j.id AND l.entry_type = 'finalize'
  ) AS has_finalize,
  EXISTS (
    SELECT 1 FROM public.credit_ledger l
    WHERE l.job_id = j.id AND l.entry_type = 'refund'
  ) AS has_refund
FROM public.video_jobs j
JOIN public.profiles p ON p.id = j.user_id
CROSS JOIN incident i
WHERE j.created_at >= i.started_at
  AND j.created_at < i.restored_at
ORDER BY j.created_at, j.id;

-- A2. Jobs that still hold reserved credits (reserve without finalize/refund).
-- This is the refund candidate set, independent of the 312 narrative count.
SELECT
  j.id AS job_id,
  j.user_id,
  p.email,
  j.status,
  j.reserved_credits,
  j.created_at,
  ca.available_balance,
  ca.reserved_balance
FROM public.video_jobs j
JOIN public.profiles p ON p.id = j.user_id
JOIN public.credit_accounts ca ON ca.user_id = j.user_id
WHERE EXISTS (
    SELECT 1 FROM public.credit_ledger l
    WHERE l.job_id = j.id AND l.entry_type = 'reserve'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.credit_ledger l
    WHERE l.job_id = j.id AND l.entry_type IN ('finalize', 'refund')
  )
ORDER BY j.created_at, j.id;

-- A3. Per-user impact rollup for customer communication and refund totals.
SELECT
  j.user_id,
  p.email,
  count(*) AS open_reserved_jobs,
  sum(j.reserved_credits) AS credits_to_refund,
  min(j.created_at) AS first_failed_at,
  max(j.created_at) AS last_failed_at
FROM public.video_jobs j
JOIN public.profiles p ON p.id = j.user_id
WHERE EXISTS (
    SELECT 1 FROM public.credit_ledger l
    WHERE l.job_id = j.id AND l.entry_type = 'reserve'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.credit_ledger l
    WHERE l.job_id = j.id AND l.entry_type IN ('finalize', 'refund')
  )
GROUP BY j.user_id, p.email
ORDER BY credits_to_refund DESC, p.email;

-- A4. Ledger integrity: reserved_balance must equal open reserved job credits.
SELECT
  ca.user_id,
  p.email,
  ca.available_balance,
  ca.reserved_balance,
  coalesce(open_jobs.open_reserved_credits, 0) AS open_reserved_credits,
  ca.reserved_balance - coalesce(open_jobs.open_reserved_credits, 0) AS reserved_drift
FROM public.credit_accounts ca
JOIN public.profiles p ON p.id = ca.user_id
LEFT JOIN (
  SELECT j.user_id, sum(j.reserved_credits) AS open_reserved_credits
  FROM public.video_jobs j
  WHERE EXISTS (
      SELECT 1 FROM public.credit_ledger l
      WHERE l.job_id = j.id AND l.entry_type = 'reserve'
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.credit_ledger l
      WHERE l.job_id = j.id AND l.entry_type IN ('finalize', 'refund')
    )
  GROUP BY j.user_id
) open_jobs ON open_jobs.user_id = ca.user_id
WHERE ca.reserved_balance <> coalesce(open_jobs.open_reserved_credits, 0)
ORDER BY abs(ca.reserved_balance - coalesce(open_jobs.open_reserved_credits, 0)) DESC;

-- A5. Double-refund / double-reserve detector (should return zero rows).
SELECT job_id, entry_type, count(*) AS entry_count
FROM public.credit_ledger
WHERE job_id IS NOT NULL
GROUP BY job_id, entry_type
HAVING count(*) > 1;

-- -----------------------------------------------------------------------------
-- SECTION B — dry-run reporter (no writes)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.preview_incident_credit_reconciliation(
  p_started_at timestamptz DEFAULT timestamptz '2026-01-09 04:50:00+00',
  p_restored_at timestamptz DEFAULT timestamptz '2026-01-09 08:40:00+00'
)
RETURNS TABLE (
  candidate_jobs integer,
  affected_users integer,
  credits_to_refund integer,
  already_refunded_jobs integer,
  completed_jobs_in_window integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH window_jobs AS (
    SELECT j.*
    FROM public.video_jobs j
    WHERE j.created_at >= p_started_at
      AND j.created_at < p_restored_at
  ),
  candidates AS (
    SELECT j.*
    FROM window_jobs j
    WHERE EXISTS (
        SELECT 1 FROM public.credit_ledger l
        WHERE l.job_id = j.id AND l.entry_type = 'reserve'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.credit_ledger l
        WHERE l.job_id = j.id AND l.entry_type IN ('finalize', 'refund')
      )
      AND j.status <> 'completed'
  )
  SELECT
    (SELECT count(*)::integer FROM candidates),
    (SELECT count(DISTINCT user_id)::integer FROM candidates),
    (SELECT coalesce(sum(reserved_credits), 0)::integer FROM candidates),
    (SELECT count(*)::integer FROM window_jobs j
      WHERE EXISTS (
        SELECT 1 FROM public.credit_ledger l
        WHERE l.job_id = j.id AND l.entry_type = 'refund'
      )),
    (SELECT count(*)::integer FROM window_jobs WHERE status = 'completed');
$$;

REVOKE ALL ON FUNCTION public.preview_incident_credit_reconciliation(timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.preview_incident_credit_reconciliation(timestamptz, timestamptz) TO service_role;

-- Dry-run. Record the output; do not paste invented numbers into the report.
SELECT * FROM public.preview_incident_credit_reconciliation();

-- -----------------------------------------------------------------------------
-- SECTION C — apply refunds (mutating). Run only after operator approval.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_incident_credit_reconciliation(
  p_actor_user_id uuid,
  p_started_at timestamptz DEFAULT timestamptz '2026-01-09 04:50:00+00',
  p_restored_at timestamptz DEFAULT timestamptz '2026-01-09 08:40:00+00',
  p_request_id text DEFAULT 'incident-friday-credit-reconcile'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  candidate record;
  refunded_count integer := 0;
  skipped_count integer := 0;
  credits_refunded integer := 0;
  actor_role public.app_role;
BEGIN
  SELECT role INTO actor_role FROM public.profiles WHERE id = p_actor_user_id;
  IF actor_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'reconciliation_requires_admin_actor'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  FOR candidate IN
    SELECT j.id, j.reserved_credits, j.status
    FROM public.video_jobs j
    WHERE j.created_at >= p_started_at
      AND j.created_at < p_restored_at
      AND j.status <> 'completed'
      AND EXISTS (
        SELECT 1 FROM public.credit_ledger l
        WHERE l.job_id = j.id AND l.entry_type = 'reserve'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.credit_ledger l
        WHERE l.job_id = j.id AND l.entry_type IN ('finalize', 'refund')
      )
    ORDER BY j.created_at, j.id
    FOR UPDATE OF j SKIP LOCKED
  LOOP
    BEGIN
      PERFORM public.refund_job_credits(
        candidate.id,
        CASE
          WHEN candidate.status IN ('failed', 'enqueue_failed', 'abandoned_refunded', 'refunded')
            THEN candidate.status
          ELSE 'refunded'::public.job_status
        END,
        'Friday incident credit reconciliation',
        p_request_id
      );
      refunded_count := refunded_count + 1;
      credits_refunded := credits_refunded + candidate.reserved_credits;
    EXCEPTION
      WHEN OTHERS THEN
        skipped_count := skipped_count + 1;
    END;
  END LOOP;

  PERFORM public.record_audit_event(
    p_actor_user_id,
    'incident_credit_reconciliation',
    'credit_ledger',
    p_request_id,
    p_request_id,
    jsonb_build_object(
      'started_at', p_started_at,
      'restored_at', p_restored_at,
      'refunded_count', refunded_count,
      'skipped_count', skipped_count,
      'credits_refunded', credits_refunded
    )
  );

  RETURN jsonb_build_object(
    'refunded_count', refunded_count,
    'skipped_count', skipped_count,
    'credits_refunded', credits_refunded,
    'request_id', p_request_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.apply_incident_credit_reconciliation(uuid, timestamptz, timestamptz, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_incident_credit_reconciliation(uuid, timestamptz, timestamptz, text) TO service_role;

-- APPLY STEP (commented on purpose).
-- Replace the UUID with the seeded admin profile id after Phase 1 seed, then
-- run this single statement in the SQL editor. Re-running is safe.
--
-- SELECT public.apply_incident_credit_reconciliation(
--   'REPLACE_WITH_ADMIN_PROFILE_UUID'::uuid
-- );
--
-- After apply, re-run SECTION A queries A2–A5 and the dry-run in SECTION B.
-- candidate_jobs and credits_to_refund should be 0 if every candidate refunded.
