// Phase 2b-C4 — the declared HTTP contract for the presentation review route.
//
// WHY THIS FILE EXISTS. The route's wire format is wider than the frozen
// service's own result union: the adapter can refuse before the service is ever
// reached (an unparseable body) and can refuse after it throws (a fault no
// service class describes). Nothing declared that wider shape, so a consumer
// typing a response as `PresentationReviewResult` would have been wrong. This
// module declares it instead of widening the frozen union, which stays exactly
// as accepted in Phase 2b-C2.
//
// IT IS SAFE TO IMPORT FROM ANYWHERE. Every import below is `import type`, so
// this module has no runtime dependency on the service, the Supabase clients or
// anything privileged. A future reviewer interface can import these types
// without pulling server code into a client bundle.
//
// STATUS IS SELECTED BY FAILURE CLASS ALONE. `reasons` carries the lower
// layers' stable codes for an operator to read; no status decision anywhere
// consults it. That contract is unchanged by this file and is now enforced
// mechanically rather than by inspection.

import type {
  PresentationReviewResult,
  ReviewFailureClass,
  ReviewRecorded,
} from './presentation-review-service';

// ── the route's own failure label ───────────────────────────────────────────

/**
 * The one failure the adapter reports that the service cannot.
 *
 * Deliberately NOT a `ReviewFailureClass`: reusing a service class would
 * mislabel an unanticipated adapter fault as a semantic review outcome. A
 * consumer switching exhaustively over the service union therefore sees this
 * fall to its default branch, which is the correct reading.
 *
 * An unparseable request body does NOT get its own label. It reuses the
 * service's `request_invalid` class so a caller sees one closed vocabulary, and
 * is still unambiguous because `malformed_json_body` is a reason code the
 * service never emits.
 */
export const ROUTE_ONLY_FAILURE = 'unexpected_error' as const;
export type RouteOnlyFailureClass = typeof ROUTE_ONLY_FAILURE;

/** Every failure class that can appear on the wire. */
export type PresentationReviewHttpFailureClass = ReviewFailureClass | RouteOnlyFailureClass;

/** Bounded refusal body. Three keys, no detail, no prose, ever. */
export interface PresentationReviewHttpRefusal {
  ok: false;
  failure: PresentationReviewHttpFailureClass;
  reasons: readonly string[];
}

/**
 * The complete wire union for POST /api/internal/presentation-review.
 *
 * A success is the service's own `ReviewRecorded`, returned verbatim. Note that
 * `PresentationReviewResult` is referenced here only to keep this module
 * provably in step with the service: `PresentationReviewHttpResponse` must be a
 * strict widening of it, which the compile-time check below asserts.
 */
export type PresentationReviewHttpResponse = ReviewRecorded | PresentationReviewHttpRefusal;

/** Compile-time proof that every service result is a valid HTTP response. */
type _ServiceResultIsRepresentable =
  PresentationReviewResult extends PresentationReviewHttpResponse ? true : never;
const _serviceResultIsRepresentable: _ServiceResultIsRepresentable = true;
void _serviceResultIsRepresentable;

// ── classification ──────────────────────────────────────────────────────────

/**
 * Fail-closed status for a class this map does not know.
 *
 * Unreachable while the map stays exhaustive over `ReviewFailureClass`, which
 * `Record` enforces at compile time. It exists because the alternative default
 * is far worse: an unmapped class previously produced `status: undefined`,
 * which the framework serialises as 200 — a refusal presented as a success.
 */
export const UNMAPPED_FAILURE_STATUS = 500;

/**
 * Service failure classes whose cause is the SERVER, never the caller.
 *
 * Each of these means the stored material, not the request, is the problem:
 *
 *   rederivation_failed      the stored QualificationInput cannot be
 *                            reconstructed or re-derived — version drift, a
 *                            payload whose content hash no longer matches, a
 *                            reconstruction refusal, or a pure layer throwing
 *                            on stored input
 *   invalid_packet_identity  the view adapter or the packet hasher threw on
 *                            data this server itself just re-derived
 *   history_failed           a persisted decision row cannot be read as a
 *                            decision
 *   server_misconfiguration  a required store is not configured here
 *   persistence_failed       this layer handed the database a payload it
 *                            should never have built
 *   upstream_failure         a dependency failed
 *
 * No request can be rewritten to avoid any of them, so none may be reported as
 * a caller error. Exported so the status map can be checked against it rather
 * than trusted.
 */
export const SERVER_SIDE_FAILURE_CLASSES: readonly ReviewFailureClass[] = Object.freeze([
  'rederivation_failed',
  'invalid_packet_identity',
  'history_failed',
  'server_misconfiguration',
  'persistence_failed',
  'upstream_failure',
]);

/**
 * Exhaustive class-to-status map.
 *
 * Typed `Record<ReviewFailureClass, number>` on purpose: if the service ever
 * adds a nineteenth class, this stops compiling instead of silently defaulting
 * a new failure to a status nobody chose.
 */
export const STATUS_BY_FAILURE: Readonly<Record<ReviewFailureClass, number>> = Object.freeze({
  // 400 — the caller sent something this endpoint cannot accept at all.
  request_invalid: 400,

  // 401 / 403 — who is asking, and may they approve.
  unauthenticated: 401,
  forbidden: 403,

  // 404 — the named thing does not exist. Safe to reveal: the caller is already
  // an authenticated operator holding presentation.approve, so existence is not
  // a secret from them.
  scan_not_found: 404,
  opportunity_not_found: 404,

  // 409 — intelligible, but in conflict with server state. binding_mismatch is
  // the stale-review case: the human reviewed an older packet.
  //
  // RESIDUAL, DOCUMENTED: revoke_target_invalid carries eight reason codes,
  // seven of which are caller-correctable. The eighth,
  // `revoke_frozen_status_inconsistent`, is a server invariant breach wearing a
  // caller-facing status. Splitting it HERE would require reading `reasons` to
  // pick a status, which is exactly the coupling this contract forbids. The
  // correct repair is for the service to raise it as its own class, which is a
  // change to frozen code and is not in this tranche's scope.
  binding_mismatch: 409,
  ambiguous_opportunity: 409,
  revoke_target_invalid: 409,
  idempotency_conflict: 409,

  // 422 — well-formed, server healthy, but the decision itself cannot be
  // performed under the current review contract. All three are refusals of the
  // SUBMITTED DECISION, which is the caller's to change.
  decision_invalid: 422,
  approval_not_eligible: 422,
  snapshot_not_derivable: 422,

  // 500 — this server or this deployment is at fault, not the caller. The three
  // re-derivation and history classes are here, not in the 4xx range: a stored
  // payload whose hash no longer matches what it should, or a decision row that
  // will not parse, is an integrity failure, and reporting it as a client
  // semantic error hides it from any alerting that watches 5xx.
  rederivation_failed: 500,
  invalid_packet_identity: 500,
  history_failed: 500,
  server_misconfiguration: 500,
  persistence_failed: 500,

  // 502 — a dependency failed: token verification, the capability store, the
  // history read, or the write RPC, including an unrecognised RPC outcome.
  upstream_failure: 502,
});

/**
 * Status for a wire failure class, failing closed on anything unmapped.
 *
 * Kept as a function rather than a bare index so the fallback is one reachable,
 * directly testable branch instead of an implicit framework default. The cast
 * is the point: it models the runtime possibility the type system rules out.
 */
export function httpStatusForFailure(failure: PresentationReviewHttpFailureClass): number {
  const mapped = (STATUS_BY_FAILURE as Readonly<Record<string, number | undefined>>)[failure];
  return mapped ?? UNMAPPED_FAILURE_STATUS;
}

// ── the two adapter-authored bodies ─────────────────────────────────────────

/** Returned when the request body is not JSON. The service is never reached. */
export const MALFORMED_JSON_BODY: PresentationReviewHttpRefusal = Object.freeze({
  ok: false as const,
  failure: 'request_invalid' as const,
  reasons: Object.freeze(['malformed_json_body']),
});

/** Returned when something the adapter did not anticipate was thrown. */
export const UNEXPECTED_ERROR_BODY: PresentationReviewHttpRefusal = Object.freeze({
  ok: false as const,
  failure: ROUTE_ONLY_FAILURE,
  reasons: Object.freeze([]),
});
