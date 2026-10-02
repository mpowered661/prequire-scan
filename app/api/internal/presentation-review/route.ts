// Phase 2b-C3/C4 — the HTTP adapter for a human presentation review.
//
// THIS ROUTE DECIDES NOTHING. It parses JSON once, hands the Authorization
// header and the raw body to the accepted Phase 2b-C2 service, and maps that
// service's bounded result class to a status code. Every contract — forbidden
// fields, UUIDv4, decision types, binding, rejection vocabulary, REVOKE target
// rules — belongs to C2, and is deliberately NOT restated here. A second copy
// would be a second thing to keep in sync, and the weaker copy would win.
//
// THE CLASSIFICATION ITSELF now lives in ./../../../../lib/human-review-server/
// presentation-review-http.ts, so the wire contract is a declared type a
// consumer can import rather than a shape only this file knows. Status is still
// selected by failure CLASS alone; `reasons` is never read here.
//
// THE BODY IS PASSED AS `unknown`, ON PURPOSE. C2's entry point accepts
// `unknown` so that forbidden-field rejection lives inside its trust boundary.
// Casting the body to a typed request here would move that boundary into this
// file and let one `as` defeat it. So the body is neither narrowed, filtered,
// sanitised nor reshaped before the call.
//
// NO IDENTITY IS ESTABLISHED HERE. The header is forwarded verbatim.
// requirePresentationApprove, inside C2, remains the only authority. This route
// never parses a bearer token, never calls auth.getUser, never reads
// operator_capabilities, and never touches a database or an internal shared
// secret. SCAN_INTERNAL_TOKEN and STUDY_MODE_TOKEN gate other, unrelated
// endpoints and are not reviewer authority; neither appears here.
//
// APPROVE_PRESENTATION still authorizes only that one evidence-bound
// proposition for governed external presentation. It authorizes no delivery and
// no execution: nothing is sent, published, remediated or verified by this
// route, and no response field may be read as permission to act.

import { NextResponse, type NextRequest } from 'next/server';
import {
  MALFORMED_JSON_BODY,
  UNEXPECTED_ERROR_BODY,
  httpStatusForFailure,
} from '@/lib/human-review-server/presentation-review-http';
import { reviewPresentation } from '@/lib/human-review-server/presentation-review-service';

/**
 * POST only. The App Router exposes just the methods a module exports, so any
 * other verb already returns 405 and no method machinery is added here.
 */
export async function POST(req: NextRequest) {
  // Parsed once, before C2 is reached, and refused without echoing the parser's
  // own message — which can quote the offending bytes.
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(MALFORMED_JSON_BODY, { status: 400 });
  }

  try {
    // Header forwarded verbatim, body forwarded unnarrowed.
    const result = await reviewPresentation(req.headers.get('authorization'), body);

    if (result.ok) {
      // Returned exactly as C2 produced it. No field is added, renamed or
      // reinterpreted, so nothing here can imply an action was taken.
      return NextResponse.json(result, { status: 200 });
    }

    // Class only. httpStatusForFailure fails closed to 500 for anything it does
    // not know, so a class that somehow escaped the map can never be served as
    // a 200 success.
    return NextResponse.json(result, { status: httpStatusForFailure(result.failure) });
  } catch {
    // The HTTP containment boundary. Whatever was thrown is deliberately not
    // read: no message, no stack, no cause, no database text. Nothing is logged
    // either, because the value could carry a token or a connection string.
    return NextResponse.json(UNEXPECTED_ERROR_BODY, { status: 500 });
  }
}
