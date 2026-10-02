-- Tier 1 — catalog, permission and RLS assertions.
--
-- Each assertion is recorded as a PASS/FAIL row with its own evidence, so a
-- partial result cannot be read as a clean run.

-- C1 tables exist -----------------------------------------------------------
select tier1.chk('C1', 'all four tables exist in public',
  (select count(*) from information_schema.tables
    where table_schema = 'public'
      and table_name in ('qualification_inputs','operator_capabilities',
                         'review_decisions','presentation_snapshots')) = 4,
  (select string_agg(table_name, ',' order by table_name)
     from information_schema.tables
    where table_schema = 'public'
      and table_name in ('qualification_inputs','operator_capabilities',
                         'review_decisions','presentation_snapshots')));

-- C2 RLS enabled on all four ------------------------------------------------
select tier1.chk('C2', 'RLS enabled on all four tables',
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in ('qualification_inputs','operator_capabilities',
                        'review_decisions','presentation_snapshots')
      and c.relrowsecurity) = 4,
  (select string_agg(c.relname || '=' || c.relrowsecurity::text, ',' order by c.relname)
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in ('qualification_inputs','operator_capabilities',
                        'review_decisions','presentation_snapshots')));

-- C3 operator_capabilities has ZERO policies (deny-all by construction) -----
select tier1.chk('C3', 'operator_capabilities has zero RLS policies',
  (select count(*) from pg_policies
    where schemaname='public' and tablename='operator_capabilities') = 0,
  'policy_count=' || (select count(*)::text from pg_policies
    where schemaname='public' and tablename='operator_capabilities'));

-- C4 policies are service_role only, never anon/authenticated --------------
select tier1.chk('C4', 'every policy on the review tables targets service_role only',
  not exists (
    select 1 from pg_policies
     where schemaname='public'
       and tablename in ('qualification_inputs','review_decisions','presentation_snapshots')
       and not (roles = '{service_role}')),
  (select string_agg(tablename || '/' || policyname || '/' || cmd || '/' || roles::text, '; '
                     order by tablename, policyname)
     from pg_policies
    where schemaname='public'
      and tablename in ('qualification_inputs','review_decisions','presentation_snapshots')));

-- C5 no UPDATE/DELETE privilege for any API role on the immutable tables ----
select tier1.chk('C5', 'UPDATE/DELETE revoked from anon, authenticated AND service_role',
  (select count(*) from information_schema.role_table_grants
    where table_schema='public'
      and table_name in ('qualification_inputs','review_decisions','presentation_snapshots')
      and privilege_type in ('UPDATE','DELETE')
      and grantee in ('service_role','authenticated','anon')) = 0,
  'offending_grants=' || (select count(*)::text from information_schema.role_table_grants
    where table_schema='public'
      and table_name in ('qualification_inputs','review_decisions','presentation_snapshots')
      and privilege_type in ('UPDATE','DELETE')
      and grantee in ('service_role','authenticated','anon')));

-- C6 INSERT revoked from anon/authenticated on the decision tables ----------
select tier1.chk('C6', 'INSERT revoked from anon and authenticated on decisions and snapshots',
  (select count(*) from information_schema.role_table_grants
    where table_schema='public'
      and table_name in ('review_decisions','presentation_snapshots')
      and privilege_type = 'INSERT'
      and grantee in ('authenticated','anon')) = 0,
  'offending_grants=' || (select count(*)::text from information_schema.role_table_grants
    where table_schema='public'
      and table_name in ('review_decisions','presentation_snapshots')
      and privilege_type = 'INSERT' and grantee in ('authenticated','anon')));

-- C7 service_role RETAINS insert/select (otherwise C5/C6 prove nothing) -----
select tier1.chk('C7', 'service_role still holds INSERT and SELECT (so the revokes above are meaningful)',
  (select count(*) from information_schema.role_table_grants
    where table_schema='public'
      and table_name in ('review_decisions','presentation_snapshots')
      and privilege_type in ('INSERT','SELECT')
      and grantee = 'service_role') = 4,
  (select string_agg(table_name || ':' || privilege_type, ',' order by table_name, privilege_type)
     from information_schema.role_table_grants
    where table_schema='public'
      and table_name in ('review_decisions','presentation_snapshots')
      and privilege_type in ('INSERT','SELECT') and grantee='service_role'));

-- C8 append-only triggers present and enabled -------------------------------
select tier1.chk('C8', 'three append-only triggers present and enabled (tgenabled=O)',
  (select count(*) from pg_trigger
    where not tgisinternal
      and tgname in ('qualification_inputs_immutable','review_decisions_immutable',
                     'presentation_snapshots_immutable')
      and tgenabled = 'O') = 3,
  (select string_agg(tgname || '=' || tgenabled::text, ',' order by tgname)
     from pg_trigger where not tgisinternal
      and tgname in ('qualification_inputs_immutable','review_decisions_immutable',
                     'presentation_snapshots_immutable')));

-- C9 the RPC exists, is SECURITY INVOKER, and pins search_path -------------
select tier1.chk('C9', 'record_presentation_review exists, SECURITY INVOKER, search_path pinned',
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname='public' and p.proname='record_presentation_review'
      and p.prosecdef = false
      and p.proconfig::text like '%search_path%') = 1,
  (select 'secdef=' || p.prosecdef::text || ' config=' || coalesce(p.proconfig::text,'none')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname='public' and p.proname='record_presentation_review'));

-- C10 EXECUTE on the RPC: service_role yes, PUBLIC/anon/authenticated no ----
select tier1.chk('C10', 'RPC EXECUTE granted to service_role only',
  has_function_privilege('service_role',
    'public.record_presentation_review(jsonb,jsonb,uuid,text,text)', 'EXECUTE')
  and not has_function_privilege('anon',
    'public.record_presentation_review(jsonb,jsonb,uuid,text,text)', 'EXECUTE')
  and not has_function_privilege('authenticated',
    'public.record_presentation_review(jsonb,jsonb,uuid,text,text)', 'EXECUTE'),
  'service_role=' || has_function_privilege('service_role',
      'public.record_presentation_review(jsonb,jsonb,uuid,text,text)','EXECUTE')::text
  || ' anon=' || has_function_privilege('anon',
      'public.record_presentation_review(jsonb,jsonb,uuid,text,text)','EXECUTE')::text
  || ' authenticated=' || has_function_privilege('authenticated',
      'public.record_presentation_review(jsonb,jsonb,uuid,text,text)','EXECUTE')::text);

-- C11 the four declared indexes from 011 exist ------------------------------
select tier1.chk('C11', 'all four review indexes from migration 011 exist',
  (select count(*) from pg_indexes
    where schemaname='public'
      and indexname in ('review_decisions_opportunity_history_idx',
                        'review_decisions_revokes_target_idx',
                        'review_decisions_source_scan_idx',
                        'presentation_snapshots_opportunity_idx')) = 4,
  (select string_agg(indexname, ',' order by indexname) from pg_indexes
    where schemaname='public'
      and (indexname like 'review_decisions%idx' or indexname like 'presentation_snapshots%idx')));

-- C12 reviewer_user_id has NO foreign key (RULING 2) -----------------------
select tier1.chk('C12', 'review_decisions.reviewer_user_id has no foreign key, so attribution survives user deletion',
  not exists (
    select 1
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
     where c.conrelid = 'public.review_decisions'::regclass
       and c.contype = 'f' and a.attname = 'reviewer_user_id'),
  (select coalesce(string_agg(c.conname, ','), 'none')
     from pg_constraint c
     join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
    where c.conrelid = 'public.review_decisions'::regclass
      and c.contype='f' and a.attname='reviewer_user_id'));

-- C13 operator_capabilities.user_id DOES cascade from auth.users ----------
select tier1.chk('C13', 'operator_capabilities.user_id cascades from auth.users (live authorization is removable)',
  exists (
    select 1 from pg_constraint c
     where c.conrelid = 'public.operator_capabilities'::regclass
       and c.contype='f' and c.confdeltype = 'c'),
  (select coalesce(string_agg(conname || ':' || confdeltype::text, ','), 'none')
     from pg_constraint
    where conrelid='public.operator_capabilities'::regclass and contype='f'));

select 'catalog assertions recorded' as status;
