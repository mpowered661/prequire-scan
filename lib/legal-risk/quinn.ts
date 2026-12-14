// The "Fix this for me" button may hand Quinn a finding id and a title.
// It must not hand over evidence quotes, emails, phone numbers, or addresses.
// quinnContextFromScan still does not read legal_risk at all.

import { cleanQuinnText, type QuinnScanContext } from '@/lib/quinnScanContext';

export function legalFixFinding(id: string, title: string): { title: string } | null {
  const safeId = id.trim().replace(/[^a-z0-9:_-]/gi, '').slice(0, 80);
  const safeTitle = cleanQuinnText(title, 120);
  if (!safeId.startsWith('legal:') || !safeTitle) return null;
  const combined = `${safeId}: ${safeTitle}`.slice(0, 160).trim();
  return combined ? { title: combined } : null;
}

/**
 * Replace the chat findings with the one legal fix the visitor asked about.
 * The scanned origin stays so Quinn still knows which site is on screen.
 * Score, grade, and every previous finding are dropped for this click.
 */
export function applyLegalFixToQuinnContext(
  existing: QuinnScanContext | null,
  id: string,
  title: string,
): QuinnScanContext | null {
  const finding = legalFixFinding(id, title);
  if (!finding || !existing) return existing;
  return {
    url: existing.url,
    domain: existing.domain,
    findings: [finding],
  };
}
