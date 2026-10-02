// Phase 2b-C4 — read route adapter tests.
//
// The read service is mocked here on purpose: this file tests the ADAPTER, so
// it must be able to drive every result class deterministically. The service's
// own behaviour is covered by its 36 tests, and the handoff itself is asserted
// here byte-for-byte.
import { readFileSync, readdirSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

import {
  READ_STATUS_BY_FAILURE,
  packetsReadHttpStatus,
  type PacketsReadHttpResponse,
} from '@/lib/human-review-server/review-packets-read-http';

const { readMock } = vi.hoisted(() => ({ readMock: vi.fn() }));
vi.mock('@/lib/human-review-server/review-packets-read', () => ({
  loadReviewPacketsForScan: readMock,
}));

import { GET } from './route';

const SERVICE_SRC = new URL(
  '../../../../lib/human-review-server/review-packets-read.ts', import.meta.url);
const HTTP_SRC = new URL(
  '../../../../lib/human-review-server/review-packets-read-http.ts', import.meta.url);

/** Every read failure class, read from the service source as a loud cross-check. */
const FAILURE_CLASSES: string[] = (() => {
  const src = readFileSync(SERVICE_SRC, 'utf8');
  const block = /export type PacketsReadFailureClass =([\s\S]*?);/.exec(src)![1];
  return [...block.matchAll(/'([A-Za-z0-9_]+)'/g)].map(m => m[1]);
})();

const SCAN = '3f7a1c42-9b0e-4d6a-8c21-5e9f0a1b2c3d';
const BASE = 'http://localhost/api/internal/review-packets';

function makeRequest(query: string, header: string | null = 'Bearer tok'): NextRequest {
  return {
    nextUrl: new URL(BASE + query),
    headers: { get: (k: string) => (k.toLowerCase() === 'authorization' ? header : null) },
  } as unknown as NextRequest;
}

const OK = Object.freeze({
  ok: true, scanId: SCAN, hraVersion: 'hra-0.1.2',
  packets: [Object.freeze({
    opportunityKey: 'ok-1',
    evidenceFingerprint: 'ef-1',
    claimHash: 'ch-1',
    reviewPacketHash: 'cb4bfaa08dae48871f7b8e90a6973aef',
    displayProse: 'prose',
    canonicalClaim: {}, demonstration: {}, evidenceRefs: [], gateTrace: [],
    qualificationStatus: 'QUALIFIED', presentationPermission: 'PRESENTABLE',
    presentationMode: 'STATEMENT_WITH_DEMONSTRATION', demonstrabilityStatus: 'DEMONSTRABLE',
    meetsScoutEvidenceRequirements: true, temporalFrame: 'CURRENT_STATE', observedAt: null,
    reviewContractVersion: 'or-0.1', qualificationVersion: 'oq-0.1.1',
    eligibility: { outcome: 'ELIGIBLE_FOR_HUMAN_APPROVAL', blockingReasons: [], impliesApproval: false },
    decisionStatus: { status: 'UNREVIEWED', decisionId: null, reason: 'none', consideredDecisionIds: [] },
  })],
});

/** Executable code only, with comments and nothing else stripped. */
function executableCode(url: URL): string {
  return readFileSync(url, 'utf8')
    .replace(/[/][*][\s\S]*?[*][/]/g, ' ')
    .split('\n')
    .filter(l => { const t = l.trim(); return !(t.startsWith('//') || t.startsWith('*')); })
    .join('\n');
}

beforeEach(() => { readMock.mockReset(); });

describe('GET /api/internal/review-packets — handoff', () => {
  it('1 the Authorization header is forwarded byte-for-byte, never parsed', async () => {
    readMock.mockResolvedValue(OK);
    const header = 'Bearer   eyJhbGciOiJIUzI1NiJ9.PAYLOAD.sig  ';
    await GET(makeRequest(`?scanId=${SCAN}`, header));
    expect(readMock).toHaveBeenCalledTimes(1);
    expect(readMock.mock.calls[0][0], 'forwarded verbatim').toBe(header);
  });

  it('2 a missing Authorization header is forwarded as null', async () => {
    readMock.mockResolvedValue(OK);
    await GET(makeRequest(`?scanId=${SCAN}`, null));
    expect(readMock.mock.calls[0][0]).toBeNull();
  });

  it('3 the scanId is forwarded verbatim, unvalidated by the route', async () => {
    readMock.mockResolvedValue({ ok: false, failure: 'request_invalid', reasons: ['scanId_malformed'] });
    await GET(makeRequest('?scanId=not-a-uuid'));
    expect(readMock.mock.calls[0][1], 'shape validation belongs to the service').toBe('not-a-uuid');
  });

  it('4 an absent scanId is forwarded as undefined, so the service refuses it', async () => {
    readMock.mockResolvedValue({ ok: false, failure: 'request_invalid', reasons: ['scanId_missing'] });
    const res = await GET(makeRequest(''));
    expect(readMock.mock.calls[0][1]).toBeUndefined();
    expect(res.status).toBe(400);
  });

  it('5 the service is called exactly once, with exactly two arguments', async () => {
    readMock.mockResolvedValue(OK);
    await GET(makeRequest(`?scanId=${SCAN}`));
    expect(readMock).toHaveBeenCalledTimes(1);
    expect(readMock.mock.calls[0]).toHaveLength(2);
  });
});

describe('query parameter containment', () => {
  it('6 any parameter other than scanId is refused BY NAME, before the service', async () => {
    const res = await GET(makeRequest(`?scanId=${SCAN}&reviewerId=attacker`));
    expect(res.status).toBe(400);
    expect(readMock, 'service must not be reached').not.toHaveBeenCalled();
    expect(await res.json()).toEqual({
      ok: false, failure: 'request_invalid',
      reasons: ['forbidden_query_parameter', 'forbidden:reviewerId'],
    });
  });

  it('7 smuggled binding, status and identity parameters are all refused', async () => {
    for (const k of ['opportunityKey', 'reviewPacketHash', 'claimHash', 'evidenceFingerprint',
      'status', 'approved', 'reviewerId', 'capability', 'userId', 'token']) {
      readMock.mockReset();
      const res = await GET(makeRequest(`?scanId=${SCAN}&${k}=x`));
      expect(res.status, k).toBe(400);
      expect(readMock, k).not.toHaveBeenCalled();
      expect((await res.json()).reasons, k).toContain(`forbidden:${k}`);
    }
  });

  it('8 a repeated scanId is refused rather than silently resolved', async () => {
    const res = await GET(makeRequest(`?scanId=${SCAN}&scanId=11111111-2222-4333-8444-555555555551`));
    expect(res.status).toBe(400);
    expect(readMock).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({
      ok: false, failure: 'request_invalid', reasons: ['scanId_repeated'],
    });
  });
});

describe('success response', () => {
  it('9 a successful read returns 200 with the service payload unchanged', async () => {
    readMock.mockResolvedValue(OK);
    const res = await GET(makeRequest(`?scanId=${SCAN}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(OK);
  });

  it('10 the success body is not embellished, and implies no action', async () => {
    readMock.mockResolvedValue(OK);
    const body = await (await GET(makeRequest(`?scanId=${SCAN}`))).json();
    expect(Object.keys(body).sort()).toEqual(['hraVersion', 'ok', 'packets', 'scanId']);
    const json = JSON.stringify(body);
    for (const f of ['"sent"', '"emailed"', '"published"', '"authorizedForOutreach"',
      '"approved"', '"verified"', '"remediated"', '"delivered"', '"businessImpact"']) {
      expect(json, f).not.toContain(f);
    }
  });

  it('11 a read reports status but never permission to act', async () => {
    readMock.mockResolvedValue(OK);
    const body = await (await GET(makeRequest(`?scanId=${SCAN}`))).json();
    expect(body.packets[0].decisionStatus.status).toBe('UNREVIEWED');
    expect(body.packets[0].eligibility.impliesApproval).toBe(false);
  });
});

describe('failure class to HTTP status — exhaustive', () => {
  const EXPECTED: Record<string, number> = {
    request_invalid: 400,
    unauthenticated: 401,
    forbidden: 403,
    scan_not_found: 404,
    rederivation_failed: 500,
    invalid_packet_identity: 500,
    history_failed: 500,
    server_misconfiguration: 500,
    upstream_failure: 502,
  };

  it('12 every class the service declares has an expectation here', () => {
    expect(FAILURE_CLASSES.length).toBe(9);
    expect(Object.keys(EXPECTED).sort()).toEqual([...FAILURE_CLASSES].sort());
    expect(Object.keys(READ_STATUS_BY_FAILURE).sort()).toEqual([...FAILURE_CLASSES].sort());
  });

  it('13 each class maps to its status, by class alone', async () => {
    for (const [failure, status] of Object.entries(EXPECTED)) {
      readMock.mockReset();
      readMock.mockResolvedValue({ ok: false, failure, reasons: ['a_stable_code'] });
      const res = await GET(makeRequest(`?scanId=${SCAN}`));
      expect(res.status, failure).toBe(status);
      expect(await res.json(), failure).toEqual({ ok: false, failure, reasons: ['a_stable_code'] });
    }
  });

  it('14 server-side integrity failures are 5xx, never 4xx', async () => {
    for (const failure of ['rederivation_failed', 'invalid_packet_identity', 'history_failed']) {
      readMock.mockReset();
      readMock.mockResolvedValue({ ok: false, failure, reasons: ['input_hash_mismatch'] });
      const res = await GET(makeRequest(`?scanId=${SCAN}`));
      expect(res.status, failure).toBe(500);
      expect((await res.json()).reasons, failure).toEqual(['input_hash_mismatch']);
    }
  });

  it('15 for EVERY class, status is invariant across every reason vector', async () => {
    const vectors: string[][] = [
      [], ['token_rejected'], ['capability_absent'], ['input_hash_mismatch'],
      ['500'], ['401'], ['418'], ['a', 'b'],
    ];
    for (const failure of FAILURE_CLASSES) {
      const expected = READ_STATUS_BY_FAILURE[failure as keyof typeof READ_STATUS_BY_FAILURE];
      for (const reasons of vectors) {
        readMock.mockReset();
        readMock.mockResolvedValue({ ok: false, failure, reasons });
        const res = await GET(makeRequest(`?scanId=${SCAN}`));
        expect(res.status, `${failure} / ${JSON.stringify(reasons)}`).toBe(expected);
      }
    }
  });

  it('16 an unmapped class falls closed to 500, preserving the refusal body', async () => {
    readMock.mockResolvedValue({ ok: false, failure: 'totally_unknown_class', reasons: ['c'] });
    const res = await GET(makeRequest(`?scanId=${SCAN}`));
    expect(res.status, 'must not be 200').toBe(500);
    expect(await res.json()).toEqual({ ok: false, failure: 'totally_unknown_class', reasons: ['c'] });
    expect(packetsReadHttpStatus('totally_unknown_class' as never)).toBe(500);
  });
});

describe('containment and detail leak', () => {
  const POISON = 'PGPASSWORD=s3cr3t eyJhbGciOiJIUzI1NiJ9.SERVICE_ROLE 42P01 relation "review_decisions"';

  it('17 a thrown service exception becomes a generic bounded 500', async () => {
    readMock.mockRejectedValue(new Error(POISON));
    const res = await GET(makeRequest(`?scanId=${SCAN}`));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ ok: false, failure: 'unexpected_error', reasons: [] });
    for (const frag of ['PGPASSWORD', 's3cr3t', 'eyJhbGci', 'SERVICE_ROLE', '42P01',
      'review_decisions', 'Error', 'stack']) {
      expect(JSON.stringify(body), frag).not.toContain(frag);
    }
  });

  it('18 non-Error throws are contained identically', async () => {
    for (const thrown of [POISON, { detail: POISON }, 42, null, undefined]) {
      readMock.mockReset();
      readMock.mockImplementation(() => { throw thrown; });
      const res = await GET(makeRequest(`?scanId=${SCAN}`));
      expect(res.status, String(thrown)).toBe(500);
      expect(JSON.stringify(await res.json())).not.toContain('s3cr3t');
    }
  });

  it('19 the Authorization value is never echoed into any response', async () => {
    const header = 'Bearer SUPER-SECRET-TOKEN-VALUE';
    readMock.mockResolvedValue(OK);
    expect(JSON.stringify(await (await GET(makeRequest(`?scanId=${SCAN}`, header))).json()))
      .not.toContain('SUPER-SECRET');
    readMock.mockReset();
    readMock.mockResolvedValue({ ok: false, failure: 'unauthenticated', reasons: ['token_rejected'] });
    expect(JSON.stringify(await (await GET(makeRequest(`?scanId=${SCAN}`, header))).json()))
      .not.toContain('SUPER-SECRET');
    readMock.mockReset();
    readMock.mockRejectedValue(new Error(header));
    expect(JSON.stringify(await (await GET(makeRequest(`?scanId=${SCAN}`, header))).json()))
      .not.toContain('SUPER-SECRET');
  });

  it('20 a forbidden-parameter refusal does not echo the parameter VALUE', async () => {
    const res = await GET(makeRequest(`?scanId=${SCAN}&token=SUPER-SECRET-VALUE`));
    const json = JSON.stringify(await res.json());
    expect(json).toContain('forbidden:token');
    expect(json, 'the name is named, the value is not').not.toContain('SUPER-SECRET-VALUE');
  });
});

describe('structural boundary', () => {
  const ROUTE = new URL('./route.ts', import.meta.url);

  it('21 the route establishes no identity and touches no data layer', () => {
    const code = executableCode(ROUTE);
    for (const forbidden of [
      'auth.getUser', 'getUser(', 'operator_capabilities',
      'TrustedReviewerIdentity', 'requirePresentationApprove',
      'SUPABASE_SERVICE_ROLE_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY',
      'SCAN_INTERNAL_TOKEN', 'STUDY_MODE_TOKEN', 'process.env',
      'createClient', '@supabase', '.rpc(', '.from(',
      '.insert(', '.update(', '.upsert(', '.delete(',
      'review_decisions', 'presentation_snapshots', 'qualification_inputs',
    ]) {
      expect(code, forbidden).not.toContain(forbidden);
    }
  });

  it('22 the route re-derives nothing and derives no status of its own', () => {
    const code = executableCode(ROUTE);
    for (const forbidden of ['deriveReviewPacketsFromStoredQualificationInput',
      'toReviewPacketView', 'reviewPacketHash', 'deriveDecisionStatus',
      'deriveApprovalEligibility', 'loadDecisionsForOpportunity']) {
      expect(code, forbidden).not.toContain(forbidden);
    }
  });

  it('23 it performs no downstream business action', () => {
    const code = executableCode(ROUTE);
    for (const forbidden of ['sendMail', 'sendEmail', 'outreach', 'publish(', 'remediate',
      'heygen', 'HeyGen', 'blotato', 'Blotato', 'fetch(', 'webhook']) {
      expect(code, forbidden).not.toContain(forbidden);
    }
  });

  it('24 it imports exactly next/server, the read service and the HTTP contract', () => {
    const raw = readFileSync(ROUTE, 'utf8');
    const specs = [...raw.matchAll(/from '([^']+)'/g)].map(m => m[1]).sort();
    expect(specs).toEqual([
      '@/lib/human-review-server/review-packets-read',
      '@/lib/human-review-server/review-packets-read-http',
      'next/server',
    ]);
  });

  it('25 only GET is exported, nothing is logged, and no caching is opted into', () => {
    const code = executableCode(ROUTE);
    const verbs = [...code.matchAll(/export async function ([A-Z]+)/g)].map(m => m[1]);
    expect(verbs).toEqual(['GET']);
    for (const forbidden of ['console.', 'process.stdout', 'process.stderr',
      'force-static', 'revalidate', 'fetchCache']) {
      expect(code, forbidden).not.toContain(forbidden);
    }
  });

  it('26 status selection never reads the reasons array', () => {
    for (const url of [ROUTE, HTTP_SRC]) {
      const code = executableCode(url);
      expect(code, `${url.pathname} must not read result.reasons`).not.toContain('result.reasons');
    }
    const code = executableCode(ROUTE);
    const reads = [...code.matchAll(/result\.([A-Za-z_]+)/g)].map(m => m[1]);
    expect([...new Set(reads)].sort()).toEqual(['failure', 'ok']);
  });

  it('27 the status map is exhaustive over the service union at the type level', () => {
    const contract = executableCode(HTTP_SRC);
    expect(contract).toContain('Record<PacketsReadFailureClass, number>');
    for (const cls of FAILURE_CLASSES) expect(contract, cls).toContain(cls + ':');
    expect(executableCode(ROUTE)).toContain('packetsReadHttpStatus(result.failure)');
  });

  it('28 there is exactly one review-packets route, and no UI in its folder', () => {
    const files = readdirSync(new URL('./', import.meta.url)).sort();
    expect(files.filter(f => f === 'route.ts')).toEqual(['route.ts']);
    expect(files.some(f => f.endsWith('.tsx'))).toBe(false);
  });

  it('29 the contract module has no runtime import of the service', () => {
    const raw = readFileSync(HTTP_SRC, 'utf8');
    const valueImports = [...raw.matchAll(/^import (?!type )[^\n]*from '([^']+)'/gm)].map(m => m[1]);
    expect(valueImports).toEqual(['./presentation-review-http']);
  });

  it('30 a success and every refusal shape satisfy the declared response type', () => {
    const success: PacketsReadHttpResponse = {
      ok: true, scanId: SCAN, hraVersion: 'hra-0.1.2', packets: [],
    };
    const serviceRefusal: PacketsReadHttpResponse = {
      ok: false, failure: 'scan_not_found', reasons: ['not_found'],
    };
    const routeRefusal: PacketsReadHttpResponse = {
      ok: false, failure: 'unexpected_error', reasons: [],
    };
    for (const r of [success, serviceRefusal, routeRefusal]) expect(typeof r.ok).toBe('boolean');
  });
});
