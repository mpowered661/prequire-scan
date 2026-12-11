import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// WCAG 2.2 AA (3.3.2 Labels or Instructions): the /scan email field needs a label sighted
// users can see; the placeholder is not a label. Same label treatment as PR #10.
const src = readFileSync(path.join(process.cwd(), 'components/EmailReportForm.tsx'), 'utf8');

describe('EmailReportForm visible label', () => {
  it('renders the email label visibly, not sr-only', () => {
    const label = src.match(/<label htmlFor="report-email"[^>]*>\s*Email address for your report\s*<\/label>/);
    expect(label).not.toBeNull();
    expect(label![0]).not.toMatch(/sr-only/);
    expect(label![0]).toMatch(/className="block text-xs text-slate-300 mb-1"/);
  });

  it('keeps the submit button aligned with the input once the label takes space', () => {
    expect(src).toMatch(/<div className="flex flex-col sm:flex-row sm:items-end gap-3">/);
  });
});
