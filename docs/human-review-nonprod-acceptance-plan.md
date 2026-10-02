# Non-production acceptance plan — migrations 009/010/011 and the review read/write flow

**Status: Tier 1 COMPLETE. Tier 2 PROPOSED and NOT AUTHORIZED.**

Migrations 009, 010 and 011 remain **NOT APPLIED to Supabase**, production or
otherwise. Tier 1 executed them once, verbatim, inside a disposable local
PostgreSQL container that has been destroyed — 55/55 assertions passed, recorded
in `human-review-tier1-results.md`. Everything below about Tier 2 is a plan to
be authorized, not a record of work done.

The purpose is to answer one question with evidence: **does the human review
chain actually work end to end against a real database, with real bearer tokens
and a real capability row?** Everything to date is verified against stubs, pure
fixtures, and disposable PostgreSQL. That is not the same thing.

---

## 1. Why a plain local PostgreSQL is not sufficient on its own

Inspected directly in the migration sources:

- `migrations/010-operator-capabilities.sql:47` — `user_id uuid not null
  references auth.users(id) on delete cascade`, and `:54` — `granted_by uuid
  null references auth.users(id) on delete set null`. There is no `auth.users`
  table in a stock PostgreSQL.
- All three migrations `revoke`/`grant` against the Supabase roles
  `service_role`, `authenticated` and `anon`, and the design depends on
  `service_role` holding `BYPASSRLS` (009:60, 011:399).
- `lib/human-review-server/trusted-reviewer.ts` verifies the bearer token by
  calling `supabase.auth.getUser(token)` against GoTrue. No local PostgreSQL
  provides that.

A scaffold can fake the roles and an `auth.users` table — earlier tranches did
exactly that — but a scaffold proves the SQL is well-formed, not that the real
platform accepts it. So the plan has two tiers, and only Tier 2 answers the
question above.

---

## 2. Target environments

### Tier 1 — disposable local PostgreSQL — **COMPLETE 2026-10-02**

- Ran in a newly created `postgres:16-alpine` container (PostgreSQL 16.15),
  destroyed afterwards. Harness: `scripts/human-review-tier1/`.
- **Result: 55/55 assertions PASS, 0 failures.** Full evidence in
  `human-review-tier1-results.md`.
- Proved: all three files apply cleanly in order with checksum-verified byte
  identity; every constraint, trigger, index, policy and `REVOKE` lands; all
  eleven RPC outcomes behave; append-only holds even against the table owner;
  idempotent retries collapse and return the ORIGINAL ids; the atomic pair rolls
  back together; the evidence-identity recheck refuses a mismatched payload.
- Proved **nothing** about: Supabase authentication, GoTrue token verification,
  PostgREST, the real role set and default privileges, or either HTTP route.
  Those are exactly what Tier 2 is for.

### Tier 2 — a separate non-production Supabase project (**needs explicit go**)

- A new, empty Supabase project used for nothing else, created solely for this
  and deletable afterwards. **Not** a schema inside the production project, and
  **not** a branch of it.
- Proves the whole flow: `POST /api/internal/presentation-review` and
  `GET /api/internal/review-packets` against real `auth.users`, a real
  `operator_capabilities` row, real RLS and real service-role behaviour.

---

## 3. Prerequisites

| # | Prerequisite | How it is satisfied | Blocked on |
|---|---|---|---|
| P1 | A non-production Supabase project | Created fresh in the Supabase dashboard | **David's explicit go** |
| P2 | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` for that project | Placed in a local `.env.local` only. `.gitignore:34` already covers `.env*`; these values go in no file that is committed, no commit message, and no document | P1 |
| P3 | `SCAN_INTERNAL_TOKEN` for the non-prod project | Generated locally for this exercise only; it gates `app/api/internal/site-scan/route.ts`, which is the only writer of `qualification_inputs` | P1 |
| P4 | One test user in `auth.users` | Created through Supabase auth in the non-prod project. A real user, because `operator_capabilities.user_id` has a foreign key to it | P1 |
| P5 | One `operator_capabilities` row granting `presentation.approve` to P4, `revoked_at` null | Inserted with the service-role key after 010 is applied | P1, migration 010 |
| P6 | One real `qualification_inputs` row | **Produced by running the real path**, `POST /api/internal/site-scan`, not hand-written. A hand-inserted row would fail `input_hash_mismatch`, because the bridge recomputes the hash from the reconstructed payload and compares it to the stored column | P1, P3, migration 009 |
| P7 | A bearer token for P4 | Obtained by signing that test user in against the non-prod project | P4 |

Nothing in P2, P3 or P7 is to be written into this repository, pasted into a
report, or logged.

---

## 4. Migration procedure

Order is forced by foreign keys, verified in the sources:

1. **009-qualification-inputs.sql** — creates `public.qualification_inputs`.
   Must be first: 011 references `qualification_inputs(scan_id)` at lines 243
   and 362.
2. **010-operator-capabilities.sql** — creates `public.operator_capabilities`,
   referencing `auth.users(id)`. Independent of 009 and 011, but required
   before any request can authorize.
3. **011-human-review-persistence.sql** — creates `public.review_decisions` and
   `public.presentation_snapshots`, four indexes, two append-only triggers, four
   service-role policies, the `REVOKE` set, and the
   `public.record_presentation_review` RPC (`security invoker`, line 546).

For each file, in order:

- Apply it verbatim. **No edits.** If a file does not apply cleanly, stop and
  report — do not patch the migration to make it fit.
- Immediately re-run the file's own verification block. Each of the three ends
  with assertions over `pg_catalog` / `information_schema` (e.g. 009:164 checks
  grants for `service_role`, `authenticated` and `anon`).
- Record the applied checksum alongside the repository checksum and confirm they
  match, so what ran is provably what is in the repo.

Then, and only then, remove the `*** NOT APPLIED ***` marker from the
**non-production record** — not from the migration file, which stays accurate
for production until production is authorized separately.

---

## 5. Cleanup approach

There is a real constraint here that has to be planned for rather than
discovered:

**Decision rows cannot be deleted, by design.** Migration 011 revokes `update`
and `delete` on `review_decisions` and `presentation_snapshots` from
`service_role`, `authenticated` and `anon` (011:449-455), and append-only
triggers refuse mutation independently of RLS. So there is no "truncate the test
data and reuse the project" path.

Consequences:

- **Tier 1 cleanup:** destroy the container. Nothing persists.
- **Tier 2 cleanup:** the project is disposable. Either `drop table` as the
  project owner, or delete the whole Supabase project. Deleting the project is
  preferred, because it also removes the test user, the capability row and the
  tokens in one irreversible step.
- Rotate `SCAN_INTERNAL_TOKEN` (P3) afterwards and delete the local
  `.env.local`.
- Deleting a Supabase project is irreversible, so it needs its own explicit
  confirmation at the time — it is not covered by the authorization to create
  the project.

---

## 6. Evidence required

The exercise is not complete without all of this, captured verbatim:

**Schema evidence**
1. The three files applied, in order, each with exit status and its own
   verification block passing.
2. Checksums: repository file vs what was executed, matching.
3. `review_decisions` and `presentation_snapshots` both show RLS enabled, and
   `update`/`delete` absent for all three roles.
4. `record_presentation_review` exists, is `security invoker`, and `EXECUTE` is
   absent for `PUBLIC`, `anon` and `authenticated`.

**Write-path evidence**
5. An authorized `APPROVE_PRESENTATION` returns `RECORDED` with a
   `presentationSnapshotId`, over real HTTP.
6. The identical request replayed with the same `requestId` returns
   `ALREADY_RECORDED` **and the original** `reviewDecisionId`, `requestId`,
   `decisionTimestamp` and `presentationSnapshotId` — not newly minted ones.
7. The same `requestId` with a changed payload returns `idempotency_conflict`
   (409).
8. A direct `UPDATE` and a direct `DELETE` attempted against a written decision
   row with the service-role key are both refused.
9. A request body carrying `reviewerId` is refused `request_invalid` (400) with
   `forbidden:reviewerId` — proving the forbidden-field boundary holds over real
   HTTP, not just in tests.
10. A request with a stale `reviewPacketHash` is refused `binding_mismatch`
    (409).
11. A revoke of that approval is recorded, and the status afterwards derives as
    `REVOKED`, not `APPROVED_CURRENT`.

**Read-path evidence**
12. `GET /api/internal/review-packets?scanId=<P6>` with P7's token returns 200,
    and every packet's `reviewPacketHash` is **self-consistent** — see §6a,
    which replaces the earlier, incorrect expectation that a live scan would
    reproduce a fixture hash.
13. The same request with no token returns 401; with a valid token but the
    capability revoked, 403.
14. After evidence 5, the read reports `APPROVED_CURRENT` for `/about/` and
    `UNREVIEWED` for the rest. After evidence 11, it reports `REVOKED`.
15. A request with an extra query parameter returns 400 with
    `forbidden_query_parameter`.

### 6a. Hash acceptance criteria — two separate claims

An earlier draft of this plan expected a fresh live scan to reproduce
`cb4bfaa08dae48871f7b8e90a6973aef`. **That was wrong and is corrected here.**
`reviewPacketHash` is computed over thirteen `PACKET_HASH_INPUTS`, three of
which — `evidenceFingerprint`, `claimHash` and `supportingEvidenceRefsDigest` —
are derived from the observed evidence. A live site changes, so a live scan
produces different evidence and therefore a different, correct hash. Expecting
otherwise would turn a healthy result into a false failure, or worse, invite
someone to "fix" the hash.

There are two distinct claims, and they need different evidence.

**Claim 1 — FIXTURE CALIBRATION (offline, deterministic, already passing).**
The frozen `/about/` hash is reproducible only from the exact calibration input
under the exact derivation versions:

| Input | Required value |
|---|---|
| Calibration input | `lib/opportunity-qualification/__fixtures__/michael-pilot.json` |
| Its sha256 | `bba10ba9bc859c062d715e82f218ee3e9660743fbb27f5eed6b1939610c9d206` |
| Input schema version | `qualification-input/0.1` |
| Qualification version | `oq-0.1.1` |
| Review contract version | `or-0.1` |
| HRA version | `hra-0.1.2` |
| Packet identity inputs | the 13 `PACKET_HASH_INPUTS`; the view's own `scanId` is deliberately NOT among them |
| Expected | 7/7 hashes, `/about/` = `cb4bfaa08dae48871f7b8e90a6973aef` |

This claim is verified by `lib/human-review-server/packet-view.test.ts` and
needs no database. Report any change to it as a STOP, never as a fix. Note the
`scanId` exclusion is what lets a fixture packet be re-stamped with a uuid
without changing its hash.

**Claim 2 — LIVE-FLOW ACCEPTANCE (Tier 2, self-consistency only).**
For a freshly scanned site, the correct question is not "does it match the
fixture" but "does every layer agree with itself, for this scan":

12a. Re-derive from the stored row independently — load the
     `qualification_inputs` row for `<P6>`, run `rederiveFromRow` plus
     `toReviewPacketView` plus `reviewPacketHash` in a throwaway script, and
     confirm each `reviewPacketHash` equals what the read route returned. Same
     stored bytes in, same hash out, by two independent paths.
12b. Confirm determinism — call the read route twice and confirm byte-identical
     `reviewPacketHash` values for every packet.
12c. Confirm the write path accepts exactly that hash — submit a decision using
     the binding the read returned, and confirm it is accepted.
12d. Confirm the write path refuses a mutated one — alter one character of
     `reviewPacketHash` and confirm `binding_mismatch` (409). This is the
     evidence binding doing its job.
12e. Confirm the recorded hash matches — the stored `review_decisions.
     review_packet_hash` equals the value the read route returned.
12f. Record the live values as observations, not expectations. A live
     `/about/` hash that differs from `cb4bfaa…` is a **correct** result for
     changed evidence and must not be reported as a regression.

The two claims must never be conflated in a report: Claim 1 is a frozen
baseline over fixed input, Claim 2 is internal consistency over live input.

**Negative evidence**
16. No response body in any of the above contains a token, a service-role key, a
    connection string, a PostgreSQL error code or an exception message.
17. The two integrity classes that can be provoked — tamper with a stored
    `qualification_inputs` payload so its hash no longer matches — return
    **500**, not 422, confirming the LOW-9 repair under real conditions.

---

## 7. Authorization still needed

Three separate decisions, none of which this plan assumes:

1. **Create a non-production Supabase project and apply 009/010/011 to it.**
   This is the Tier 2 go. Tier 1 needs nothing new.
2. **Delete that project afterwards.** Irreversible, so it is confirmed
   separately at the time.
3. **Read authorization policy.** `presentation.approve` is the only capability
   that exists, so the read surface currently gates on it and a read-only
   reviewer role is impossible. Either confirm that is acceptable for v0.1, or
   authorize a `presentation.read` capability — which would mean a new
   capability string and a change to migration 010, and so belongs in its own
   tranche.

Production application of 009/010/011 is explicitly **out of scope** and is not
requested here.
