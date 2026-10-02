-- Tier 1 seed. Minimal, synthetic, and deliberately NOT a real observation.
--
-- The payload is the smallest shape migration 009's CHECK constraints accept.
-- It is NOT a QualificationInput that the bridge would reconstruct, and the
-- input_hash below is NOT a real qualificationInputHash of anything. That is
-- fine and intentional: Tier 1 measures what the DATABASE enforces. Whether a
-- payload re-derives to the frozen /about/ packet hash is a different claim,
-- it needs the real TypeScript bridge, and it belongs to Tier 2.
--
-- Fixed ids so every assertion below can reference them.
--   scan        11111111-1111-4111-8111-111111111111
--   reviewer    22222222-2222-4222-8222-222222222222
--   approval    33333333-3333-4333-8333-333333333333

insert into auth.users (id, email)
values ('22222222-2222-4222-8222-222222222222', 'tier1-reviewer@example.invalid');

-- A capability row, written the way the application writes one.
insert into public.operator_capabilities (user_id, capability, granted_by)
values ('22222222-2222-4222-8222-222222222222', 'presentation.approve',
        '22222222-2222-4222-8222-222222222222');

-- The immutable observation, inserted AS service_role so the grant and the
-- insert policy are both exercised rather than assumed.
set local role service_role;
insert into public.qualification_inputs
  (scan_id, input_schema_version, qualification_version, input_hash, payload)
values (
  '11111111-1111-4111-8111-111111111111',
  'qi-0.1',
  'oq-0.1.1',
  repeat('a', 64),
  jsonb_build_object(
    'scanId', '11111111-1111-4111-8111-111111111111',
    'scanUrls', '[]'::jsonb,
    'pageObservations', '[]'::jsonb,
    'linkTargets', '[]'::jsonb,
    'linkRelationships', '[]'::jsonb,
    'coverage', '{}'::jsonb
  )
);
set local role none;

select 'seeded' as status,
       (select count(*) from auth.users) as auth_users,
       (select count(*) from public.operator_capabilities) as capabilities,
       (select count(*) from public.qualification_inputs) as observations;
