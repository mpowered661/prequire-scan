# Tier 1 results — migrations 009/010/011 in a disposable local PostgreSQL

**Run date:** 2026-10-02 · **Verdict: 55 of 55 assertions PASS, 0 failures.**

**What this does NOT establish**, stated before the results so it cannot be
skipped: Tier 1 does **not** verify Supabase authentication, GoTrue bearer-token
verification, PostgREST, RLS as the live platform configures it, or any HTTP
request through the application. Nothing here exercises
`requirePresentationApprove`, the read route or the write route. Those need
Tier 2, which is not authorized.

Migrations 009, 010 and 011 remain **NOT APPLIED** to Supabase, production or
otherwise. They were applied only inside the disposable container described
below, which has been destroyed.

---

## 1. Environment

| | |
|---|---|
| Container | `prequire-hra-tier1-c4`, newly created for this task |
| Image | `postgres:16-alpine` |
| Server | PostgreSQL 16.15 |
| Database | `hra_tier1` |
| Auth | `POSTGRES_HOST_AUTH_METHOD=trust`, no published ports — so there is no credential to store or redact |
| Pre-existing containers | twelve `supabase_*_prequire-engage` containers were present and were **not touched**; the harness refuses to start if its own container name already exists |
| Teardown | `docker rm -f -v prequire-hra-tier1-c4` — only the container this task created, plus its anonymous volumes |

Reproduce with:

```bash
bash scripts/human-review-tier1/run.sh            # create, apply, verify
bash scripts/human-review-tier1/run.sh --teardown # remove container + volumes
```

## 2. Migration checksums

Applied **verbatim**, in order, with no edits. The harness computes sha256 on
the host and again inside the container and refuses to proceed unless they
match, so what ran is provably what is in the repository.

| File | sha256 | Statements |
|---|---|---|
| `009-qualification-inputs.sql` | `439113b4bebb81233ae0b4a20924cd57bdd12849220379aa32e84ade45962f49` | 13 |
| `010-operator-capabilities.sql` | `d5a8f4becde284d4d62240156f4ccdb2a1cbb3dc3b1a5641ae29521b7c211c13` | 5 |
| `011-human-review-persistence.sql` | `78286e7120ab76273b59cd40592ccbbd5514046782cb38bb2e299b8b7350357c` | 38 |

All three applied with exit 0 and no `ERROR`, `FATAL` or `WARNING`. Each file's
own in-transaction `DO … RAISE EXCEPTION` guard passed, which is what proves the
tables cannot exist without their immutability triggers.

Order is forced by foreign keys: 011 references `qualification_inputs(scan_id)`
at lines 243 and 362, so 009 must precede it.

## 3. Scaffold — assumptions, not verified facts

`scripts/human-review-tier1/00-scaffold.sql` creates what Supabase provides and
the migrations therefore do not. **Every item is an assumption about Supabase.**
Where the real project differs, the corresponding result below is invalidated.

| # | Assumption | Why it is needed | Risk if wrong |
|---|---|---|---|
| A1 | roles `anon`, `authenticated`, `service_role` exist | every REVOKE names them | REVOKE would error |
| A2 | `service_role` holds `BYPASSRLS` | the whole "RLS does not constrain the service role" design rests on it | RLS results would differ |
| A3 | schema `auth` with `auth.users(id uuid primary key)` | migration 010 line 47 has an FK to it | 010 could not apply |
| A4 | the three roles hold `USAGE` on schema `public` | otherwise no role test can run | all role results invalid |
| A5 | the three roles are granted privileges on objects the migration role creates in `public`, modelled with `ALTER DEFAULT PRIVILEGES` | **the most load-bearing assumption.** The migrations only ever REVOKE table privileges and never GRANT them, so without a standing grant every REVOKE would act on nothing and both the "permitted" and "refused" results would be vacuous | C5/C6/C7 and every S/T/N result would be meaningless |

A5 is the one to re-check first in Tier 2. Assertion **C7** exists specifically
to catch it: it asserts `service_role` *retains* INSERT and SELECT, which is
what makes the adjacent revocation assertions non-vacuous.

The seed is synthetic. The `qualification_inputs` payload is the smallest shape
009's CHECK constraints accept, and its `input_hash` is `repeat('a', 64)` — not
a real `qualificationInputHash` of anything. Tier 1 measures what the database
enforces; whether a stored payload re-derives to a particular packet hash is a
different claim that needs the real TypeScript bridge.

## 4. Results

### Catalog and permissions (13/13)

| ID | Assertion | Evidence |
|---|---|---|
| C1 | all four tables exist | `operator_capabilities, presentation_snapshots, qualification_inputs, review_decisions` |
| C2 | RLS enabled on all four | all `=true` |
| C3 | `operator_capabilities` has zero policies (deny-all by construction) | `policy_count=0` |
| C4 | every policy on the review tables targets `service_role` only | 6 policies, all `{service_role}`, INSERT+SELECT per table |
| C5 | UPDATE/DELETE revoked from `anon`, `authenticated` **and** `service_role` | `offending_grants=0` |
| C6 | INSERT revoked from `anon`/`authenticated` on decisions and snapshots | `offending_grants=0` |
| C7 | `service_role` **retains** INSERT and SELECT (makes C5/C6 non-vacuous) | 4 grants present |
| C8 | three append-only triggers present and enabled | all `=O` |
| C9 | RPC exists, SECURITY INVOKER, `search_path` pinned | `secdef=false config={"search_path=public, pg_temp"}` |
| C10 | RPC EXECUTE granted to `service_role` only | `service_role=true anon=false authenticated=false` |
| C11 | all four indexes from 011 exist | 4 named indexes |
| C12 | `review_decisions.reviewer_user_id` has **no** FK (RULING 2 — attribution survives user deletion) | `none` |
| C13 | `operator_capabilities.user_id` cascades from `auth.users` | `user_id_fkey:c`, `granted_by_fkey:n` |

### RPC behaviour, idempotency, evidence identity, atomicity (21/21)

| ID | Assertion | Evidence |
|---|---|---|
| R1 | non-object `p_decision` | `MALFORMED_INPUT` |
| R2 | non-64-hex canonical payload hash | `MALFORMED_INPUT` |
| R3 | `decisionTimestamp` far from the DB clock | `DECISION_TIMESTAMP_OUT_OF_BOUNDS` |
| R4 | unknown `scan_id` | `QUALIFICATION_INPUT_NOT_FOUND` |
| **R5** | **mismatched expected input hash — the TOCTOU close** | `QUALIFICATION_INPUT_HASH_MISMATCH` |
| R6 | APPROVE without a snapshot | `SNAPSHOT_REQUIRED_FOR_APPROVAL` |
| R7 | REJECT carrying a snapshot | `SNAPSHOT_FORBIDDEN_FOR_DECISION` |
| R8 | snapshot binding disagrees with the decision | `SNAPSHOT_BINDING_MISMATCH` |
| R9 | every refusal above wrote nothing | `decisions=0 snapshots=0` |
| **R10** | **a snapshot the table CHECK rejects aborts the whole call** | `23514 … presentation_snapshots_id_shape` |
| **R11** | **nothing half-written after that abort** | `decisions=0 snapshots=0` |
| R12 | valid APPROVE with its snapshot | `RECORDED` |
| R13 | exactly one decision and one snapshot, correctly linked | `decision=33333333… snapshot=dddd…` |
| R14 | identical replay of the same `requestId` | `ALREADY_RECORDED`, `rows_after=1` |
| **R15** | **the replay returns the ORIGINAL ids, not newly minted ones** | `reviewDecisionId: 33333333-…`, not the `44444444-…` supplied |
| R16 | same `requestId`, different payload | `IDEMPOTENCY_CONFLICT`, `rows_after=1` |
| R17 | REVOKE naming an unknown decision | `REVOKE_TARGET_NOT_FOUND` |
| R18 | REVOKE naming the recorded approval | `RECORDED`, snapshots still 1 |
| R19 | valid REJECT with a vocabulary reason | `RECORDED`, snapshots still 1 |
| R20 | REJECT reason outside the frozen vocabulary | `23514 … review_decisions_reject_reason_in_vocabulary` |
| R21 | final state | `APPROVE_PRESENTATION, REJECT, REVOKE` + 1 snapshot |

R10 and R11 together are the atomicity proof: the decision insert succeeds, the
snapshot insert is refused by the table CHECK, and the whole function rolls
back, so there is no state in which an approval exists without its snapshot.
The probe uses a malformed `presentationSnapshotId`, which the RPC validates for
presence but not shape — that is carried finding **LOW-3**, used here as a tool.

Final recorded state, read back from the container:

```
 decision_type        | request_id   | dec      | revokes  | structured_rejection_reason
 APPROVE_PRESENTATION | r-approve-1  | 33333333 | -        |
 REVOKE               | r-revoke-1   | 66666666 | 33333333 |
 REJECT               | r-reject-1   | 77777777 | -        | evidence_not_convincing

 presentation_snapshot_id         | dec      | source_scan_id
 dddddddddddddddddddddddddddddddd | 33333333 | 11111111-1111-4111-8111-111111111111
```

### Append-only against the table OWNER (6/6)

This is the claim the migrations actually make: the trigger binds **every**
role, including the owner, where a REVOKE does not. Each refusal is recorded
with its SQLSTATE so a privilege refusal (`42501`) cannot be mistaken for a
trigger refusal (`23001`, `restrict_violation`).

| ID | Operation as `postgres` (owner, superuser) | Evidence |
|---|---|---|
| A1 | UPDATE `review_decisions` | `23001 review_decisions is append-only: UPDATE is not permitted…` |
| A2 | DELETE `review_decisions` | `23001 … DELETE is not permitted…` |
| A3 | UPDATE `presentation_snapshots` | `23001 presentation_snapshots is immutable: UPDATE is not permitted…` |
| A4 | DELETE `presentation_snapshots` | `23001 … DELETE is not permitted…` |
| A5 | UPDATE `qualification_inputs` | `23001 qualification_inputs is immutable: UPDATE is not permitted…` |
| A6 | DELETE `qualification_inputs` | `23001 … DELETE is not permitted…` |

### Permitted and refused by role (15/15)

| ID | Role and operation | Expected | Evidence |
|---|---|---|---|
| S1 | `service_role` SELECT decisions | allow | no error |
| S2 | `service_role` UPDATE decisions | refuse | `42501 permission denied` |
| S3 | `service_role` DELETE decisions | refuse | `42501 permission denied` |
| S4 | `service_role` UPDATE observations | refuse | `42501 permission denied` |
| S5 | `service_role` EXECUTE the RPC | allow | no error |
| S6 | `service_role` SELECT capabilities | allow | no error |
| T1 | `authenticated` EXECUTE the RPC | refuse | `42501 permission denied for function` |
| T2 | `authenticated` INSERT a forged decision | refuse | `42501 permission denied` |
| T3 | `authenticated` INSERT a forged snapshot | refuse | `42501 permission denied` |
| T4 | `authenticated` SELECT decisions | 0 rows | `rows_visible=0 (actual rows=3)` |
| T5 | `authenticated` SELECT capabilities | 0 rows | `rows_visible=0 (actual rows=1)` |
| N1 | `anon` EXECUTE the RPC | refuse | `42501 permission denied for function` |
| N2 | `anon` UPDATE observations | refuse | `42501 permission denied` |
| N3 | `anon` SELECT observations | 0 rows | `rows_visible=0 (actual rows=1)` |
| Z1 | all data intact after every refused operation | yes | `decisions=3 snapshots=1 observations=1` |

T4, T5 and N3 are the RLS results: the role holds SELECT from the scaffold
grant, but no policy exists for it, so it sees zero of the rows that are
actually present. That is the separation A2 depends on.

## 5. Harness defects found and fixed during this run

Recorded because an earlier run reported failures that were **mine, not the
migrations'**, and the distinction matters:

1. `tgenabled` and `confdeltype` are `"char"`, so `||` was ambiguous and aborted
   the catalog file at C8. Fixed with explicit `::text`.
2. The RPC assertions run as `service_role`, which had no `USAGE` on the
   harness's own `tier1` schema. Fixed with explicit grants.
3. `tier1.rpc` was `language sql`, whose body is validated at CREATE time — and
   the scaffold runs *before* 011 creates the function it calls. Fixed by making
   it `plpgsql`.
4. The snapshot fixture omitted `reviewDecisionId` and `sourceScanId`, which the
   RPC pins. Every APPROVE therefore returned `SNAPSHOT_BINDING_MISMATCH`, which
   cascaded into ten false failures — including A3/A4 and Z1, which were
   measuring a table that had stayed empty. The RPC's own `field` diagnostic
   named the problem immediately. **No migration was patched to make anything
   pass.**

One cosmetic artifact remains: R12's evidence string reads `decisions=0
snapshots=0` because PostgreSQL does not guarantee that a function call in one
argument is evaluated before the subqueries in another. The assertion itself
passed, and R13 independently confirms the rows exist.

## 6. What Tier 2 must still establish

Everything that depends on the platform rather than on PostgreSQL:

- that Supabase accepts all three files as written, with its own role set
- scaffold assumption **A5** — the real default privileges in `public`
- `BYPASSRLS` actually held by the real `service_role`
- GoTrue bearer-token verification via `supabase.auth.getUser`
- `requirePresentationApprove` resolving a real capability row
- both HTTP routes end to end, including the forbidden-field boundary over the
  wire and the 5xx classification of a provoked integrity failure
- that a real stored observation re-derives consistently — see the live-flow
  criteria in `human-review-nonprod-acceptance-plan.md`, which are deliberately
  not a fixture-hash comparison
