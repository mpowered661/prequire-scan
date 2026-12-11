import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// WCAG 2.2 AA (4.1.3 Status Messages): a failed scan's error must be announced without moving
// focus. The rendered /scan gate (docs/a11y) found no live region on this message in any scheme.
const src = readFileSync(path.join(process.cwd(), 'app/scan/page.tsx'), 'utf8');

describe('/scan scan error', () => {
  it('renders the scan error in a role="alert" live region', () => {
    expect(src).toMatch(/\{error && <p id="scan-url-error" role="alert" className="mt-4 text-red-400 text-sm">\{error\}<\/p>\}/);
  });
});
