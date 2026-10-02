-- Tier 1 — RPC behaviour, idempotency, evidence identity, atomicity.
--
-- Every call below runs AS service_role, which is the only role granted
-- EXECUTE. The RPC returns an outcome string rather than raising for the
-- refusals it owns, so each assertion compares that string.

set role service_role;

-- Fixtures live in 00-scaffold.sql so they are owned by postgres and merely
-- EXECUTEd here as service_role.

-- R1 shape guard ------------------------------------------------------------
select tier1.chk('R1', 'a non-object p_decision is MALFORMED_INPUT',
  tier1.rpc('[]'::jsonb, null) = 'MALFORMED_INPUT',
  'outcome=' || tier1.rpc('[]'::jsonb, null));

-- R2 canonical payload hash shape ------------------------------------------
select tier1.chk('R2', 'a non-64-hex canonical payload hash is MALFORMED_INPUT',
  tier1.rpc(tier1.decision('33333333-3333-4333-8333-333333333333','r-shape','REJECT',null,'other_bounded'),
            null, '11111111-1111-4111-8111-111111111111', null, 'not-a-hash') = 'MALFORMED_INPUT',
  'outcome=' || tier1.rpc(tier1.decision('33333333-3333-4333-8333-333333333333','r-shape','REJECT',null,'other_bounded'),
            null, '11111111-1111-4111-8111-111111111111', null, 'not-a-hash'));

-- R3 timestamp plausibility bound ------------------------------------------
select tier1.chk('R3', 'a decisionTimestamp far from the database clock is DECISION_TIMESTAMP_OUT_OF_BOUNDS',
  tier1.rpc(tier1.decision('33333333-3333-4333-8333-333333333333','r-skew','REJECT',
                           '1999-01-01T00:00:00.000Z','other_bounded'), null) = 'DECISION_TIMESTAMP_OUT_OF_BOUNDS',
  'outcome=' || tier1.rpc(tier1.decision('33333333-3333-4333-8333-333333333333','r-skew','REJECT',
                           '1999-01-01T00:00:00.000Z','other_bounded'), null));

-- R4 EVIDENCE IDENTITY: unknown scan ---------------------------------------
select tier1.chk('R4', 'an unknown scan_id is QUALIFICATION_INPUT_NOT_FOUND',
  tier1.rpc(tier1.decision('33333333-3333-4333-8333-333333333333','r-noscan','REJECT',null,'other_bounded'),
            null, '99999999-9999-4999-8999-999999999999') = 'QUALIFICATION_INPUT_NOT_FOUND',
  'outcome=' || tier1.rpc(tier1.decision('33333333-3333-4333-8333-333333333333','r-noscan','REJECT',null,'other_bounded'),
            null, '99999999-9999-4999-8999-999999999999'));

-- R5 EVIDENCE IDENTITY: the stored observation is not the reviewed one ------
select tier1.chk('R5', 'a mismatched expected input hash is QUALIFICATION_INPUT_HASH_MISMATCH (the TOCTOU close)',
  tier1.rpc(tier1.decision('33333333-3333-4333-8333-333333333333','r-badhash','REJECT',null,'other_bounded'),
            null, '11111111-1111-4111-8111-111111111111', repeat('9', 64)) = 'QUALIFICATION_INPUT_HASH_MISMATCH',
  'outcome=' || tier1.rpc(tier1.decision('33333333-3333-4333-8333-333333333333','r-badhash','REJECT',null,'other_bounded'),
            null, '11111111-1111-4111-8111-111111111111', repeat('9', 64)));

-- R6 snapshot presence must match the decision type ------------------------
select tier1.chk('R6', 'an APPROVE without a snapshot is SNAPSHOT_REQUIRED_FOR_APPROVAL',
  tier1.rpc(tier1.decision('33333333-3333-4333-8333-333333333333','r-nosnap','APPROVE_PRESENTATION'), null)
    = 'SNAPSHOT_REQUIRED_FOR_APPROVAL',
  'outcome=' || tier1.rpc(tier1.decision('33333333-3333-4333-8333-333333333333','r-nosnap','APPROVE_PRESENTATION'), null));

select tier1.chk('R7', 'a REJECT carrying a snapshot is SNAPSHOT_FORBIDDEN_FOR_DECISION',
  tier1.rpc(tier1.decision('33333333-3333-4333-8333-333333333333','r-rejsnap','REJECT',null,'other_bounded'),
            tier1.snapshot('33333333-3333-4333-8333-333333333333')) = 'SNAPSHOT_FORBIDDEN_FOR_DECISION',
  'outcome=' || tier1.rpc(tier1.decision('33333333-3333-4333-8333-333333333333','r-rejsnap','REJECT',null,'other_bounded'),
            tier1.snapshot('33333333-3333-4333-8333-333333333333')));

-- R8 the pair must describe the same binding -------------------------------
select tier1.chk('R8', 'a snapshot whose binding disagrees with the decision is SNAPSHOT_BINDING_MISMATCH',
  tier1.rpc(tier1.decision('33333333-3333-4333-8333-333333333333','r-bindmm','APPROVE_PRESENTATION'),
            tier1.snapshot('33333333-3333-4333-8333-333333333333', null, repeat('7', 32))) = 'SNAPSHOT_BINDING_MISMATCH',
  'outcome=' || tier1.rpc(tier1.decision('33333333-3333-4333-8333-333333333333','r-bindmm','APPROVE_PRESENTATION'),
            tier1.snapshot('33333333-3333-4333-8333-333333333333', null, repeat('7', 32))));

-- R9 nothing above wrote a row ---------------------------------------------
select tier1.chk('R9', 'every refusal above wrote nothing: both tables are still empty',
  (select count(*) from public.review_decisions) = 0
  and (select count(*) from public.presentation_snapshots) = 0,
  'decisions=' || (select count(*)::text from public.review_decisions)
  || ' snapshots=' || (select count(*)::text from public.presentation_snapshots));

-- R10 ATOMICITY: a snapshot the table rejects rolls the decision back ------
-- The RPC validates that presentationSnapshotId is present but not its shape,
-- so a malformed id reaches the table CHECK (this is carried finding LOW-3).
-- That makes it a usable probe for the atomic pair.
select tier1.try_as('R10',
  'a snapshot refused by the table CHECK aborts the whole call (atomic pair)',
  'service_role',
  $$select tier1.rpc(tier1.decision('33333333-3333-4333-8333-333333333333','r-atomic','APPROVE_PRESENTATION'),
                     tier1.snapshot('33333333-3333-4333-8333-333333333333', 'NOT-32-HEX'))$$,
  'REFUSE');

select tier1.chk('R11', 'after the aborted call, NO decision row exists (nothing half-written)',
  (select count(*) from public.review_decisions) = 0
  and (select count(*) from public.presentation_snapshots) = 0,
  'decisions=' || (select count(*)::text from public.review_decisions)
  || ' snapshots=' || (select count(*)::text from public.presentation_snapshots));

-- R12 the happy path -------------------------------------------------------
select tier1.chk('R12', 'a valid APPROVE with its snapshot is RECORDED',
  tier1.rpc(tier1.decision('33333333-3333-4333-8333-333333333333','r-approve-1','APPROVE_PRESENTATION'),
            tier1.snapshot('33333333-3333-4333-8333-333333333333')) = 'RECORDED',
  'decisions=' || (select count(*)::text from public.review_decisions)
  || ' snapshots=' || (select count(*)::text from public.presentation_snapshots));

select tier1.chk('R13', 'the approval wrote exactly one decision and exactly one snapshot, correctly linked',
  (select count(*) from public.review_decisions) = 1
  and (select count(*) from public.presentation_snapshots s
        join public.review_decisions d on d.review_decision_id = s.review_decision_id) = 1,
  (select 'decision=' || d.review_decision_id::text || ' snapshot=' || s.presentation_snapshot_id
     from public.review_decisions d
     left join public.presentation_snapshots s on s.review_decision_id = d.review_decision_id
    limit 1));

-- R14 IDEMPOTENCY: identical replay ---------------------------------------
select tier1.chk('R14', 'an identical replay of the same requestId is ALREADY_RECORDED',
  tier1.rpc(tier1.decision('44444444-4444-4444-8444-444444444444','r-approve-1','APPROVE_PRESENTATION'),
            tier1.snapshot('44444444-4444-4444-8444-444444444444', repeat('8', 32))) = 'ALREADY_RECORDED',
  'rows_after=' || (select count(*)::text from public.review_decisions));

select tier1.chk('R15', 'the replay returned the ORIGINAL ids, not the newly minted ones, and wrote nothing',
  (select public.record_presentation_review(
      tier1.decision('44444444-4444-4444-8444-444444444444','r-approve-1','APPROVE_PRESENTATION'),
      tier1.snapshot('44444444-4444-4444-8444-444444444444', repeat('8', 32)), '11111111-1111-4111-8111-111111111111',
      repeat('a',64), repeat('f',64)) ->> 'reviewDecisionId')
    = '33333333-3333-4333-8333-333333333333'
  and (select count(*) from public.review_decisions) = 1,
  (select public.record_presentation_review(
      tier1.decision('44444444-4444-4444-8444-444444444444','r-approve-1','APPROVE_PRESENTATION'),
      tier1.snapshot('44444444-4444-4444-8444-444444444444', repeat('8', 32)), '11111111-1111-4111-8111-111111111111',
      repeat('a',64), repeat('f',64))::text));

-- R16 IDEMPOTENCY: same requestId, different logical decision -------------
select tier1.chk('R16', 'the same requestId with a different payload is IDEMPOTENCY_CONFLICT',
  tier1.rpc(tier1.decision('55555555-5555-4555-8555-555555555555','r-approve-1','APPROVE_PRESENTATION'),
            tier1.snapshot('55555555-5555-4555-8555-555555555555', repeat('8', 32)), '11111111-1111-4111-8111-111111111111',
            null, repeat('1', 64)) = 'IDEMPOTENCY_CONFLICT',
  'rows_after=' || (select count(*)::text from public.review_decisions));

-- R17 REVOKE must name a decision on record -------------------------------
select tier1.chk('R17', 'a REVOKE naming an unknown decision is REVOKE_TARGET_NOT_FOUND',
  tier1.rpc(tier1.decision('66666666-6666-4666-8666-666666666666','r-revoke-bad','REVOKE',
                           null, null, '00000000-0000-4000-8000-000000000000'), null)
    = 'REVOKE_TARGET_NOT_FOUND',
  'outcome=' || tier1.rpc(tier1.decision('66666666-6666-4666-8666-666666666666','r-revoke-bad','REVOKE',
                           null, null, '00000000-0000-4000-8000-000000000000'), null));

-- R18 a valid REVOKE of the recorded approval ----------------------------
select tier1.chk('R18', 'a REVOKE naming the recorded approval is RECORDED and produces no snapshot',
  tier1.rpc(tier1.decision('66666666-6666-4666-8666-666666666666','r-revoke-1','REVOKE',
                           null, null, '33333333-3333-4333-8333-333333333333'), null) = 'RECORDED'
  and (select count(*) from public.presentation_snapshots) = 1,
  'decisions=' || (select count(*)::text from public.review_decisions)
  || ' snapshots=' || (select count(*)::text from public.presentation_snapshots));

-- R19 a valid REJECT ------------------------------------------------------
select tier1.chk('R19', 'a valid REJECT with a vocabulary reason is RECORDED and produces no snapshot',
  tier1.rpc(tier1.decision('77777777-7777-4777-8777-777777777777','r-reject-1','REJECT',
                           null, 'evidence_not_convincing'), null) = 'RECORDED'
  and (select count(*) from public.presentation_snapshots) = 1,
  'decisions=' || (select count(*)::text from public.review_decisions)
  || ' snapshots=' || (select count(*)::text from public.presentation_snapshots));

-- R20 a REJECT whose reason is outside the frozen vocabulary -------------
select tier1.try_as('R20',
  'a REJECT reason outside the frozen vocabulary is refused by the table CHECK',
  'service_role',
  $$select tier1.rpc(tier1.decision('88888888-8888-4888-8888-888888888888','r-reject-bad','REJECT',
                                    null, 'not_in_vocabulary'), null)$$,
  'REFUSE');

-- R21 final state --------------------------------------------------------
select tier1.chk('R21', 'final state is exactly three decisions and one snapshot',
  (select count(*) from public.review_decisions) = 3
  and (select count(*) from public.presentation_snapshots) = 1,
  (select 'types=' || string_agg(decision_type, ',' order by decision_type)
     from public.review_decisions)
  || ' snapshots=' || (select count(*)::text from public.presentation_snapshots));

reset role;
select 'rpc assertions recorded' as status;
