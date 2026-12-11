import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// WCAG 2.2 AA (1.3.1, 3.3.2, 4.1.2): the /scan URL field's only name was its placeholder, which
// disappears on typing. It needs a visible label tied to it, with the same treatment as the email
// field's label on this branch, and the scan error must stay tied to the field.
const src = readFileSync(path.join(process.cwd(), 'app/scan/page.tsx'), 'utf8');

describe('/scan URL field label', () => {
  it('renders a visible label programmatically associated with the URL input', () => {
    const label = src.match(/<label htmlFor="scan-url"[^>]*>\s*Page URL to scan\s*<\/label>/);
    expect(label).not.toBeNull();
    expect(label![0]).not.toMatch(/sr-only/);
    expect(label![0]).toMatch(/className="block text-xs text-slate-300 mb-1"/);
    expect(src).toMatch(/<input\s+id="scan-url"/);
  });

  it('ties the scan error to the URL input with aria-describedby', () => {
    expect(src).toMatch(/aria-describedby=\{error \? 'scan-url-error' : undefined\}/);
    expect(src).toMatch(/<p id="scan-url-error" role="alert"/);
  });

  it('keeps the Scan Page button aligned with the input once the label takes space', () => {
    expect(src).toMatch(/className="flex items-end gap-3 max-w-xl mx-auto"/);
  });
});
