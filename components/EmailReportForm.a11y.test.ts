import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Source pins for WCAG 2.2 AA on the post-scan email form (T18 finding, 2026-12-08).
const src = readFileSync(path.join(process.cwd(), 'components/EmailReportForm.tsx'), 'utf8');

describe('EmailReportForm accessibility', () => {
  it('has a visible label for the email field (placeholder is not a label)', () => {
    const label = src.match(/<label htmlFor="report-email"[^>]*>/);
    expect(label).not.toBeNull();
    expect(label![0]).not.toMatch(/sr-only/);
  });
  it('keeps the consent text announced when an error is shown', () => {
    expect(src).toMatch(
      /aria-describedby=\{state\.phase === 'error' \? 'report-email-error report-email-consent' : 'report-email-consent'\}/,
    );
  });
});
