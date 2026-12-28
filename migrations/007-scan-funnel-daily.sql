-- Migration 007: per-day scan funnel counters (owner decision A9, Dec 23, 2026). DRAFT: not applied.
-- Applying it to production needs David's explicit yes (#183 A9); Fleet reviews data minimisation,
-- access control, performance, migration and rollback first.
--
-- Additive only: one new table + one function; touches no existing table. Same pattern as 006.
-- Data minimisation: counts per (UTC day, event, reason) only. No URL, email, IP, user agent or scan id.
-- Volume: at most ~4 events x 9 reasons = 36 rows a day; one row-locked upsert per event.

BEGIN;

CREATE TABLE IF NOT EXISTS public.scan_funnel_daily (
  day     date    NOT NULL,
  event   text    NOT NULL CHECK (event IN ('started', 'reused', 'completed', 'failed')),
  reason  text    NOT NULL DEFAULT 'none' CHECK (reason IN (
            'none', 'blocked_target', 'fetch_http', 'fetch_unreachable',
            'budget_cap', 'budget_unavailable', 'parse', 'internal', 'other')),
  n       integer NOT NULL DEFAULT 0 CHECK (n >= 0),
  PRIMARY KEY (day, event, reason)
);

-- Service role only: RLS on with no policies, no client-role privileges.
ALTER TABLE public.scan_funnel_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.scan_funnel_daily FROM PUBLIC, anon, authenticated;

-- Unknown event or reason is coerced to a safe value instead of raising, so a counting
-- bug can never break a scan. SECURITY DEFINER with an empty search_path (as in 006).
CREATE OR REPLACE FUNCTION public.bump_scan_funnel(p_event text, p_reason text DEFAULT 'none')
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_event  text := CASE WHEN p_event IN ('started', 'reused', 'completed', 'failed') THEN p_event ELSE NULL END;
  v_reason text := CASE WHEN p_reason IN ('none', 'blocked_target', 'fetch_http', 'fetch_unreachable',
                     'budget_cap', 'budget_unavailable', 'parse', 'internal', 'other') THEN p_reason ELSE 'other' END;
BEGIN
  IF v_event IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO public.scan_funnel_daily AS f (day, event, reason, n)
  VALUES ((now() AT TIME ZONE 'utc')::date, v_event, v_reason, 1)
  ON CONFLICT (day, event, reason) DO UPDATE SET n = f.n + 1;
END;
$$;

ALTER FUNCTION public.bump_scan_funnel(text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.bump_scan_funnel(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bump_scan_funnel(text, text) TO service_role;

COMMIT;

-- ── Production verification (catalog reads only) ──────────────────────────────────
-- SELECT p.prosecdef, p.proconfig, pg_get_userbyid(p.proowner) FROM pg_proc p
--   JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'bump_scan_funnel';
--   expect: true | {search_path=""} | postgres
-- SELECT r, has_function_privilege(r, 'public.bump_scan_funnel(text,text)', 'EXECUTE')
--   FROM unnest(ARRAY['anon','authenticated','service_role']) r;         -- expect false, false, true
-- SELECT relrowsecurity FROM pg_class WHERE oid = 'public.scan_funnel_daily'::regclass;   -- expect true
-- SELECT r, has_table_privilege(r, 'public.scan_funnel_daily', 'SELECT,INSERT,UPDATE,DELETE')
--   FROM unnest(ARRAY['anon','authenticated']) r;                        -- expect false, false
--
-- ── Behaviour check (rolled back; leaves no rows) ───────────────────────────────────
-- BEGIN;
--   SELECT public.bump_scan_funnel('started');  SELECT public.bump_scan_funnel('started');
--   SELECT public.bump_scan_funnel('failed', 'fetch_http');
--   SELECT public.bump_scan_funnel('failed', 'not-a-reason');   -- stored as reason 'other'
--   SELECT public.bump_scan_funnel('bogus');                     -- ignored
--   SELECT event, reason, n FROM public.scan_funnel_daily WHERE day = (now() AT TIME ZONE 'utc')::date ORDER BY 1, 2;
--   -- expect: failed|fetch_http|1, failed|other|1, started|none|2
-- ROLLBACK;
--
-- ── Order ───────────────────────────────────────────────────────────────────────────
-- Apply BEFORE the scanner deploy that calls it. If the scanner deploys first, every bump fails
-- quietly (no effect on scans) until the migration lands.
--
-- ── Rollback ───────────────────────────────────────────────────────────────────────
-- Deploy the scanner without the bump calls first (or leave them: they fail quietly), then:
-- DROP FUNCTION public.bump_scan_funnel(text, text); DROP TABLE public.scan_funnel_daily;
