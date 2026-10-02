-- Tier 1 — permitted and refused operations under each role, plus append-only
-- enforcement against the table OWNER.
--
-- The distinction that matters: a refusal with SQLSTATE 42501 is a PRIVILEGE
-- refusal (the REVOKEs), and a refusal with restrict_violation is a TRIGGER
-- refusal (the dependable mechanism, which binds the owner too). Both are
-- recorded so they cannot be confused.

-- ── append-only against the OWNER (the claim the migrations actually make) ──
select tier1.try_as('A1', 'UPDATE on review_decisions is refused even as the table owner (trigger, not privilege)',
  'postgres', $$update public.review_decisions set opportunity_key = 'tampered'$$, 'REFUSE');

select tier1.try_as('A2', 'DELETE on review_decisions is refused even as the table owner',
  'postgres', $$delete from public.review_decisions$$, 'REFUSE');

select tier1.try_as('A3', 'UPDATE on presentation_snapshots is refused even as the table owner',
  'postgres', $$update public.presentation_snapshots set claim_hash = 'tampered'$$, 'REFUSE');

select tier1.try_as('A4', 'DELETE on presentation_snapshots is refused even as the table owner',
  'postgres', $$delete from public.presentation_snapshots$$, 'REFUSE');

select tier1.try_as('A5', 'UPDATE on qualification_inputs is refused even as the table owner',
  'postgres', $$update public.qualification_inputs set input_hash = repeat('0', 64)$$, 'REFUSE');

select tier1.try_as('A6', 'DELETE on qualification_inputs is refused even as the table owner',
  'postgres', $$delete from public.qualification_inputs$$, 'REFUSE');

-- ── service_role: permitted and refused ────────────────────────────────────
select tier1.try_as('S1', 'service_role may SELECT review_decisions',
  'service_role', $$select count(*) from public.review_decisions$$, 'ALLOW');

select tier1.try_as('S2', 'service_role may NOT UPDATE review_decisions',
  'service_role', $$update public.review_decisions set opportunity_key = 'x'$$, 'REFUSE');

select tier1.try_as('S3', 'service_role may NOT DELETE review_decisions',
  'service_role', $$delete from public.review_decisions$$, 'REFUSE');

select tier1.try_as('S4', 'service_role may NOT UPDATE qualification_inputs',
  'service_role', $$update public.qualification_inputs set payload = '{}'::jsonb$$, 'REFUSE');

select tier1.try_as('S5', 'service_role may EXECUTE the recording RPC',
  'service_role',
  $$select public.record_presentation_review('[]'::jsonb, null,
      '11111111-1111-4111-8111-111111111111', repeat('a',64), repeat('f',64))$$, 'ALLOW');

select tier1.try_as('S6', 'service_role may SELECT operator_capabilities (the authority lookup)',
  'service_role', $$select count(*) from public.operator_capabilities$$, 'ALLOW');

-- ── authenticated: the browser-facing role must reach nothing ─────────────
select tier1.try_as('T1', 'authenticated may NOT EXECUTE the recording RPC',
  'authenticated',
  $$select public.record_presentation_review('[]'::jsonb, null,
      '11111111-1111-4111-8111-111111111111', repeat('a',64), repeat('f',64))$$, 'REFUSE');

select tier1.try_as('T2', 'authenticated may NOT INSERT a decision directly',
  'authenticated',
  $$insert into public.review_decisions (review_decision_id, request_id, decision_type,
      reviewer_user_id, reviewer_capability, opportunity_key, evidence_fingerprint, claim_hash,
      review_packet_hash, review_contract_version, qualification_version, hra_version,
      presentation_mode, demonstrability, temporal_frame, reviewed_prose_hash, decision_timestamp,
      canonical_payload_hash, source_scan_id, qualification_input_hash)
    values ('aaaaaaaa-0000-4000-8000-000000000001','forged','REJECT',
      '22222222-2222-4222-8222-222222222222','presentation.approve','k','f','c',
      repeat('b',32),'or-0.1','oq-0.1.1','hra-0.1.2','STATEMENT_WITH_DEMONSTRATION','DEMONSTRABLE',
      'CURRENT_STATE',repeat('c',32),'2026-10-02T12:00:00.000Z',repeat('f',64),
      '11111111-1111-4111-8111-111111111111',repeat('a',64))$$, 'REFUSE');

select tier1.try_as('T3', 'authenticated may NOT INSERT a snapshot directly',
  'authenticated',
  $$insert into public.presentation_snapshots (presentation_snapshot_id, review_decision_id,
      opportunity_key, evidence_fingerprint, claim_hash, review_packet_hash, canonical_claim,
      demonstration, reviewed_prose_hash, supporting_evidence_refs_digest, presentation_mode,
      demonstrability, temporal_frame, review_contract_version, qualification_version,
      hra_version, source_scan_id)
    values (repeat('9',32),'33333333-3333-4333-8333-333333333333','k','f','c',repeat('b',32),
      '{}'::jsonb,'{}'::jsonb,repeat('c',32),repeat('e',32),'STATEMENT_WITH_DEMONSTRATION',
      'DEMONSTRABLE','CURRENT_STATE','or-0.1','oq-0.1.1','hra-0.1.2',
      '11111111-1111-4111-8111-111111111111')$$, 'REFUSE');

-- RLS, not privilege: authenticated retains SELECT from the scaffold grant,
-- but there is no policy for it, so zero rows are visible.
do $$
declare v_n int;
begin
  set local role authenticated;
  select count(*) into v_n from public.review_decisions;
  set local role none;
  perform tier1.chk('T4',
    'authenticated sees ZERO decision rows: RLS is enabled with no policy for it',
    v_n = 0, 'rows_visible=' || v_n::text
      || ' (actual rows=' || (select count(*)::text from public.review_decisions) || ')');
exception when others then
  set local role none;
  perform tier1.chk('T4',
    'authenticated sees ZERO decision rows: RLS is enabled with no policy for it',
    true, 'refused outright: ' || sqlstate);
end $$;

do $$
declare v_n int;
begin
  set local role authenticated;
  select count(*) into v_n from public.operator_capabilities;
  set local role none;
  perform tier1.chk('T5',
    'authenticated sees ZERO capability rows, so a leaked session cannot enumerate operators',
    v_n = 0, 'rows_visible=' || v_n::text
      || ' (actual rows=' || (select count(*)::text from public.operator_capabilities) || ')');
exception when others then
  set local role none;
  perform tier1.chk('T5',
    'authenticated sees ZERO capability rows, so a leaked session cannot enumerate operators',
    true, 'refused outright: ' || sqlstate);
end $$;

-- ── anon: a leaked anon key must reach nothing ────────────────────────────
select tier1.try_as('N1', 'anon may NOT EXECUTE the recording RPC',
  'anon',
  $$select public.record_presentation_review('[]'::jsonb, null,
      '11111111-1111-4111-8111-111111111111', repeat('a',64), repeat('f',64))$$, 'REFUSE');

select tier1.try_as('N2', 'anon may NOT UPDATE qualification_inputs',
  'anon', $$update public.qualification_inputs set payload = '{}'::jsonb$$, 'REFUSE');

do $$
declare v_n int;
begin
  set local role anon;
  select count(*) into v_n from public.qualification_inputs;
  set local role none;
  perform tier1.chk('N3',
    'anon sees ZERO stored observations',
    v_n = 0, 'rows_visible=' || v_n::text
      || ' (actual rows=' || (select count(*)::text from public.qualification_inputs) || ')');
exception when others then
  set local role none;
  perform tier1.chk('N3', 'anon sees ZERO stored observations', true,
    'refused outright: ' || sqlstate);
end $$;

-- ── the data survived every refusal above ─────────────────────────────────
select tier1.chk('Z1', 'after every refused operation the recorded data is intact and unaltered',
  (select count(*) from public.review_decisions) = 3
  and (select count(*) from public.presentation_snapshots) = 1
  and (select count(*) from public.qualification_inputs) = 1
  and not exists (select 1 from public.review_decisions where opportunity_key <> 'tier1-opportunity'),
  'decisions=' || (select count(*)::text from public.review_decisions)
  || ' snapshots=' || (select count(*)::text from public.presentation_snapshots)
  || ' observations=' || (select count(*)::text from public.qualification_inputs));

select 'role assertions recorded' as status;
