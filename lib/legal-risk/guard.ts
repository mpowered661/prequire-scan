import type { LegalRiskFix, LegalRiskPlatform, LegalRiskResult, LegalRiskSignal, LegalRiskStatus } from './types';

// Defensive reader for scan_results.result_json. Rows stored before this
// feature have no legal_risk key. A blob that claims a numeric score, or that
// does not carry the non-advice disclaimer, is rejected so the UI cannot
// present a fabricated compliance verdict.
//
// priority, why, fixes, and page_url are optional. Missing fields are the
// pre-remediation shape and still render.

const STATUSES: LegalRiskStatus[] = ['pass', 'warn', 'not_assessable'];
const PLATFORMS: LegalRiskPlatform[] = ['wordpress', 'wix', 'squarespace', 'html'];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function hasScoreKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasScoreKey);
  if (!isRecord(value)) return false;
  if (Object.prototype.hasOwnProperty.call(value, 'score')) return true;
  return Object.values(value).some(hasScoreKey);
}

function validFix(v: unknown): v is LegalRiskFix {
  if (!isRecord(v)) return false;
  if (typeof v.id !== 'string' || !v.id.trim()) return false;
  if (typeof v.title !== 'string' || !v.title.trim()) return false;
  if (!isRecord(v.steps_by_platform)) return false;
  for (const platform of PLATFORMS) {
    const steps = v.steps_by_platform[platform];
    if (!Array.isArray(steps) || steps.length === 0) return false;
    if (steps.some((step) => typeof step !== 'string' || !step.trim())) return false;
  }
  if (v.snippet !== undefined && typeof v.snippet !== 'string') return false;
  if (typeof v.verify !== 'string' || !v.verify.trim()) return false;
  return true;
}

function validEvidence(v: unknown): boolean {
  if (!isRecord(v)) return false;
  if (typeof v.signal !== 'string' || !v.signal.trim()) return false;
  if (typeof v.snippet !== 'string') return false;
  if (v.source !== null && typeof v.source !== 'string') return false;
  if (v.page_url !== undefined && (typeof v.page_url !== 'string' || !v.page_url.trim() || v.page_url.length > 2048)) {
    return false;
  }
  return true;
}

function validSignal(v: unknown): v is LegalRiskSignal {
  if (!isRecord(v)) return false;
  if (typeof v.id !== 'string' || !v.id.trim()) return false;
  if (typeof v.label !== 'string' || !v.label.trim()) return false;
  if (typeof v.status !== 'string' || !STATUSES.includes(v.status as LegalRiskStatus)) return false;
  if (typeof v.detail !== 'string' || !v.detail.trim()) return false;
  if (!Array.isArray(v.evidence) || v.evidence.length > 8 || !v.evidence.every(validEvidence)) return false;
  if (v.priority !== undefined && (!Number.isInteger(v.priority) || (v.priority as number) < 1 || (v.priority as number) > 9)) {
    return false;
  }
  if (v.why !== undefined && (typeof v.why !== 'string' || !v.why.trim() || v.why.length > 4000)) return false;
  if (v.fixes !== undefined && (!Array.isArray(v.fixes) || v.fixes.length > 8 || !v.fixes.every(validFix))) return false;
  if (v.page_url !== undefined && (typeof v.page_url !== 'string' || !v.page_url.trim() || v.page_url.length > 2048)) {
    return false;
  }
  return true;
}

export function parseLegalRisk(raw: unknown): LegalRiskResult | null {
  if (!isRecord(raw)) return null;
  if (hasScoreKey(raw)) return null;
  if (typeof raw.disclaimer !== 'string' || !/not legal advice/i.test(raw.disclaimer)) return null;
  if (!isRecord(raw.meta)) return null;
  if (raw.meta.method !== 'static_html_pattern_match') return null;
  if (typeof raw.meta.engine_version !== 'string' || !raw.meta.engine_version.trim()) return null;
  if (!Array.isArray(raw.signals) || raw.signals.length === 0 || raw.signals.length > 8) return null;
  if (!raw.signals.every(validSignal)) return null;

  const ids = raw.signals.map((s) => (s as LegalRiskSignal).id);
  if (new Set(ids).size !== ids.length) return null;

  return raw as unknown as LegalRiskResult;
}
