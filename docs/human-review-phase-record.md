# Human Review & Approval — phase record

Append-only record of what has been accepted, what is carried, and what is NOT
operable. Each entry states its own limits. Nothing in this file asserts that
any of it is deployed or in use.

**Nothing in this stack is applied or deployed.** Migrations 009, 010 and 011
have **never been applied to Supabase**, production or otherwise. They have been
executed exactly once, verbatim, inside a disposable local PostgreSQL container
created for Tier 1 validation and destroyed afterwards — see the Tier 1 section
below. No reviewer interface exists.

---

## Frozen baselines

| Layer | Commit | State |
|---|---|---|
| Human Review Authority (hra-0.1.2) | `96f1629` | FROZEN |
| Phase 2b-A — authority + packet view | `9c6d527` | FROZEN |
| Phase 2b-B — immutable persistence | `359efa5` | FROZEN |
| Phase 2b-C1 — decision history read | `afffb90` | FROZEN |
| Phase 2b-C2 — orchestration service | `b0b9be8` | FROZEN, independently accepted |
| Phase 2b-C3 — write HTTP adapter | `de7baa5` | ACCEPTED, see below |

---

## Phase 2b-C3 — presentation review HTTP adapter

**Accepted.** Commit `de7baa53d5f4f04ed004156b8549d5efd22320d1`, parent
`b0b9be8e8b1307196092ac89162bb36974b8e77c`, branch
`feat/human-review-phase2b-c3-route-v0.1`.

Independent acceptance inspection returned **PASS WITH FOLLOW-UP**: no
CRITICAL, no HIGH, no MEDIUM. Reproduced independently at acceptance time:

- `tsc --noEmit` exit 0
- full suite 62 files / 1150 tests passed, zero failed, skipped, `only` or `todo`
- `next build` exit 0, route registered dynamic (`ƒ`)
- 7/7 packet-hash calibration, `/about/` = `cb4bfaa08dae48871f7b8e90a6973aef`
- 7/7 required mutation categories caught
- every frozen tree byte-identical to `b0b9be8`; `origin/main` untouched

What C3 is: `POST /api/internal/presentation-review`, thirteen executable
statements, which parses JSON once, forwards the `Authorization` header and the
unnarrowed body to the 2b-C2 service, and maps the service's bounded failure
**class** to a status code. It establishes no identity, holds no data authority,
and reimplements no review semantics.

**It is not deployed and has never served a request.**

---

## Phase 2b-C4 — read adapter and HTTP contract

Follow-up tranche on `feat/human-review-phase2b-c4-read-v0.1`, parented on C3.
Scope: close LOW-10, resolve LOW-9, add the authenticated read surface a
reviewer interface needs, and declare the wire contract. No migration change,
no migration application, no UI.

### Read authorization — a known, unclosed gap

`presentation.approve` is the **only** capability v0.1 defines
(`lib/human-review/versions.ts`). The read surface therefore gates on it, which
is strictly stronger than a read requires.

**Consequence: a read-only reviewer role does not exist and cannot be granted.**
Anyone who may look may also approve. Defining `presentation.read` would mean a
new capability string and a change to migration 010, which was deliberately not
done here.

**Status: PROPOSED v0.1 POLICY, PENDING DAVID'S EXPLICIT CONFIRMATION.** The
implemented gate is `presentation.approve` and is unchanged. It is recorded as a
proposal, not as a decision; `presentation.read` has not been created and
migration 010 has not been altered.

### Status classification contract

Status is selected from the failure **class** alone. `reasons` carries the lower
layers' stable codes for an operator to read and is never consulted when
choosing a status. This contract was **not** revised in C4: the LOW-9 repair
turned out to need no reason inspection, because every sub-code behind the three
reclassified classes is server-side without exception.

**One residual is OPEN, tracked as LOW-9R.** `revoke_target_invalid` carries
eight reason codes, seven caller-correctable and one —
`revoke_frozen_status_inconsistent` — a server invariant breach. It is still
served as HTTP 409, and no observability substitute has been implemented or
verified, so **LOW-9 is partially closed, not closed.** Splitting it at the HTTP
layer would require reading `reasons`, which this contract forbids; the correct
repair is for the frozen service to raise it as its own class, which is out of
scope here.

---

## Carried findings

Open unless stated. None of these is authority-changing, integrity-changing or
reachable by any request.

| ID | Summary | State |
|---|---|---|
| LOW-1 | Frozen-valid REVOKE carrying `structuredRejectionReason` hits the DB biconditional as a raw `check_violation` → `transport_error`. Structurally unreachable via the service. | OPEN |
| LOW-2 | Duplicate `review_decision_id` surfaces as raw 23505 → `transport_error`. | OPEN |
| LOW-3 | Malformed snapshot id reaches the table CHECK rather than being refused earlier. | OPEN |
| LOW-4 | `recorded_at` and `created_at` are redundant in migration 011. | OPEN |
| LOW-5 | Migration 011 line 785 still says `decision_timestamp` is not supplied, contradicting RULING 5 at line 115. Comment only. | OPEN |
| LOW-6 | 2b-C1 returns `history_row_malformed` for an argument error. Structurally avoided by the service. | OPEN |
| LOW-7 | Loose `>1000` floor in an amended 2b-C1 test. | OPEN |
| LOW-8 | The 2b-C2 report said 38 forbidden request fields; the actual count is 43. Documentation only. | OPEN |
| LOW-9 | Server-side integrity failures were reported as 422, hiding them from 5xx alerting. | **PARTIALLY CLOSED in C4.** The three reclassifications are complete: `rederivation_failed`, `invalid_packet_identity` and `history_failed` are now HTTP 500, selected by class with no reason inspection. The residual below is NOT closed, so LOW-9 as a whole is **not** fully closed. |
| LOW-9R | `revoke_frozen_status_inconsistent` is a server invariant breach carried inside `revoke_target_invalid`, which maps to HTTP 409. A caller-facing status still conceals one server-side integrity failure. | **OPEN.** Not closed and not worked around. No observability substitute has been implemented or verified. Splitting it at the HTTP layer would require reading `reasons`, which the status contract forbids; the correct repair is for the frozen service to raise it as its own failure class, which is out of scope for this tranche. Until then, a 409 on `revoke_target_invalid` must not be read as "caller error" without checking the reason codes. |
| LOW-10 | An unmapped failure class produced `status: undefined`, which serialises as HTTP 200 — a refusal served as a success. | **CLOSED in C4** — `httpStatusForFailure` falls closed to 500, with a direct regression test. |
| LOW-11 | "Status by class only" was spot-checked, not enforced; a reason-text-driven mutation survived the whole suite. | **CLOSED in C4** — status is asserted invariant across every reason vector for every class, and both routes are structurally forbidden from reading `result.reasons`. |
| LOW-12 | The `FAILURE_CLASSES` source parse silently omitted any class name containing a digit or capital. | **CLOSED in C4** — character class widened; the compile-time `Record` remains the authoritative guard. |
| LOW-13 | No declared HTTP response type; `unexpected_error` lies outside the frozen service union. | **CLOSED in C4** — declared in the two `*-http.ts` contract modules without touching the frozen union. |

---

## Tier 1 — disposable local PostgreSQL validation

**Completed 2026-10-02. 55 of 55 assertions PASS, 0 failures.** Migrations
009/010/011 were applied verbatim, in checksum-verified order, inside a newly
created disposable `postgres:16-alpine` container, which has since been
destroyed. No existing container or database was used.

Full evidence — every assertion, the scaffold assumptions and the harness
defects found along the way — is in `docs/human-review-tier1-results.md`. The
reproducible harness is `scripts/human-review-tier1/`.

**Tier 1 does not verify Supabase authentication or the real HTTP flow.** It
exercises neither GoTrue token verification, nor `requirePresentationApprove`,
nor PostgREST, nor either route. Migrations 009/010/011 remain **NOT APPLIED**
to Supabase.

## What is still NOT true

Stated explicitly so no later session has to infer it:

- Migrations 009, 010 and 011 are **NOT APPLIED to Supabase**, production or
  otherwise. Their only execution anywhere was inside the destroyed Tier 1
  container. Nothing in this stack can run end to end until they are applied to
  a real non-production project, which is not authorized.
- Tier 1 proves what PostgreSQL enforces. It proves **nothing** about Supabase
  authentication, GoTrue, PostgREST, the real role set, or either HTTP route.
- No reviewer interface exists. No page, no component, no `.tsx`.
- Nothing here is deployed. No route in this stack has served a request.
- A read-only reviewer capability does not exist.
- The Opportunity Engine is **not** available in the dashboard.
- `APPROVE_PRESENTATION` authorizes one evidence-bound proposition for governed
  external presentation. It authorizes no delivery and no execution: nothing is
  sent, published, remediated or verified by any of this.
