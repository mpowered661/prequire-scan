-- Migration 003: aeo_readiness_checks table
-- Run in Supabase SQL Editor (project: emqpoxnjfqxopxwjkweh)
-- Stores AEO crawler accessibility diagnostic results.
-- Supports both anonymous (user_id NULL) and authenticated scans.

-- ── EXTENSIONS ───────────────────────────────────────────────────────────────
-- Defensive: Supabase enables pgcrypto by default but ensure it's present.
-- Required for gen_random_uuid() and SHA-256 IP hashing.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ── UP ────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.aeo_readiness_checks (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  check_id      uuid        NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  user_id       uuid        NULL,
  url           text        NOT NULL CHECK (char_length(url) <= 2048),
  depth         text        NOT NULL DEFAULT 'homepage'
                            CHECK (depth IN ('homepage', 'deep')),
  tested_at     timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  score         integer     NOT NULL CHECK (score >= 0 AND score <= 100),
  report        jsonb       NOT NULL,
  ip_hash       text        NULL,
  source        text        NOT NULL DEFAULT 'public'
                            CHECK (source IN ('public', 'dashboard'))
);

-- ── INDEXES ───────────────────────────────────────────────────────────────────

-- Shareable report URL lookup
CREATE INDEX IF NOT EXISTS aeo_readiness_checks_check_id_idx
  ON public.aeo_readiness_checks (check_id);

-- Anonymous rate-limit window queries
CREATE INDEX IF NOT EXISTS aeo_readiness_checks_ip_hash_tested_at_idx
  ON public.aeo_readiness_checks (ip_hash, tested_at DESC)
  WHERE ip_hash IS NOT NULL;

-- Authenticated rate-limit window queries
CREATE INDEX IF NOT EXISTS aeo_readiness_checks_user_id_tested_at_idx
  ON public.aeo_readiness_checks (user_id, tested_at DESC)
  WHERE user_id IS NOT NULL;

-- Historical comparison: user's checks for a given URL
CREATE INDEX IF NOT EXISTS aeo_readiness_checks_user_url_idx
  ON public.aeo_readiness_checks (user_id, url, tested_at DESC)
  WHERE user_id IS NOT NULL;

-- TODO (future dashboard): composite index for latest-score-per-URL
-- per-user queries may be needed.

-- ── ROW LEVEL SECURITY ────────────────────────────────────────────────────────
-- All reads and writes go through Next.js server routes using the service key.
-- Service role bypasses RLS entirely (Supabase default) — no explicit grant needed.
-- No anon SELECT policy: RLS cannot enforce "must filter by check_id", so an anon
-- SELECT policy still allows full table enumeration via the anon key. Defense-in-depth
-- means denying at the DB layer and enforcing check_id filtering at the API layer.
-- No authenticated SELECT policy for the same reason: dashboard reads are server-side.
-- Append-only by design: no UPDATE or DELETE policies.

ALTER TABLE public.aeo_readiness_checks ENABLE ROW LEVEL SECURITY;

-- ── NO ALTER STATEMENTS — net-new table, no existing tables modified ──────────

-- ── DOWN (manual rollback only — do not run in production without review) ─────
-- DROP TABLE IF EXISTS public.aeo_readiness_checks;
