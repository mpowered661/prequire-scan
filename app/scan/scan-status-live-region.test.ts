import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// WCAG 2.2 AA (4.1.3 Status Messages): screen-reader users must hear that a scan started and that
// its results arrived, without every progress tick being read. Errors stay in role="alert".
const src = readFileSync(path.join(process.cwd(), 'app/scan/page.tsx'), 'utf8');

describe('/scan scan status announcements', () => {
  it('renders one persistent polite status region (always in the DOM, not conditional)', () => {
    expect(src).toMatch(/\n\s+<p role="status" className="sr-only">\{announcement\}<\/p>/);
    expect(src).not.toMatch(/&&\s*\(?\s*<p role="status"/);
  });

  it('announces the start and the arrival of results, and clears the status on error', () => {
    expect(src).toMatch(/setAnnouncement\('Scan started\. Results will be announced when ready\.'\)/);
    expect(src).toMatch(/setAnnouncement\(`Scan complete\. Score \$\{payload\.result\.overallScore\} out of 100\. Results are below\.`\)/);
    expect((src.match(/setAnnouncement\(''\)/g) ?? []).length).toBeGreaterThanOrEqual(1);
  });

  it('does not announce each progress stage', () => {
    // The stage message is shown visually only; it is never written into the status region.
    expect(src).not.toMatch(/setAnnouncement\(\(?event\.message/);
    expect(src).not.toMatch(/<span[^>]*(role="status"|aria-live)[^>]*>\{message/);
  });

  it('moves focus to the results heading when the results arrive', () => {
    expect(src).toMatch(/<h2 ref=\{resultsHeadingRef\} tabIndex=\{-1\}/);
    expect(src).toMatch(/resultsHeadingRef\.current\?\.focus\(\{ preventScroll: true \}\)/);
  });
});
