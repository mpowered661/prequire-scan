// Phase 2b-C4 — the declared HTTP contract for the review-packets read route.
//
// Same shape and same reasoning as ./presentation-review-http.ts: the wire
// union is wider than the service's own, because the adapter can refuse for
// reasons the service never sees. Declaring it here means a future reviewer
// interface imports a type instead of guessing one.
//
// Every import is `import type` except the shared route-only failure label, and
// that module has no runtime dependencies of its own, so this file is safe to
// import from a client bundle.
//
// A SUCCESSFUL READ IS NOT AN AUTHORIZATION. It reports what a reviewer may be
// ASKED about and what has already been decided. It authorizes no presentation,
// no delivery and no execution.

import { ROUTE_ONLY_FAILURE, UNMAPPED_FAILURE_STATUS, type RouteOnlyFailureClass } from './presentation-review-http';
import type {
  PacketsReadFailureClass,
  PacketsReadResult,
  PacketsReadSucceeded,
} from './review-packets-read';

/** Every failure class that can appear on the wire for the read route. */
export type PacketsReadHttpFailureClass = PacketsReadFailureClass | RouteOnlyFailureClass;

/** Bounded refusal body. Three keys, no detail, no prose, ever. */
export interface PacketsReadHttpRefusal {
  ok: false;
  failure: PacketsReadHttpFailureClass;
  reasons: readonly string[];
}

/** The complete wire union for GET /api/internal/review-packets. */
export type PacketsReadHttpResponse = PacketsReadSucceeded | PacketsReadHttpRefusal;

/** Compile-time proof that every service result is a valid HTTP response. */
type _ReadResultIsRepresentable =
  PacketsReadResult extends PacketsReadHttpResponse ? true : never;
const _readResultIsRepresentable: _ReadResultIsRepresentable = true;
void _readResultIsRepresentable;

/**
 * Exhaustive class-to-status map.
 *
 * The three integrity classes are 5xx for the same reason as on the write path:
 * a stored payload whose content hash no longer matches, or a decision row that
 * will not parse, is this server's problem and must be visible to anything that
 * watches 5xx. No request can be rewritten to avoid them.
 */
export const READ_STATUS_BY_FAILURE: Readonly<Record<PacketsReadFailureClass, number>> = Object.freeze({
  request_invalid: 400,
  unauthenticated: 401,
  forbidden: 403,
  scan_not_found: 404,
  rederivation_failed: 500,
  invalid_packet_identity: 500,
  history_failed: 500,
  server_misconfiguration: 500,
  upstream_failure: 502,
});

/** Status for a wire failure class, failing closed on anything unmapped. */
export function packetsReadHttpStatus(failure: PacketsReadHttpFailureClass): number {
  const mapped = (READ_STATUS_BY_FAILURE as Readonly<Record<string, number | undefined>>)[failure];
  return mapped ?? UNMAPPED_FAILURE_STATUS;
}

/** Returned when something the adapter did not anticipate was thrown. */
export const READ_UNEXPECTED_ERROR_BODY: PacketsReadHttpRefusal = Object.freeze({
  ok: false as const,
  failure: ROUTE_ONLY_FAILURE,
  reasons: Object.freeze([]),
});
