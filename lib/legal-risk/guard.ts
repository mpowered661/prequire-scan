import type { LegalRiskResult, LegalRiskSignal, LegalRiskStatus } from './types';

// Defensive reader for scan_results.result_json. Rows stored before this
// feature have no legal_risk key. A blob that claims a numeric score, or that
// does not carry the non-advice disclaimer, is rejected so the UI cannot
// present a fabricated compliance verdict.

const STATUSES: LegalRiskStatus[] = ['pass', 'warn', 'not_assessable'];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function validEvidence(v: unknown): boolean {
  if (!isRecord(v)) return false;
  if (typeof v.signal !== 'string' || !v.signal.trim()) return false;
  if (typeof v.snippet !== 'string') return false;
  if (v.source !== null && typeof v.source !== 'string') return false;
  if ('score' in v) return false;
  return true;
}

function validSignal(v: unknown): v is LegalRiskSignal {
  if (!isRecord(v)) return false;
  if (typeof v.id !== 'string' || !v.id.trim()) return false;
  if (typeof v.label !== 'string' || !v.label.trim()) return false;
  if (typeof v.status !== 'string' || !STATUSES.includes(v.status as LegalRiskStatus)) return false;
  if (typeof v.detail !== 'string' || !v.detail.trim()) return false;
  if (!Array.isArray(v.evidence) || v.evidence.length > 8 || !v.evidence.every(validEvidence)) return false;
  if ('score' in v) return false;
  return true;
}

export function parseLegalRisk(raw: unknown): LegalRiskResult | null {
  if (!isRecord(raw)) return null;
  if ('score' in raw) return null;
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
