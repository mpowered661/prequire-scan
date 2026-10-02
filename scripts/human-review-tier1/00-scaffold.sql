-- Tier 1 SCAFFOLD. This is NOT a migration and is NEVER applied to Supabase.
--
-- Migrations 009/010/011 depend on platform objects that Supabase provides and
-- that they therefore do not create. Stock PostgreSQL has none of them, so they
-- are created here. EVERY LINE BELOW IS AN ASSUMPTION ABOUT SUPABASE, not a
-- verified fact about it. Where the real project differs, the corresponding
-- Tier 1 result is invalidated. The assumptions are:
--
--   A1  three API roles exist: anon, authenticated, service_role
--   A2  service_role holds BYPASSRLS
--   A3  schema `auth` exists with table auth.users(id uuid primary key),
--       because migration 010 has foreign keys to auth.users(id)
--   A4  the three API roles hold USAGE on schema public
--   A5  the three API roles are granted privileges on objects the migration
--       role creates in schema public. THIS ONE MATTERS MOST: the migrations
--       only ever REVOKE table privileges and never GRANT them, so without a
--       standing grant every REVOKE would act on nothing and both the
--       "permitted" and "refused" results would be meaningless.
--
-- A5 is modelled with ALTER DEFAULT PRIVILEGES rather than a post-hoc GRANT so
-- that the tables created by 009/010/011 acquire the grants at creation time,
-- which is the order Supabase produces.

create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema if not exists auth;

-- Minimal stand-in. Only `id` matters: it is the FK target in migration 010.
create table auth.users (
  id    uuid primary key,
  email text
);

grant usage on schema public to anon, authenticated, service_role;
grant usage on schema auth   to anon, authenticated, service_role;

alter default privileges in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public
  grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public
  grant all on sequences to anon, authenticated, service_role;

-- Results recorder. Lives outside schema public so it inherits none of the
-- default privileges above and cannot perturb what is being measured.
create schema tier1;

create table tier1.results (
  seq       serial primary key,
  id        text not null,
  assertion text not null,
  verdict   text not null,
  evidence  text
);

create or replace function tier1.chk(p_id text, p_assertion text, p_ok boolean, p_evidence text)
returns void language plpgsql as $$
begin
  insert into tier1.results(id, assertion, verdict, evidence)
  values (p_id, p_assertion, case when p_ok then 'PASS' else 'FAIL' end, p_evidence);
end $$;

/*
 * Runs one statement as one role and records whether it was refused.
 *
 * p_expect = 'ALLOW'  -> passes only if the statement succeeded
 * p_expect = 'REFUSE' -> passes only if the statement raised
 *
 * The SQLSTATE and the first part of the message are recorded as evidence, so
 * a refusal by privilege (42501) is distinguishable from a refusal by trigger
 * (restrict_violation) or by constraint (23514).
 */
create or replace function tier1.try_as(
  p_id text, p_assertion text, p_role text, p_sql text, p_expect text)
returns void language plpgsql as $$
declare v_err text; v_code text; v_ok boolean;
begin
  begin
    execute format('set local role %I', p_role);
    execute p_sql;
    v_err := null; v_code := null;
  exception when others then
    v_err := sqlerrm; v_code := sqlstate;
  end;
  execute 'set local role none';
  v_ok := case when p_expect = 'ALLOW' then v_err is null else v_err is not null end;
  insert into tier1.results(id, assertion, verdict, evidence)
  values (p_id, p_assertion, case when v_ok then 'PASS' else 'FAIL' end,
          coalesce(v_code || ' ' || replace(left(v_err, 110), E'\n', ' '), 'no error raised'));
end $$;


-- The RPC assertions run AS service_role, so that role needs to reach the
-- recorder and the fixture builders. Granted explicitly rather than by default
-- privileges, so schema tier1 still inherits nothing from schema public.
grant usage on schema tier1 to anon, authenticated, service_role;
grant insert, select on tier1.results to anon, authenticated, service_role;
grant usage, select on sequence tier1.results_seq_seq to anon, authenticated, service_role;

-- Fixtures, kept in one place so each assertion reads cleanly.
create or replace function tier1.decision(
  p_id uuid, p_request text, p_type text, p_ts text default null,
  p_reason text default null, p_revokes uuid default null)
returns jsonb language sql immutable as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'reviewDecisionId', p_id::text,
    'requestId', p_request,
    'decisionType', p_type,
    'reviewerId', '22222222-2222-4222-8222-222222222222',
    'reviewerCapability', 'presentation.approve',
    'opportunityKey', 'tier1-opportunity',
    'evidenceFingerprint', 'tier1-fingerprint',
    'claimHash', 'tier1-claim',
    'reviewPacketHash', repeat('b', 32),
    'reviewContractVersion', 'or-0.1',
    'qualificationVersion', 'oq-0.1.1',
    'hraVersion', 'hra-0.1.2',
    'presentationMode', 'STATEMENT_WITH_DEMONSTRATION',
    'demonstrability', 'DEMONSTRABLE',
    'temporalFrame', 'CURRENT_STATE',
    'reviewedProseHash', repeat('c', 32),
    'decisionTimestamp', coalesce(p_ts, to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
    'structuredRejectionReason', p_reason,
    'revokesReviewDecisionId', p_revokes::text
  ));
$$;

create or replace function tier1.snapshot(
  p_decision_id text default '33333333-3333-4333-8333-333333333333',
  p_snap_id text default null,
  p_packet_hash text default null,
  p_scan text default '11111111-1111-4111-8111-111111111111')
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    -- The RPC pins twelve shared fields plus sourceScanId. reviewDecisionId and
    -- sourceScanId are the two that have no counterpart in the view, so they
    -- are supplied explicitly here.
    'reviewDecisionId', p_decision_id,
    'sourceScanId', p_scan,
    'presentationSnapshotId', coalesce(p_snap_id, repeat('d', 32)),
    'opportunityKey', 'tier1-opportunity',
    'evidenceFingerprint', 'tier1-fingerprint',
    'claimHash', 'tier1-claim',
    'reviewPacketHash', coalesce(p_packet_hash, repeat('b', 32)),
    'canonicalClaim', '{"text":"tier1"}'::jsonb,
    'demonstration', '{"kind":"tier1"}'::jsonb,
    'reviewedProseHash', repeat('c', 32),
    'supportingEvidenceRefsDigest', repeat('e', 32),
    'presentationMode', 'STATEMENT_WITH_DEMONSTRATION',
    'demonstrability', 'DEMONSTRABLE',
    'temporalFrame', 'CURRENT_STATE',
    'observedAt', null,
    'reviewContractVersion', 'or-0.1',
    'qualificationVersion', 'oq-0.1.1',
    'hraVersion', 'hra-0.1.2'
  );
$$;

-- Shorthand for the RPC under test. Deliberately plpgsql, not sql: an sql body
-- is validated at CREATE time, and this scaffold runs BEFORE migration 011
-- creates the function it calls.
create or replace function tier1.rpc(p_decision jsonb, p_snapshot jsonb,
  p_scan uuid default '11111111-1111-4111-8111-111111111111',
  p_hash text default null, p_payload_hash text default null)
returns text language plpgsql as $$
declare v_out text;
begin
  select public.record_presentation_review(
    p_decision, p_snapshot, p_scan,
    coalesce(p_hash, repeat('a', 64)),
    coalesce(p_payload_hash, repeat('f', 64))) ->> 'outcome'
    into v_out;
  return v_out;
end $$;


grant execute on all functions in schema tier1 to anon, authenticated, service_role;

select 'scaffold applied' as status;
