# Non-production acceptance plan — migrations 009/010/011 and the review read/write flow

**Status: PROPOSED. Nothing in this plan has been executed.** Migrations 009,
010 and 011 remain NOT APPLIED to any database. This document is a plan to be
authorized, not a record of work done.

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

### Tier 1 — disposable local PostgreSQL (no new authorization needed)

- Docker `postgres:16-alpine`, a throwaway container, destroyed afterwards.
- A scaffold creates `auth.users`, the three roles, and `BYPASSRLS` on
  `service_role` so 009/010/011 can be applied verbatim.
- Proves: the three files apply cleanly in order; every constraint, trigger,
  index, policy and `REVOKE` lands; the RPC behaves; immutability holds against
  `service_role`; idempotent retries collapse; the evidence-identity recheck
  refuses a mismatched payload.
- Does **not** prove: token verification, capability resolution through GoTrue,
  real RLS behaviour, or that Supabase accepts the DDL as written.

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
12. `GET /api/internal/review-packets?scanId=<P6>` with P7's token returns 200
    with seven packets, and `/about/` carries
    `reviewPacketHash = cb4bfaa08dae48871f7b8e90a6973aef` — the same value the
    offline calibration produces. This is the single strongest end-to-end check:
    it proves the stored row, the bridge, the view adapter and the hasher all
    agree with the frozen baseline.
13. The same request with no token returns 401; with a valid token but the
    capability revoked, 403.
14. After evidence 5, the read reports `APPROVED_CURRENT` for `/about/` and
    `UNREVIEWED` for the rest. After evidence 11, it reports `REVOKED`.
15. A request with an extra query parameter returns 400 with
    `forbidden_query_parameter`.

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
