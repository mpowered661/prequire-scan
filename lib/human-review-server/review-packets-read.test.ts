// Phase 2b-C4 — authenticated review-packets read.
//
// THREE OF THE FOUR LAYERS ARE REAL, exactly as in the C2 suite. capability.ts
// (with trusted-reviewer.ts) and review-history.ts are the accepted modules,
// driven through their own test seams with stubbed Supabase clients, so the real
// auth composition and the real decision hydrator are exercised. Only the
// bridge is mocked: its store.ts builds a client at module load and exposes no
// seam.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rederiveMock = vi.fn();
vi.mock('../qualification-input-bridge/rederive', () => ({
  deriveReviewPacketsFromStoredQualificationInput: (scanId: string) => rederiveMock(scanId),
}));

import { reviewPacketHash, reviewedProseHash } from '../human-review/packet-hash';
import { qualify } from '../opportunity-qualification/qualify';
import type { QualificationInput } from '../opportunity-qualification/types';
import { deriveReview, type QualificationResultView } from '../opportunity-review/review-packet';
import { UNSAFE_setCapabilityClientForTests } from './capability';
import { toReviewPacketView } from './packet-view';
import { loadReviewPacketsForScan, type PacketsReadResult } from './review-packets-read';
import { UNSAFE_setHistoryClientForTests } from './review-history';
import { UNSAFE_setAuthClientForTests } from './trusted-reviewer';

// ── real fixture packets ────────────────────────────────────────────────────

const FIXTURE = JSON.parse(readFileSync(
  new URL('../opportunity-qualification/__fixtures__/michael-pilot.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;
function fixtureInput(): QualificationInput {
  const { _provenance, ...rest } = FIXTURE;
  void _provenance;
  return JSON.parse(JSON.stringify(rest)) as QualificationInput;
}

const SCAN = '3f7a1c42-9b0e-4d6a-8c21-5e9f0a1b2c3d';
const USER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const INPUT_HASH = 'a'.repeat(64);

const review = deriveReview(qualify(fixtureInput()) as unknown as QualificationResultView);
/**
 * The fixture's scanId is the legacy string 'michael-pilot-001' but scan_id is
 * a uuid column, so it is re-stamped. This changes no hash: the view's own
 * scanId is not one of the thirteen PACKET_HASH_INPUTS.
 */
const packets = review.packets.map(p => ({ ...p, scanId: SCAN }));
const reviewForScan = { ...review, packets };

const aboutPacket = packets.find(p => p.subject === 'https://michaelhingson.com/about/')!;
const ABOUT = toReviewPacketView(aboutPacket);
const ABOUT_HASH = reviewPacketHash(ABOUT);
const ABOUT_PROSE = reviewedProseHash(ABOUT.displayProse);

// ── stubs driving the real layers ───────────────────────────────────────────

let authCalls = 0;
let capabilityCalls = 0;
let historyCalls: string[] = [];

function setAuth(opts: { user?: string | null; error?: unknown; throws?: boolean } = {}) {
  UNSAFE_setAuthClientForTests({
    auth: {
      getUser: async () => {
        authCalls += 1;
        if (opts.throws) throw new Error('transport');
        if (opts.error) return { data: null, error: opts.error };
        const u = opts.user === undefined ? USER : opts.user;
        return { data: { user: u === null ? null : { id: u } }, error: null };
      },
    },
  } as never);
}

function setCapability(row: Record<string, unknown> | null, error?: { code: string }) {
  UNSAFE_setCapabilityClientForTests({
    from() {
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = () => b;
      b.maybeSingle = async () => {
        capabilityCalls += 1;
        return { data: row, error: error ?? null };
      };
      return b;
    },
  } as never);
}

function setHistory(rowsFor: (key: string) => unknown, error?: { message: string }) {
  UNSAFE_setHistoryClientForTests({
    from() {
      const b: Record<string, unknown> = {};
      let key = '';
      b.select = () => b;
      b.eq = (_c: string, v: string) => { key = v; historyCalls.push(v); return b; };
      b.order = () => b;
      b.then = (res: (v: unknown) => unknown) =>
        Promise.resolve({ data: error ? null : rowsFor(key), error: error ?? null }).then(res);
      return b;
    },
  });
}

/** A persisted row shaped as review_decisions returns it, bound to /about/. */
function historyRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    review_decision_id: '11111111-2222-4333-8444-555555555551',
    request_id: 'older-request',
    decision_type: 'APPROVE_PRESENTATION',
    reviewer_user_id: USER,
    reviewer_capability: 'presentation.approve',
    opportunity_key: ABOUT.opportunityKey,
    evidence_fingerprint: ABOUT.evidenceFingerprint,
    claim_hash: ABOUT.claimHash,
    review_packet_hash: ABOUT_HASH,
    review_contract_version: ABOUT.reviewContractVersion,
    qualification_version: ABOUT.qualificationVersion,
    hra_version: 'hra-0.1.2',
    presentation_mode: ABOUT.presentationMode,
    demonstrability: ABOUT.demonstrabilityStatus,
    temporal_frame: 'CURRENT_STATE',
    decision_timestamp: '2026-09-30T18:00:00.000Z',
    reviewed_prose_hash: ABOUT_PROSE,
    structured_rejection_reason: null,
    bounded_reviewer_note: null,
    revokes_review_decision_id: null,
    ...over,
  };
}

function authorized() {
  setAuth();
  setCapability({ user_id: USER, capability: 'presentation.approve', revoked_at: null });
}
function rederivable() {
  rederiveMock.mockResolvedValue({ ok: true, input: {}, review: reviewForScan, inputHash: INPUT_HASH });
}
function happyPath(rowsFor: (key: string) => unknown = () => []) {
  authorized();
  rederivable();
  setHistory(rowsFor);
}

beforeEach(() => {
  authCalls = 0; capabilityCalls = 0; historyCalls = [];
  rederiveMock.mockReset();
  UNSAFE_setAuthClientForTests(null);
  UNSAFE_setCapabilityClientForTests(null);
  UNSAFE_setHistoryClientForTests(null);
});

function cls(r: PacketsReadResult): string { return r.ok ? '(ok)' : r.failure; }
function why(r: PacketsReadResult): readonly string[] { return r.ok ? [] : r.reasons; }

// ── 1. request shape, before anything privileged ───────────────────────────

describe('request shape', () => {
  it('1 a missing scanId is refused without authenticating or reading', async () => {
    const r = await loadReviewPacketsForScan('Bearer t', undefined);
    expect(cls(r)).toBe('request_invalid');
    expect(why(r)).toEqual(['scanId_missing']);
    expect(authCalls, 'no authentication attempt').toBe(0);
    expect(rederiveMock, 'no stored data touched').not.toHaveBeenCalled();
  });

  it('2 non-string and empty scanIds are refused the same way', async () => {
    for (const bad of [null, 42, {}, [], true, '']) {
      const r = await loadReviewPacketsForScan('Bearer t', bad);
      expect(cls(r), JSON.stringify(bad)).toBe('request_invalid');
      expect(why(r), JSON.stringify(bad)).toEqual(['scanId_missing']);
    }
    expect(rederiveMock).not.toHaveBeenCalled();
  });

  it('3 a non-uuid scanId is refused as malformed, not looked up', async () => {
    const r = await loadReviewPacketsForScan('Bearer t', 'michael-pilot-001');
    expect(cls(r)).toBe('request_invalid');
    expect(why(r)).toEqual(['scanId_malformed']);
    expect(rederiveMock).not.toHaveBeenCalled();
  });
});

// ── 2. authority precedes every privileged read ────────────────────────────

describe('authority', () => {
  it('4 an absent header is unauthenticated and reads nothing', async () => {
    setAuth(); setCapability(null);
    const r = await loadReviewPacketsForScan(null, SCAN);
    expect(cls(r)).toBe('unauthenticated');
    expect(why(r)).toEqual(['authorization_header_missing']);
    expect(rederiveMock, 'no stored data before authority').not.toHaveBeenCalled();
    expect(historyCalls, 'no privileged history read').toEqual([]);
  });

  it('5 a rejected token is unauthenticated', async () => {
    setAuth({ error: { message: 'bad jwt' } });
    setCapability(null);
    const r = await loadReviewPacketsForScan('Bearer nope', SCAN);
    expect(cls(r)).toBe('unauthenticated');
    expect(why(r)).toEqual(['token_rejected']);
    expect(rederiveMock).not.toHaveBeenCalled();
  });

  it('6 a verified user without the capability is forbidden, not unauthenticated', async () => {
    setAuth(); setCapability(null);
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    expect(cls(r)).toBe('forbidden');
    expect(why(r)).toEqual(['capability_absent']);
    expect(capabilityCalls).toBe(1);
    expect(rederiveMock).not.toHaveBeenCalled();
  });

  it('7 a revoked capability is forbidden', async () => {
    setAuth();
    setCapability({ user_id: USER, capability: 'presentation.approve', revoked_at: '2026-09-01T00:00:00Z' });
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    expect(cls(r)).toBe('forbidden');
    expect(why(r)).toEqual(['capability_revoked']);
    expect(rederiveMock).not.toHaveBeenCalled();
  });

  it('8 an unconfigured auth client is a server misconfiguration, not a refusal of the caller', async () => {
    UNSAFE_setAuthClientForTests(null);
    setCapability(null);
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    expect(cls(r)).toBe('server_misconfiguration');
    expect(why(r)).toEqual(['auth_not_configured']);
  });

  it('9 an unconfigured capability store is a server misconfiguration', async () => {
    setAuth();
    UNSAFE_setCapabilityClientForTests(null);
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    expect(cls(r)).toBe('server_misconfiguration');
    expect(why(r)).toEqual(['capability_store_not_configured']);
  });

  it('10 a capability lookup error is an upstream failure', async () => {
    setAuth();
    setCapability(null, { code: '08006' });
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    expect(cls(r)).toBe('upstream_failure');
    expect(why(r)).toEqual(['capability_lookup_failed']);
  });

  it('11 an auth transport throw is an upstream failure', async () => {
    setAuth({ throws: true });
    setCapability(null);
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    expect(cls(r)).toBe('upstream_failure');
    expect(why(r)).toEqual(['auth_transport_error']);
  });
});

// ── 3. the successful read ─────────────────────────────────────────────────

describe('successful read', () => {
  it('12 returns every re-derived packet for the scan, ordered deterministically', async () => {
    happyPath();
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    expect(cls(r)).toBe('(ok)');
    if (!r.ok) throw new Error('unreachable');
    expect(r.scanId).toBe(SCAN);
    expect(r.hraVersion).toBe('hra-0.1.2');
    expect(r.packets).toHaveLength(7);
    const keys = r.packets.map(p => p.opportunityKey);
    expect(keys, 'sorted by opportunityKey').toEqual([...keys].sort());
  });

  it('13 the scan id is read from the caller once and used verbatim for the lookup', async () => {
    happyPath();
    await loadReviewPacketsForScan('Bearer t', SCAN);
    expect(rederiveMock).toHaveBeenCalledTimes(1);
    expect(rederiveMock.mock.calls[0][0]).toBe(SCAN);
  });

  it('14 reviewPacketHash is RECOMPUTED, matching the accepted calibration', async () => {
    happyPath();
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    if (!r.ok) throw new Error(cls(r));
    const about = r.packets.find(p => p.opportunityKey === ABOUT.opportunityKey)!;
    expect(about.reviewPacketHash).toBe(ABOUT_HASH);
    expect(about.reviewPacketHash).toBe('cb4bfaa08dae48871f7b8e90a6973aef');
  });

  it('15 every packet carries the complete binding tuple the write path requires', async () => {
    happyPath();
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    if (!r.ok) throw new Error(cls(r));
    for (const p of r.packets) {
      for (const field of ['opportunityKey', 'evidenceFingerprint', 'claimHash', 'reviewPacketHash'] as const) {
        expect(typeof p[field], field).toBe('string');
        expect(p[field].length, field).toBeGreaterThan(0);
      }
    }
  });

  it('16 one history read happens per proposition, after authority', async () => {
    happyPath();
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    if (!r.ok) throw new Error(cls(r));
    expect(historyCalls).toHaveLength(7);
    expect([...historyCalls].sort()).toEqual(r.packets.map(p => p.opportunityKey).sort());
  });

  it('17 eligibility is reported, and never implies approval', async () => {
    happyPath();
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    if (!r.ok) throw new Error(cls(r));
    for (const p of r.packets) {
      expect(p.eligibility.impliesApproval, p.opportunityKey).toBe(false);
      expect(['ELIGIBLE_FOR_HUMAN_APPROVAL', 'NOT_ELIGIBLE_FOR_HUMAN_APPROVAL'])
        .toContain(p.eligibility.outcome);
    }
  });
});

// ── 4. derived status comes from immutable decisions ───────────────────────

describe('derived decision status', () => {
  it('18 an empty history derives UNREVIEWED for every packet', async () => {
    happyPath(() => []);
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    if (!r.ok) throw new Error(cls(r));
    for (const p of r.packets) expect(p.decisionStatus.status, p.opportunityKey).toBe('UNREVIEWED');
  });

  it('19 an approving row bound to this exact packet derives APPROVED_CURRENT', async () => {
    happyPath(key => (key === ABOUT.opportunityKey ? [historyRow()] : []));
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    if (!r.ok) throw new Error(cls(r));
    const about = r.packets.find(p => p.opportunityKey === ABOUT.opportunityKey)!;
    expect(about.decisionStatus.status).toBe('APPROVED_CURRENT');
    expect(about.decisionStatus.decisionId).toBe('11111111-2222-4333-8444-555555555551');
    // and it does not bleed into other propositions
    for (const p of r.packets) {
      if (p.opportunityKey !== ABOUT.opportunityKey) {
        expect(p.decisionStatus.status, p.opportunityKey).toBe('UNREVIEWED');
      }
    }
  });

  it('20 a REVOKE of that approval derives REVOKED, never APPROVED_CURRENT', async () => {
    happyPath(key => (key === ABOUT.opportunityKey
      ? [historyRow(), historyRow({
        review_decision_id: '11111111-2222-4333-8444-555555555552',
        decision_type: 'REVOKE',
        decision_timestamp: '2026-10-01T18:00:00.000Z',
        revokes_review_decision_id: '11111111-2222-4333-8444-555555555551',
      })]
      : []));
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    if (!r.ok) throw new Error(cls(r));
    const about = r.packets.find(p => p.opportunityKey === ABOUT.opportunityKey)!;
    expect(about.decisionStatus.status).toBe('REVOKED');
  });

  it('21 a decision bound to a DIFFERENT packet hash is not read as current', async () => {
    happyPath(key => (key === ABOUT.opportunityKey
      ? [historyRow({ review_packet_hash: 'f'.repeat(32) })] : []));
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    if (!r.ok) throw new Error(cls(r));
    const about = r.packets.find(p => p.opportunityKey === ABOUT.opportunityKey)!;
    expect(about.decisionStatus.status).not.toBe('APPROVED_CURRENT');
  });

  it('22 no response field is a stored approval flag', async () => {
    happyPath(key => (key === ABOUT.opportunityKey ? [historyRow()] : []));
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    if (!r.ok) throw new Error(cls(r));
    const json = JSON.stringify(r);
    for (const forbidden of ['"approved"', '"is_approved"', '"isApproved"', '"active"',
      '"current"', '"is_revoked"', '"superseded"', '"sent"', '"published"', '"verified"']) {
      expect(json, forbidden).not.toContain(forbidden);
    }
  });
});

// ── 5. server-side failures are reported as such ───────────────────────────

describe('re-derivation and history failures', () => {
  it('23 an unknown scan is scan_not_found', async () => {
    authorized();
    rederiveMock.mockResolvedValue({ ok: false, failures: [{ code: 'not_found', detail: 'x' }] });
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    expect(cls(r)).toBe('scan_not_found');
  });

  it('24 a stored payload whose hash no longer matches is rederivation_failed', async () => {
    authorized();
    rederiveMock.mockResolvedValue({
      ok: false,
      failures: [{ code: 'input_hash_mismatch', detail: 'stored aaa but reconstructed bbb' }],
    });
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    expect(cls(r)).toBe('rederivation_failed');
    expect(why(r)).toEqual(['input_hash_mismatch']);
    // the diagnostic detail must NOT escape
    expect(JSON.stringify(r)).not.toContain('reconstructed');
  });

  it('25 version drift in the stored row is rederivation_failed, not a caller error', async () => {
    for (const code of ['schema_version_mismatch', 'qualification_version_mismatch',
      'review_refused', 'qualification_refused', 'payload_not_object']) {
      authorized();
      rederiveMock.mockReset();
      rederiveMock.mockResolvedValue({ ok: false, failures: [{ code, detail: 'd' }] });
      const r = await loadReviewPacketsForScan('Bearer t', SCAN);
      expect(cls(r), code).toBe('rederivation_failed');
    }
  });

  it('26 a database error during re-derivation is an upstream failure', async () => {
    authorized();
    rederiveMock.mockResolvedValue({ ok: false, failures: [{ code: 'database_error', detail: '08006' }] });
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    expect(cls(r)).toBe('upstream_failure');
  });

  it('27 a packet whose scanId disagrees with the request is refused', async () => {
    authorized();
    rederiveMock.mockResolvedValue({
      ok: true, input: {}, inputHash: INPUT_HASH,
      review: { ...review, packets: packets.map(p => ({ ...p, scanId: '00000000-0000-4000-8000-000000000000' })) },
    });
    setHistory(() => []);
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    expect(cls(r)).toBe('rederivation_failed');
    expect(why(r)).toEqual(['packet_scan_id_mismatch']);
  });

  it('28 a packet that cannot be hashed is invalid_packet_identity', async () => {
    authorized();
    rederiveMock.mockResolvedValue({
      ok: true, input: {}, inputHash: INPUT_HASH,
      review: { ...review, packets: [{ ...aboutPacket, opportunityKey: 42 as unknown as string }] },
    });
    setHistory(() => []);
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    expect(cls(r)).toBe('invalid_packet_identity');
    expect(why(r)[0]).toMatch(/packet_identity_invalid|packet_view_failed/);
  });

  it('29 an unconfigured history store is a server misconfiguration', async () => {
    authorized(); rederivable();
    UNSAFE_setHistoryClientForTests(null);
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    expect(cls(r)).toBe('server_misconfiguration');
    expect(why(r)).toEqual(['history_store_not_configured']);
  });

  it('30 a history lookup error is an upstream failure and fails the WHOLE read', async () => {
    authorized(); rederivable();
    setHistory(() => [], { message: 'relation "review_decisions" does not exist' });
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    expect(cls(r)).toBe('upstream_failure');
    expect(why(r)).toEqual(['history_lookup_failed']);
    // no partial success: a partial history could read a revoked binding as current
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r), 'no database text escapes').not.toContain('review_decisions');
  });

  it('31 a malformed persisted decision row is history_failed', async () => {
    authorized(); rederivable();
    setHistory(key => (key === ABOUT.opportunityKey
      ? [historyRow({ decision_type: 'NOT_A_DECISION_TYPE' })] : []));
    const r = await loadReviewPacketsForScan('Bearer t', SCAN);
    expect(cls(r)).toBe('history_failed');
    expect(why(r)).toEqual(['history_row_malformed']);
  });
});

// ── 6. structural boundary ─────────────────────────────────────────────────

describe('structural boundary', () => {
  const SRC = new URL('./review-packets-read.ts', import.meta.url);
  function executable(): string {
    return readFileSync(SRC, 'utf8')
      .replace(/[/][*][\s\S]*?[*][/]/g, ' ')
      .split('\n')
      .filter(l => { const t = l.trim(); return !(t.startsWith('//') || t.startsWith('*')); })
      .join('\n');
  }

  it('32 the read writes nothing: no rpc, no insert, no update, no delete', () => {
    const code = executable();
    for (const forbidden of ['.rpc(', '.insert(', '.update(', '.upsert(', '.delete(',
      'recordPresentationReview', 'persistQualificationInput',
      'derivePresentationSnapshotFromDecision', 'deterministicSnapshotId',
      'randomUUID', 'createClient', '@supabase']) {
      expect(code, forbidden).not.toContain(forbidden);
    }
  });

  it('33 it constructs no decision and no reviewer identity', () => {
    const code = executable();
    for (const forbidden of ['as unknown as TrustedReviewerIdentity', 'as TrustedReviewerIdentity',
      'validateReviewDecision', 'compareBinding', 'ReviewDecisionRecord',
      'SCAN_INTERNAL_TOKEN', 'STUDY_MODE_TOKEN', 'process.env']) {
      expect(code, forbidden).not.toContain(forbidden);
    }
  });

  it('34 it logs nothing, because a thrown value could carry a credential', () => {
    const code = executable();
    for (const forbidden of ['console.', 'process.stdout', 'process.stderr']) {
      expect(code, forbidden).not.toContain(forbidden);
    }
  });

  it('35 the production TrustedReviewerIdentity assertion count is still exactly two', () => {
    const files = [
      '../human-review-server/capability.ts',
      '../human-review-server/review-history.ts',
      '../human-review-server/presentation-review-service.ts',
      '../human-review-server/review-packets-read.ts',
      '../human-review-server/presentation-review-http.ts',
      '../human-review-server/review-packets-read-http.ts',
      '../human-review-server/trusted-reviewer.ts',
      '../human-review-server/review-persistence.ts',
      '../human-review-server/packet-view.ts',
    ];
    let total = 0;
    for (const f of files) {
      const src = readFileSync(new URL(f, import.meta.url), 'utf8');
      total += [...src.matchAll(/as (?:unknown as )?TrustedReviewerIdentity/g)].length;
    }
    expect(total).toBe(2);
  });

  it('36 authority is requested before any stored read appears in the source', () => {
    const code = executable();
    const auth = code.indexOf('requirePresentationApprove(');
    const rederive = code.indexOf('deriveReviewPacketsFromStoredQualificationInput(');
    const history = code.indexOf('loadDecisionsForOpportunity(');
    expect(auth).toBeGreaterThan(-1);
    expect(auth, 'authority before re-derivation').toBeLessThan(rederive);
    expect(auth, 'authority before history').toBeLessThan(history);
  });
});
