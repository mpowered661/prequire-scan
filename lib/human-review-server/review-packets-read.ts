// Phase 2b-C4 — the authenticated READ side of human review.
//
// WHAT THIS IS FOR. A reviewer cannot decide on something they cannot see. The
// write path (Phase 2b-C2) takes a decision bound to four values the caller
// must assert: opportunityKey, evidenceFingerprint, claimHash and
// reviewPacketHash. Until now nothing told a reviewer what those values are.
// This service answers exactly that, for ONE scan, and nothing else.
//
// IT IS A READ. It records nothing, mints nothing, and decides nothing. There
// is no write, no RPC, no snapshot and no decision constructed anywhere below.
//
// AUTHORITY IS DELEGATED, NOT RE-IMPLEMENTED. requirePresentationApprove is
// the only authority, exactly as on the write path, and it is called BEFORE any
// stored data is touched. This file contains no bearer parsing, no capability
// query and no TrustedReviewerIdentity assertion — the production total stays
// at two, in capability.ts and review-history.ts.
//
// READ AUTHORIZATION POLICY — A KNOWN GAP, NOT AN INVENTION. `presentation.
// approve` is the only capability v0.1 defines. This service therefore gates
// reads on it, which is strictly stronger than a read needs: anyone who may
// approve may obviously look. The consequence is that a READ-ONLY reviewer role
// does not exist and cannot be granted. Defining a narrower capability would
// mean a new capability string and a change to migration 010, so it is
// deliberately NOT done here and is reported instead.
//
// NOTHING IS TRUSTED FROM THE CALLER BUT A SCAN ID. No evidence, no packet, no
// claim, no binding, no status and no reviewer identity can be supplied. Every
// value returned is re-derived here from the immutable stored observation, or
// derived from immutable persisted decisions. Status in particular is NEVER
// read from a column — there is no approval flag to read.
//
// DERIVED STATUS IS NOT PERMISSION. APPROVED_CURRENT means a human approved
// this exact binding and nothing has revoked or superseded it. It does not mean
// anything was sent, published, verified, remediated or acted on.

import { deriveApprovalEligibility } from '../human-review/approval-eligibility';
import { deriveDecisionStatus } from '../human-review/approval-status';
import { InvalidPacketIdentityError, reviewPacketHash } from '../human-review/packet-hash';
import type {
  ApprovalEligibility,
  DerivedStatus,
  EvidenceRefView,
  ReviewPacketView,
} from '../human-review/types';
import { HRA_VERSION } from '../human-review/versions';
import { deriveReviewPacketsFromStoredQualificationInput } from '../qualification-input-bridge/rederive';
import { requirePresentationApprove, type CapabilityFailureCode } from './capability';
import { toReviewPacketView } from './packet-view';
import { loadDecisionsForOpportunity, type HistoryFailureCode } from './review-history';

// ── bounded result vocabulary ───────────────────────────────────────────────

/**
 * Stable classes. There is no `forbidden_field`-style class because a read
 * carries no decision to refuse, and no `binding_mismatch` because the caller
 * asserts no binding.
 */
export type PacketsReadFailureClass =
  | 'request_invalid'
  | 'unauthenticated'
  | 'forbidden'
  | 'scan_not_found'
  | 'rederivation_failed'
  | 'invalid_packet_identity'
  | 'history_failed'
  | 'server_misconfiguration'
  | 'upstream_failure';

/**
 * One reviewable proposition, as a reviewer must see it.
 *
 * The first four fields are the binding tuple the write path requires. They are
 * returned so an interface can echo them back on a decision — and echoing them
 * grants nothing, because the write path re-derives the packet and refuses
 * anything but an EXACT match.
 */
export interface ReviewPacketStatusView {
  opportunityKey: string;
  evidenceFingerprint: string;
  claimHash: string;
  reviewPacketHash: string;

  /** What the reviewer reads. Deliberately not part of packet identity. */
  displayProse: string;
  canonicalClaim: unknown;
  demonstration: unknown;
  evidenceRefs: EvidenceRefView[];
  gateTrace: { gate: string; passed: boolean }[];

  qualificationStatus: string;
  presentationPermission: string;
  presentationMode: string;
  demonstrabilityStatus: string;
  meetsScoutEvidenceRequirements: boolean;
  temporalFrame: string;
  observedAt: string | null;

  reviewContractVersion: string;
  qualificationVersion: string;

  /** Whether a human MAY be asked. Never whether anything is approved. */
  eligibility: ApprovalEligibility;
  /** Derived on every call from immutable decisions. Never a stored flag. */
  decisionStatus: DerivedStatus;
}

export interface PacketsReadSucceeded {
  ok: true;
  scanId: string;
  hraVersion: string;
  /** Deterministically ordered by opportunityKey. */
  packets: ReviewPacketStatusView[];
}

export interface PacketsReadRefused {
  ok: false;
  failure: PacketsReadFailureClass;
  /** Stable codes only. Never database text, never an exception message. */
  reasons: string[];
}

export type PacketsReadResult = PacketsReadSucceeded | PacketsReadRefused;

const refuse = (failure: PacketsReadFailureClass, ...reasons: string[]): PacketsReadRefused =>
  ({ ok: false, failure, reasons });

// ── stable-code mapping ─────────────────────────────────────────────────────
// Exhaustive Records, not string-keyed lookups: a new code in an accepted layer
// becomes a compile error here instead of silently taking a fallback.

const AUTH_CLASS: Readonly<Record<CapabilityFailureCode, PacketsReadFailureClass>> = Object.freeze({
  authorization_header_missing: 'unauthenticated',
  authorization_scheme_not_bearer: 'unauthenticated',
  bearer_token_empty: 'unauthenticated',
  bearer_token_malformed: 'unauthenticated',
  token_rejected: 'unauthenticated',
  no_user_for_token: 'unauthenticated',
  user_id_malformed: 'unauthenticated',
  capability_absent: 'forbidden',
  capability_revoked: 'forbidden',
  auth_not_configured: 'server_misconfiguration',
  capability_store_not_configured: 'server_misconfiguration',
  auth_transport_error: 'upstream_failure',
  capability_lookup_failed: 'upstream_failure',
  capability_row_malformed: 'upstream_failure',
});

const HISTORY_CLASS: Readonly<Record<HistoryFailureCode, PacketsReadFailureClass>> = Object.freeze({
  history_store_not_configured: 'server_misconfiguration',
  history_lookup_failed: 'upstream_failure',
  history_row_malformed: 'history_failed',
});

/**
 * Re-derivation codes with a status of their own. Everything else the bridge can
 * report — version drift, a reconstruction refusal, a content-hash mismatch, a
 * pure layer throwing on stored input — is a SERVER-side integrity failure and
 * falls through to `rederivation_failed`.
 */
const REDERIVATION_CLASS: Readonly<Record<string, PacketsReadFailureClass>> = Object.freeze({
  not_found: 'scan_not_found',
  database_error: 'upstream_failure',
});

// Written without backslash escapes so the pattern survives tooling that
// mishandles them.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── the read ────────────────────────────────────────────────────────────────

/**
 * Re-derives every reviewable packet for one scan and derives each one's
 * current decision status.
 *
 * Order matters and is the same discipline as the write path:
 *   1. shape        — a scan id, and nothing else, is accepted
 *   2. authority    — before any stored data is touched
 *   3. re-derivation— from the immutable observation only
 *   4. identity     — recomputed packet hash, never a stored one
 *   5. history      — complete, or the whole read fails closed
 *
 * Step 5 is all-or-nothing on purpose. A partial history could read a revoked
 * binding as current, which is the one wrong answer this system must never
 * give, so any reader failure refuses the entire response rather than returning
 * some packets with trustworthy status and some without.
 */
export async function loadReviewPacketsForScan(
  authorizationHeader: string | null,
  scanId: unknown,
): Promise<PacketsReadResult> {
  // 1 ── shape. Owned here so a route cannot bypass it.
  if (typeof scanId !== 'string' || scanId.length === 0) return refuse('request_invalid', 'scanId_missing');
  if (!UUID.test(scanId)) return refuse('request_invalid', 'scanId_malformed');

  // 2 ── authority. The ONLY source of reviewer identity, and the only gate.
  // Nothing below this line is reachable without an active presentation.approve.
  const authorized = await requirePresentationApprove(authorizationHeader);
  if (!authorized.ok) return refuse(AUTH_CLASS[authorized.code], authorized.code);
  // The branded identity is deliberately unused: a read attributes nothing.
  void authorized;

  // 3 ── deterministic re-derivation from the immutable observation.
  const rederived = await deriveReviewPacketsFromStoredQualificationInput(scanId);
  if (!rederived.ok) {
    const codes = rederived.failures.map(f => f.code);
    const cls = codes.map(c => REDERIVATION_CLASS[c]).find(Boolean) ?? 'rederivation_failed';
    return refuse(cls, ...codes);
  }

  // 4 ── production view and recomputed identity, per packet.
  const views: { view: ReviewPacketView; hash: string }[] = [];
  for (const packet of rederived.review.packets) {
    let view: ReviewPacketView;
    let hash: string;
    try {
      view = toReviewPacketView(packet);
      hash = reviewPacketHash(view);
    } catch (cause) {
      return refuse('invalid_packet_identity',
        cause instanceof InvalidPacketIdentityError ? 'packet_identity_invalid' : 'packet_view_failed');
    }
    // The bridge guarantees the re-derived packet belongs to the row it was
    // loaded from. Asserting it keeps that guarantee local and turns a silent
    // mismatch into a precise refusal.
    if (view.scanId !== scanId) return refuse('rederivation_failed', 'packet_scan_id_mismatch');
    views.push({ view, hash });
  }

  // 5 ── complete decision history per proposition. Loaded only after
  // authority, and terminal on any reader failure.
  const histories = await Promise.all(
    views.map(v => loadDecisionsForOpportunity(v.view.opportunityKey)));

  const failed = histories.find(h => !h.ok);
  if (failed && !failed.ok) return refuse(HISTORY_CLASS[failed.code], failed.code);

  const packets: ReviewPacketStatusView[] = views.map(({ view, hash }, i) => {
    const history = histories[i];
    // Narrowed above; this keeps the type honest without a cast.
    const decisions = history.ok ? history.decisions : [];
    return {
      opportunityKey: view.opportunityKey,
      evidenceFingerprint: view.evidenceFingerprint,
      claimHash: view.claimHash,
      reviewPacketHash: hash,

      displayProse: view.displayProse,
      canonicalClaim: view.canonicalClaim,
      demonstration: view.demonstration,
      evidenceRefs: view.evidenceRefs,
      gateTrace: view.gateTrace,

      qualificationStatus: view.qualificationStatus,
      presentationPermission: view.presentationPermission,
      presentationMode: view.presentationMode,
      demonstrabilityStatus: view.demonstrabilityStatus,
      meetsScoutEvidenceRequirements: view.meetsScoutEvidenceRequirements,
      temporalFrame: view.temporalFrame,
      observedAt: view.observedAt,

      reviewContractVersion: view.reviewContractVersion,
      qualificationVersion: view.qualificationVersion,

      eligibility: deriveApprovalEligibility(view),
      decisionStatus: deriveDecisionStatus(decisions, view),
    };
  });

  packets.sort((a, b) => (a.opportunityKey < b.opportunityKey ? -1 : a.opportunityKey > b.opportunityKey ? 1 : 0));

  return { ok: true, scanId, hraVersion: HRA_VERSION, packets };
}
