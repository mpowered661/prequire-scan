// Phase 2b-C4 — the HTTP adapter for the authenticated review-packets read.
//
// THIS ROUTE DECIDES NOTHING. It reads one query parameter, hands it and the
// Authorization header to the read service, and maps that service's bounded
// result class to a status code. Authority, re-derivation, packet identity,
// eligibility and status derivation all belong to server-owned services and are
// deliberately NOT restated here.
//
// ONLY A SCAN ID IS ACCEPTED, AND ONLY ONE. Any other query parameter is
// refused by name rather than ignored, so a caller cannot smuggle an
// opportunity key, a binding, a status or a reviewer identity past the edge and
// hope some layer reads it. A repeated scanId is refused too: taking the first
// or the last would be a silent choice between two caller assertions.
//
// NO IDENTITY IS ESTABLISHED HERE. The header is forwarded verbatim.
// requirePresentationApprove, inside the read service, remains the only
// authority. This route never parses a bearer token, never calls auth.getUser,
// never reads operator_capabilities, and never touches a database.
//
// NOT CACHED. Route Handlers are uncached by default in this version, and this
// file exports no route config, so nothing opts it in. That matters: the
// response is per-reviewer authorized data derived at request time, and a
// shared cache entry would be a disclosure. The handler also reads the request
// headers, which keeps it request-time regardless.

import { NextResponse, type NextRequest } from 'next/server';
import { loadReviewPacketsForScan } from '@/lib/human-review-server/review-packets-read';
import {
  READ_UNEXPECTED_ERROR_BODY,
  packetsReadHttpStatus,
  type PacketsReadHttpRefusal,
} from '@/lib/human-review-server/review-packets-read-http';

const SCAN_ID = 'scanId';

const refuse = (reason: string): PacketsReadHttpRefusal =>
  ({ ok: false, failure: 'request_invalid', reasons: [reason] });

/**
 * GET only. The App Router exposes just the methods a module exports, so any
 * other verb already returns 405 and no method machinery is added here.
 */
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;

  // Named, not ignored. The caller learns the parameter was refused.
  const unexpected = [...params.keys()].filter(k => k !== SCAN_ID).sort();
  if (unexpected.length > 0) {
    return NextResponse.json(
      { ok: false as const, failure: 'request_invalid' as const,
        reasons: ['forbidden_query_parameter', ...unexpected.map(k => `forbidden:${k}`)] },
      { status: 400 });
  }

  const supplied = params.getAll(SCAN_ID);
  if (supplied.length > 1) return NextResponse.json(refuse('scanId_repeated'), { status: 400 });

  try {
    // Header forwarded verbatim. The value is passed as the service's `unknown`
    // parameter, so shape validation stays inside its trust boundary.
    const result = await loadReviewPacketsForScan(
      req.headers.get('authorization'),
      supplied.length === 1 ? supplied[0] : undefined,
    );

    if (result.ok) {
      // Returned exactly as the service produced it. No field is added,
      // renamed or reinterpreted, so nothing here can imply an action was
      // taken or that anything is authorized to be sent.
      return NextResponse.json(result, { status: 200 });
    }

    // Class only. packetsReadHttpStatus fails closed to 500 for anything it
    // does not know, so a class that somehow escaped the map can never be
    // served as a 200 success.
    return NextResponse.json(result, { status: packetsReadHttpStatus(result.failure) });
  } catch {
    // The HTTP containment boundary. Whatever was thrown is deliberately not
    // read: no message, no stack, no cause, no database text. Nothing is logged
    // either, because the value could carry a token or a connection string.
    return NextResponse.json(READ_UNEXPECTED_ERROR_BODY, { status: 500 });
  }
}
